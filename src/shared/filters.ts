import type { TextLimits } from "./counting.ts";
import { addDays, monthRange, startOfWeek } from "./dates.ts";
import { attention, currentStage, isOverdue, isPosted, plannedDays, type Post, postedDays } from "./posts.ts";

/**
 * Filters live in the URL. Several choices in one filter combine with OR,
 * different filters with AND. "none" stands for "not set".
 */
export type Filters = URLSearchParams;

export const FILTER_KEYS = [
  "q", "planned", "plannedFrom", "plannedTo", "posted", "postedFrom", "postedTo",
  "progress", "stage", "posting", "platform", "account", "format", "attention",
] as const;

export const isFilterKey = (key: string) => (FILTER_KEYS as readonly string[]).includes(key) || key.startsWith("card.");

const values = (filters: Filters, key: string) => (filters.get(key) ?? "").split(",").filter(Boolean);

function range(choice: string, today: string, from: string | null, to: string | null): [string, string] | null {
  if (choice === "today") return [today, today];
  if (choice === "week") return [startOfWeek(today), addDays(startOfWeek(today), 6)];
  if (choice === "next-week") return [addDays(startOfWeek(today), 7), addDays(startOfWeek(today), 13)];
  if (choice === "month") return monthRange(today);
  if (choice === "custom") return [from || "0000-00-00", to || "9999-99-99"];
  return null;
}

const within = (days: string[], span: [string, string]) => days.some((d) => d >= span[0] && d <= span[1]);

function dateMatches(filters: Filters, key: "planned" | "posted", days: string[], post: Post, today: string): boolean {
  const chosen = values(filters, key);
  if (!chosen.length) return true;
  return chosen.some((choice) => {
    if (choice === "none") return days.length === 0;
    if (choice === "overdue") return isOverdue(post, today);
    const span = range(choice, today, filters.get(`${key}From`), filters.get(`${key}To`));
    return span ? within(days, span) : false;
  });
}

export type FilterContext = {
  today: string;
  limits: TextLimits;
  /** Channel id to platform. */
  channels: Map<string, string>;
};

/** Platform, account and posting date must all hold for one and the same publication. */
function publicationMatches(post: Post, filters: Filters, context: FilterContext): boolean {
  const platforms = values(filters, "platform");
  const accounts = values(filters, "account");
  const posting = values(filters, "posting");
  const postedChoice = values(filters, "posted").filter((c) => c !== "none");

  if (platforms.length) {
    const own = [post.platform, ...post.publications.map((p) => context.channels.get(p.channelId))].filter(Boolean);
    const matchesNone = platforms.includes("none") && own.length === 0;
    if (!matchesNone && !own.some((p) => platforms.includes(p!))) return false;
  }
  const needsOne = accounts.filter((a) => a !== "none").length > 0 || postedChoice.length > 0;
  if (accounts.includes("none") && post.publications.length === 0 && !postedChoice.length) return true;
  if (needsOne) {
    const span = postedChoice.map((c) => range(c, context.today, filters.get("postedFrom"), filters.get("postedTo")));
    const found = post.publications.some((p) => {
      if (accounts.length && !accounts.includes(p.channelId)) return false;
      const platform = context.channels.get(p.channelId);
      if (platforms.length && platform && !platforms.includes(platform)) return false;
      if (!postedChoice.length) return true;
      const day = postedDays({ ...post, publications: [p] });
      return span.some((s) => s && within(day, s));
    });
    if (!found) return false;
  } else if (accounts.length) return false;

  if (values(filters, "posted").includes("none") && !postedChoice.length && isPosted(post)) return false;
  if (!posting.length) return true;
  return posting.some((choice) => {
    if (choice === "posted") return isPosted(post);
    if (choice === "not-posted") return !isPosted(post);
    return !isPosted(post) && plannedDays(post).length > 0;
  });
}

export function matches(post: Post, filters: Filters, context: FilterContext): boolean {
  const query = filters.get("q")?.trim().toLocaleLowerCase();
  if (query) {
    const haystack = [post.title, post.idea, post.caption, ...post.parts.map((p) => p.text)].join("\n").toLocaleLowerCase();
    if (!haystack.includes(query)) return false;
  }
  if (!dateMatches(filters, "planned", plannedDays(post), post, context.today)) return false;

  const progress = values(filters, "progress");
  if (progress.length) {
    const ok = progress.some((p) => {
      if (p === "title") return post.status === "idea" && !post.idea.trim();
      if (p === "not-done") return post.status !== "done";
      return post.status === p;
    });
    if (!ok) return false;
  }
  const stages = values(filters, "stage");
  if (stages.length && !stages.includes(currentStage(post))) return false;

  const formats = values(filters, "format");
  if (formats.length && !formats.includes(post.format ?? "none")) return false;

  const needs = values(filters, "attention");
  if (needs.length && !attention(post, context.limits).some((a) => needs.includes(a))) return false;

  for (const [key, value] of filters) {
    if (!key.startsWith("card.") || !value) continue;
    if (!value.split(",").includes(post.decisions[key.slice(5)] ?? "none")) return false;
  }
  return publicationMatches(post, filters, context);
}

export const SORTS = { planned: "Planned date", posted: "Posted date", edited: "Last edited", title: "Title", created: "Newest", metric: "Main metric" };

export function sortPosts(posts: Post[], sort: string, metric?: (post: Post) => number | undefined): Post[] {
  const key: (post: Post) => string | number = {
    planned: (p: Post) => plannedDays(p).sort()[0] ?? "",
    posted: (p: Post) => postedDays(p).sort().at(-1) ?? "",
    edited: (p: Post) => p.updatedAt,
    title: (p: Post) => p.title.toLocaleLowerCase(),
    metric: (p: Post) => metric?.(p) ?? -1,
    // The grid order: posting date, else planned date, else creation.
    created: (p: Post) => postedDays(p).sort().at(-1) ?? plannedDays(p).sort()[0] ?? p.createdAt.slice(0, 10),
  }[sort as keyof typeof SORTS] ?? ((p: Post) => p.createdAt);
  const direction = sort === "title" || sort === "planned" ? 1 : -1;
  return [...posts].sort((a, b) => {
    const [x, y] = [key(a), key(b)];
    // Posts without the value go last in either direction.
    if (x === "" || y === "") return x === y ? 0 : x === "" ? 1 : -1;
    return (x < y ? -1 : x > y ? 1 : b.createdAt.localeCompare(a.createdAt)) * (x === y ? 1 : direction);
  });
}
