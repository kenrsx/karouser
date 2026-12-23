import { count, partProblems, type TextLimits } from "./counting.ts";
import { localDay } from "./dates.ts";
import type { Draft, Publication } from "./schemas.ts";
import { isThread, openRequests, stageData } from "./stages.ts";

/** A post with where and when it was published. */
export type Post = Draft & { publications: Publication[] };

export type PostStage = "expansion" | "research" | "brief" | "assets" | "build" | "export";

export function currentStage(post: Draft): PostStage {
  if (!post.expansion) return "expansion";
  if (!post.research) return "research";
  if (!post.brief) return "brief";
  if (openRequests(post).length) return "assets";
  if (!stageData(post, "build") || post.slidesStale) return "build";
  return "export";
}

export const plannedDays = (post: Post): string[] =>
  [post.scheduledFor, ...post.publications.map((p) => p.scheduledAt && localDay(p.scheduledAt))].filter(
    (d): d is string => Boolean(d),
  );

export const postedDays = (post: Post): string[] =>
  post.publications.flatMap((p) => (p.postedAt ? [localDay(p.postedAt)] : []));

export const isPosted = (post: Post) => post.publications.some((p) => p.postedAt);

export const isOverdue = (post: Post, today: string) => !isPosted(post) && plannedDays(post).some((d) => d < today);

export type Attention = "requests" | "numbers" | "research" | "stale" | "overflow";

export function attention(post: Post, limits: TextLimits): Attention[] {
  const found: Attention[] = [];
  if (openRequests(post).length) found.push("requests");
  if (post.publications.some((p) => p.postedAt && p.snapshots.length === 0)) found.push("numbers");
  if (post.research?.data.findings.some((f) => !f.checked)) found.push("research");
  if (post.slidesStale) found.push("stale");
  if (isThread(post)) {
    const platform = post.platform === "threads" ? "threads" : "x";
    if (post.parts.some((part) => count(platform, part.text) > 0 && partProblems(platform, part.text, limits).length)) {
      found.push("overflow");
    }
  }
  return found;
}

/** What to show on a tile when there is nothing to draw. */
export const firstLine = (post: Draft) => (post.parts[0]?.text || post.idea || post.title).split("\n")[0]!;
