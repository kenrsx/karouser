import { randomBytes } from "node:crypto";
import { readdir, readFile, rm } from "node:fs/promises";
import { z } from "zod";
import { localDay } from "../shared/dates.ts";
import {
  cardResults,
  formatRate,
  type Measurement,
  measurements,
  metricLabel,
  rateOf,
} from "../shared/insights.ts";
import { makeSlots } from "../shared/plan.ts";
import type { Post } from "../shared/posts.ts";
import {
  accountSchema,
  type Channel,
  channelSchema,
  DEFAULT_METRICS,
  type Draft,
  formatSchema,
  planSchema,
  type Plan,
  PLATFORM_LABELS,
  platformSchema,
  publicationsSchema,
  type Publication,
  type Report,
  reportSchema,
  viewsSchema,
} from "../shared/schemas.ts";
import { createDraft, draftDir, listDrafts, readDraft, slugify } from "./drafts.ts";
import { ConflictError } from "./errors.ts";
import { captionFile } from "./exports.ts";
import { inside, readJson, writeAtomic, writeJson } from "./files.ts";
import { inspectImage, MIME } from "./images.ts";
import { withLock } from "./lock.ts";
import { latestRequestId, log, newRequestId, OTHER_PROMPT } from "./pipeline.ts";
import { describeCards, fill, loadPrompt } from "./prompts.ts";
import { knownDecisions, readReply } from "./replies.ts";
import { readCards, readText, readTexts, saveSettings } from "./settings.ts";
import { readConfig } from "./workspace.ts";

const orEmpty = async <T>(promise: Promise<T>, empty: T): Promise<T> =>
  promise.catch((error) => {
    if (error.code === "ENOENT") return empty;
    throw error;
  });

// ---- channels ----

const channelsSchema = z.array(channelSchema);
const channelsFile = (root: string) => inside(root, "channels.json");
export const readChannels = (root: string) => orEmpty(readJson(channelsFile(root), channelsSchema), []);

export const channelInput = z.object({
  id: z.string().optional(),
  platform: platformSchema,
  username: z.string().trim().max(60),
  name: z.string().trim().max(80),
  description: z.string().max(1000),
  metrics: channelSchema.shape.metrics.optional(),
});

export function saveChannel(root: string, input: z.infer<typeof channelInput>): Promise<Channel> {
  return withLock(channelsFile(root), async () => {
    const channels = await readChannels(root);
    const old = channels.find((c) => c.id === input.id);
    if (input.id && !old) throw new ConflictError("That account no longer exists");
    let id = old?.id ?? slugify(`${input.platform}-${input.username}`);
    for (let n = 2; !old && channels.some((c) => c.id === id); n++) id = `${slugify(`${input.platform}-${input.username}`)}-${n}`;
    const channel = channelSchema.parse({
      ...old,
      ...input,
      id,
      username: input.username.replace(/^@/, ""),
      metrics: input.metrics ?? old?.metrics ?? DEFAULT_METRICS[input.platform],
    });
    await writeJson(channelsFile(root), old ? channels.map((c) => (c.id === id ? channel : c)) : [...channels, channel]);
    return channel;
  });
}

async function requireChannel(root: string, id: string): Promise<Channel> {
  const channel = (await readChannels(root)).find((c) => c.id === id);
  if (!channel) throw new ConflictError("No such account");
  return channel;
}

export function removeChannel(root: string, id: string): Promise<void> {
  return withLock(channelsFile(root), async () => {
    const posts = (await listPosts(root)).posts;
    if (posts.some((p) => p.publications.some((pub) => pub.channelId === id))) {
      throw new ConflictError("Posts are published to this account, so it cannot be removed");
    }
    await writeJson(channelsFile(root), (await readChannels(root)).filter((c) => c.id !== id));
  });
}

export async function saveAvatar(root: string, id: string, bytes: Uint8Array): Promise<Channel> {
  const { type } = inspectImage(bytes);
  return withLock(channelsFile(root), async () => {
    const channel = await requireChannel(root, id);
    const avatar = `avatar.${type}`;
    await writeAtomic(inside(root, "channels", channel.id, avatar), bytes);
    const next = { ...channel, avatar };
    await writeJson(channelsFile(root), (await readChannels(root)).map((c) => (c.id === id ? next : c)));
    return next;
  });
}

export async function readAvatar(root: string, id: string) {
  const channel = await requireChannel(root, id);
  if (!channel.avatar) throw new ConflictError("No picture");
  const bytes = new Uint8Array(await readFile(inside(root, "channels", channel.id, channel.avatar)));
  return { bytes, type: MIME[channel.avatar.split(".")[1] as keyof typeof MIME] };
}

const accountFile = (root: string, id: string) => inside(root, "channels", id, "account.json");
export async function readAccount(root: string, id: string) {
  await requireChannel(root, id);
  return orEmpty(readJson(accountFile(root, id), accountSchema), []);
}

export async function saveAccount(root: string, id: string, snapshots: z.infer<typeof accountSchema>) {
  await requireChannel(root, id);
  const sorted = accountSchema.parse(snapshots).sort((a, b) => a.asOf.localeCompare(b.asOf));
  await writeJson(accountFile(root, id), sorted);
  return sorted;
}

// ---- publications ----

const publicationsFile = (root: string, draftId: string) => inside(draftDir(root, draftId), "publications.json");
export const readPublications = (root: string, draftId: string) =>
  orEmpty(readJson(publicationsFile(root, draftId), publicationsSchema), []);

export async function listPosts(root: string): Promise<{ posts: Post[]; problems: string[] }> {
  const { drafts, problems } = await listDrafts(root);
  const posts: Post[] = [];
  for (const draft of drafts) {
    try {
      posts.push({ ...draft, publications: await readPublications(root, draft.id) });
    } catch (error) {
      problems.push((error as Error).message);
      posts.push({ ...draft, publications: [] });
    }
  }
  return { posts, problems };
}

export async function readPost(root: string, id: string): Promise<Post> {
  return { ...(await readDraft(root, id)), publications: await readPublications(root, id) };
}

export function savePublications(root: string, draftId: string, publications: Publication[]): Promise<Publication[]> {
  return withLock(draftDir(root, draftId), async () => {
    await readDraft(root, draftId);
    const next = publicationsSchema.parse(publications);
    const channels = new Set((await readChannels(root)).map((c) => c.id));
    const unknown = next.find((p) => !channels.has(p.channelId));
    if (unknown) throw new ConflictError("Add the account before publishing to it");
    await writeJson(publicationsFile(root, draftId), next);
    return next;
  });
}

export const snapshotEntries = z.array(
  z.object({
    draftId: z.string(),
    publicationId: z.string(),
    asOf: z.iso.date(),
    values: z.record(z.string().regex(/^[a-zA-Z]{1,30}$/), z.number().nonnegative()),
  }),
).max(2000);

/** Fast entry. A second entry for the same day adds to it rather than duplicating it. */
export async function addSnapshots(root: string, entries: z.infer<typeof snapshotEntries>): Promise<void> {
  for (const { draftId, publicationId, asOf, values } of entries) {
    const publications = await readPublications(root, draftId);
    const publication = publications.find((p) => p.id === publicationId);
    if (!publication) throw new ConflictError("That publication no longer exists");
    const existing = publication.snapshots.find((s) => s.asOf === asOf);
    if (existing) Object.assign(existing.values, values);
    else publication.snapshots.push({ asOf, values });
    publication.snapshots.sort((a, b) => a.asOf.localeCompare(b.asOf));
    await savePublications(root, draftId, publications);
  }
}

const icsText = (value: string) => value.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");
const icsTime = (value: string) => new Date(value).toISOString().replace(/[-:]|\.\d{3}/g, "");

/** For phone reminders: every planned post that is not posted yet. */
export async function calendarIcs(root: string): Promise<string> {
  const { posts } = await listPosts(root);
  const events = posts.flatMap((post) => {
    const timed = post.publications.filter((p) => p.scheduledAt && !p.postedAt);
    const entries = timed.map((p) => ({ uid: `${post.id}-${p.id}`, start: `DTSTART:${icsTime(p.scheduledAt!)}` }));
    if (!entries.length && post.scheduledFor && !post.publications.some((p) => p.postedAt)) {
      entries.push({ uid: post.id, start: `DTSTART;VALUE=DATE:${post.scheduledFor.replaceAll("-", "")}` });
    }
    return entries.map(
      ({ uid, start }) =>
        `BEGIN:VEVENT\r\nUID:${uid}@karouser\r\nDTSTAMP:${icsTime(post.updatedAt)}\r\n${start}\r\nSUMMARY:${icsText(`Post: ${post.title}`)}\r\nEND:VEVENT`,
    );
  });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Karouser//EN", ...events, "END:VCALENDAR", ""].join("\r\n");
}

// ---- content plan ----

const planFile = (root: string, id: string) => inside(root, "plans", `${planSchema.shape.id.parse(id)}.json`);
export const readPlan = (root: string, id: string) => readJson(planFile(root, id), planSchema);

export async function listPlans(root: string): Promise<Plan[]> {
  const names = await readdir(inside(root, "plans")).catch(() => [] as string[]);
  const plans = await Promise.all(names.filter((n) => /^p-[0-9a-f]+\.json$/.test(n)).map((n) => readPlan(root, n.slice(0, -5))));
  return plans.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export const planSetup = z.object({
  platform: platformSchema,
  format: formatSchema,
  start: z.iso.date(),
  end: z.iso.date(),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1),
  mix: z.record(z.string(), z.number().nonnegative()),
  goals: z.string().max(5000),
});

export async function createPlan(root: string, input: z.infer<typeof planSetup>): Promise<Plan> {
  const { posts } = await listPosts(root);
  const taken = posts.filter((p) => p.platform === input.platform && p.scheduledFor).map((p) => p.scheduledFor!);
  const slots = makeSlots(input, taken);
  if (!slots.length) throw new ConflictError("There is no free day in that period on the days you picked");
  const plan = planSchema.parse({ ...input, id: `p-${randomBytes(4).toString("hex")}`, createdAt: new Date().toISOString(), slots });
  await writeJson(planFile(root, plan.id), plan);
  await saveSettings(root, { goals: input.goals });
  return plan;
}

export const planPatch = planSchema.pick({ goals: true, slots: true });

export function savePlan(root: string, id: string, patch: z.infer<typeof planPatch>): Promise<Plan> {
  return withLock(planFile(root, id), async () => {
    const plan = planSchema.parse({ ...(await readPlan(root, id)), ...patch });
    await writeJson(planFile(root, id), plan);
    return plan;
  });
}

/** Leading options per card, with n, for the plan prompt. */
async function leading(root: string): Promise<string> {
  const { posts } = await listPosts(root);
  const config = (await readConfig(root)).insights;
  const cards = await readCards(root);
  const lines = (await readChannels(root)).flatMap((channel) =>
    cardResults(cards, measurements(posts, channel, config)).flatMap(({ group, options }) => {
      const best = options.find((o) => o.rank === "leading" || o.rank === "winner");
      return best
        ? [`- ${PLATFORM_LABELS[channel.platform]}, ${group.name}: ${best.optionId} is ${best.rank} (n=${best.n}, median ${formatRate(config.metric, best.median)})`]
        : [];
    }),
  );
  return lines.join("\n") || "(not enough data yet)";
}

export async function planPrompt(root: string, id: string): Promise<string> {
  const plan = await readPlan(root, id);
  const open = plan.slots.filter((s) => !s.locked && !s.draftId);
  if (!open.length) throw new ConflictError("Every row is locked or already approved");
  const cards = await readCards(root);
  const pillar = cards.find((g) => g.id === "pillar");
  const { posts } = await listPosts(root);
  const requestId = newRequestId();
  const config = await readConfig(root);
  const slots = open.map((s) => {
    const name = pillar?.options.find((o) => o.id === s.pillar)?.name;
    return `- id="${s.id}" date ${s.date}${name ? `, pillar ${s.pillar} (${name})` : ""}`;
  });
  const prompt = fill(await loadPrompt(root, "plan"), {
    ...(await readTexts(root)),
    goals: plan.goals.trim() || "(none given)",
    slots: slots.join("\n"),
    recent: posts.slice(0, 30).map((p) => `- ${p.title}`).join("\n") || "(none)",
    leading: await leading(root),
    cards: describeCards(cards.filter((g) => g.id !== "pillar"), {}),
    language: config.language,
    requestId,
  });
  await log(inside(root, "plans"), `${id}-prompt-${requestId}.md`, prompt);
  return prompt;
}

/** Returns rows to review; nothing is saved until the user saves the plan. */
export async function parsePlan(root: string, id: string, pasted: string) {
  const plan = await readPlan(root, id);
  await log(inside(root, "plans"), `${id}-reply.txt`, pasted);
  const { value, notes, requestId } = readReply("plan", pasted);
  const cards = await readCards(root);
  const warnings: string[] = [];
  const slots = plan.slots.map((slot) => {
    const answer = value.slot.find((s) => s["@id"] === slot.id);
    if (!answer || slot.locked || slot.draftId) return slot;
    const answered = Object.fromEntries(answer.decision.map((d) => [d["@group"], d["@option"]]));
    if (slot.pillar) answered.pillar = slot.pillar;
    const decisions = knownDecisions(answered, cards, warnings);
    return { ...slot, title: answer.title, idea: answer.idea, goal: answer.goal, decisions };
  });
  const missing = slots.filter((s) => !s.title && !s.draftId).length;
  if (missing) warnings.push(`${missing} row(s) got no title. Copy the prompt again to ask for them.`);
  const expected = await latestRequestId(inside(root, "plans"), id);
  if (expected && requestId !== expected) warnings.push(OTHER_PROMPT);
  return { slots, warnings, notes };
}

/** Each row with a title becomes an idea on the calendar. Existing posts are never replaced. */
export function approvePlan(root: string, id: string): Promise<Plan> {
  return withLock(planFile(root, id), async () => {
    const plan = await readPlan(root, id);
    const config = await readConfig(root);
    for (const slot of plan.slots) {
      if (slot.draftId || !slot.title.trim()) continue;
      const draft = await createDraft(root, {
        title: slot.title.trim().slice(0, 200),
        idea: slot.idea,
        size: config.defaultSize,
        language: config.language,
        format: plan.format,
        platform: plan.platform,
        scheduledFor: slot.date,
        decisions: slot.decisions,
        planId: plan.id,
      });
      slot.draftId = draft.id;
      await writeJson(planFile(root, id), plan);
    }
    return plan;
  });
}

// ---- saved views ----

export const readViews = (root: string) =>
  orEmpty(readJson(inside(root, "views.json"), viewsSchema), [
    { id: "due", name: "Due this week", query: "planned=week&posting=not-posted" },
    { id: "open", name: "Not done", query: "progress=not-done" },
    { id: "numbers", name: "Posted, numbers missing", query: "attention=numbers" },
  ]);

export async function saveViews(root: string, views: z.infer<typeof viewsSchema>) {
  await writeJson(inside(root, "views.json"), viewsSchema.parse(views));
  return views;
}

// ---- post data blocks ----

/** A plain-text description of one post, to paste back into an AI chat. */
export async function postData(root: string, id: string, options: { summary?: boolean; asOf?: string } = {}): Promise<string> {
  const post = await readPost(root, id);
  const channels = await readChannels(root);
  const cards = await readCards(root);
  const config = (await readConfig(root)).insights;
  const today = options.asOf ?? localDay();
  const decisions = Object.entries(post.decisions).map(([g, o]) => `${g}/${o}`).join(", ") || "not recorded";
  const lines = [`Post id: ${post.id}`, `Title: ${post.title}`, `Format: ${post.format ?? "not set"}`, `Decisions: ${decisions}`];
  if (!post.publications.length) lines.push("Published: not recorded");
  for (const publication of post.publications) {
    const channel = channels.find((c) => c.id === publication.channelId);
    const posted = publication.postedAt ? localDay(publication.postedAt) : undefined;
    lines.push(
      "",
      `Platform: ${channel ? `${PLATFORM_LABELS[channel.platform]} @${channel.username}` : publication.channelId}`,
      `Posted: ${posted ?? "not recorded"}${posted ? ` (${Math.round((Date.parse(today) - Date.parse(posted)) / 86_400_000)} days ago)` : ""}`,
      `URL: ${publication.url || "not recorded"}`,
    );
    if (!channel) continue;
    const snapshots = publication.snapshots.filter((s) => s.asOf <= today);
    if (!snapshots.length) lines.push("Numbers: not recorded");
    for (const snapshot of snapshots) {
      const values = channel.metrics.map((m) => `${m}=${snapshot.values[m] ?? "not recorded"}`).join(", ");
      const rate = rateOf(channel.platform, config.metric, snapshot.values);
      lines.push(
        `Numbers as of ${snapshot.asOf}: ${values}`,
        `Rate ${metricLabel(channel.platform, config.metric)}: ${rate === undefined ? "not recorded" : formatRate(config.metric, rate)}`,
      );
    }
  }
  if (!options.summary) {
    lines.push("", "Full text:");
    if (post.parts.length) lines.push(post.parts.map((p, i) => `[part ${i + 1}]\n${p.text}`).join("\n"));
    else if (post.slides.length) {
      post.slides.forEach((slide, i) => {
        const text = "template" in slide
          ? Object.values(slide.fields).flat().join(" | ")
          : slide.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
        lines.push(`[slide ${i + 1}] ${text}`);
      });
      lines.push(`[caption] ${captionFile(post).trim()}`);
    } else lines.push(post.idea ? `(not built yet) ${post.idea}` : "not recorded");
  }
  return lines.join("\n");
}

// ---- reports ----

const reportFile = (root: string, id: string) => inside(root, "reports", `${reportSchema.shape.id.parse(id)}.json`);
export const readReport = (root: string, id: string) => readJson(reportFile(root, id), reportSchema);

export async function listReports(root: string): Promise<Report[]> {
  const names = await readdir(inside(root, "reports")).catch(() => [] as string[]);
  const reports = await Promise.all(names.filter((n) => /^rep-[0-9a-f]+\.json$/.test(n)).map((n) => readReport(root, n.slice(0, -5))));
  return reports.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export const reportSetup = reportSchema.pick({ channelId: true, from: true, to: true, asOf: true });

export async function createReport(root: string, input: z.infer<typeof reportSetup>): Promise<Report> {
  await requireChannel(root, input.channelId);
  const report = reportSchema.parse({
    ...input,
    id: `rep-${randomBytes(4).toString("hex")}`,
    createdAt: new Date().toISOString(),
    requestId: newRequestId(),
  });
  await writeJson(reportFile(root, report.id), report);
  return report;
}

export function removeReport(root: string, id: string): Promise<void> {
  return rm(reportFile(root, id), { force: true });
}

const profile = (channel: Channel) =>
  `## Account\n${PLATFORM_LABELS[channel.platform]} @${channel.username || "not set"}\nName: ${channel.name || "not set"}\nDescription: ${channel.description || "not set"}`;

/** Every number is calculated here; the AI only explains them. */
async function reportData(root: string, report: Report): Promise<string> {
  const channel = await requireChannel(root, report.channelId);
  const config = (await readConfig(root)).insights;
  const { posts } = await listPosts(root);
  const inRange = (m: Measurement) => {
    const day = localDay(m.publication.postedAt!);
    return day >= report.from && day <= report.to;
  };
  const data = measurements(posts, channel, config, report.asOf).filter(inRange);
  const account = await readAccount(root, channel.id);
  const first = account.filter((s) => s.asOf <= report.from).at(-1);
  const last = account.filter((s) => s.asOf <= report.asOf).at(-1);
  const describeAccount = (s: typeof last) =>
    s ? `${s.asOf}: followers ${s.followers}, reach ${s.reach ?? "not recorded"}, profile visits ${s.profileVisits ?? "not recorded"}` : "not recorded";
  const show = (value: number) => formatRate(config.metric, value);
  const tables = cardResults(await readCards(root), data).map(
    ({ group, options }) =>
      `${group.name}:\n${options
        .map((o) => `- card:${group.id}/${o.optionId} n=${o.n}, median ${show(o.median)}, range ${show(o.min)} to ${show(o.max)}, ${o.rank === "not-enough" ? "not enough data" : o.rank}`)
        .join("\n")}`,
  );
  const sorted = [...data].sort((a, b) => b.value - a.value);
  const line = (m: Measurement) =>
    `- post:${m.post.id} "${m.post.title}" ${show(m.value)}, measured ${m.age} days after posting${m.flag ? ` (${m.flag})` : ""}`;
  return [
    profile(channel),
    `## Period\n${report.from} to ${report.to}, numbers as of ${report.asOf}. Main metric: ${metricLabel(channel.platform, config.metric)}.`,
    `## Account numbers\nStart: ${describeAccount(first)}\nEnd: ${describeAccount(last)}`,
    `## By decision card\n${tables.join("\n\n") || "No measured posts."}`,
    `## Posts, best first (${sorted.length})\n${sorted.map(line).join("\n") || "none"}`,
    "These are rules of thumb from small samples, and cards used together cannot be separated.",
  ].join("\n\n");
}

export async function reportPrompt(root: string, id: string): Promise<string> {
  const report = await readReport(root, id);
  const config = await readConfig(root);
  return fill(await loadPrompt(root, "report"), {
    data: await reportData(root, report),
    language: config.language,
    requestId: report.requestId,
  });
}

/** Refs that do not point at a real card or post. */
export async function badRefs(root: string, report: Report): Promise<string[]> {
  const cards = await readCards(root);
  const ids = new Set((await listDrafts(root)).drafts.map((d) => d.id));
  return report.findings.flatMap((f) =>
    f.refs.filter((ref) => {
      const [kind, value = ""] = ref.split(/:(.*)/);
      if (kind === "post") return !ids.has(value);
      const [group, option] = value.split("/");
      return !(kind === "card" && cards.find((g) => g.id === group)?.options.some((o) => o.id === option));
    }),
  );
}

export async function parseReport(root: string, id: string, pasted: string) {
  const report = await readReport(root, id);
  const { value, notes, requestId } = readReply("report", pasted);
  const next: Report = {
    ...report,
    summary: value.summary,
    findings: value.finding.map((f) =>
      typeof f === "string" ? { refs: [], text: f } : { refs: f["@refs"].split(/\s+/).filter(Boolean), text: f["#text"] },
    ),
    caveats: value.caveat,
    dataRequests: value.data_request.map((d) => ({ post: d["@post"], need: d["@need"], why: d.why })),
  };
  const warnings = requestId === report.requestId ? [] : [OTHER_PROMPT];
  return { report: next, warnings, notes, badRefs: await badRefs(root, next) };
}

export async function saveReport(root: string, id: string, report: Report): Promise<Report> {
  const current = await readReport(root, id);
  const next = reportSchema.parse({ ...current, summary: report.summary, findings: report.findings, caveats: report.caveats, dataRequests: report.dataRequests });
  await writeJson(reportFile(root, id), next);
  return next;
}

export async function suggestPrompt(root: string, id: string): Promise<string> {
  const report = await readReport(root, id);
  if (!report.summary && !report.findings.length) throw new ConflictError("Paste and save the report first");
  const channel = await requireChannel(root, report.channelId);
  const config = await readConfig(root);
  const requestId = newRequestId();
  await writeJson(reportFile(root, id), { ...report, suggestRequestId: requestId });
  const data = [
    profile(channel),
    `## Report\n${report.summary}\n${report.findings.map((f) => `- ${f.text} [${f.refs.join(" ")}]`).join("\n")}\n${report.caveats.map((c) => `Caveat: ${c}`).join("\n")}`,
    `## Current cards\n${describeCards(await readCards(root), {})}`,
    `## Goals\n${(await readText(inside(root, "plans/goals.md"))) || "(none given)"}`,
  ].join("\n\n");
  return fill(await loadPrompt(root, "suggest"), { data, language: config.language, requestId });
}

export async function parseSuggestions(root: string, id: string, pasted: string): Promise<{ report: Report; warnings: string[] }> {
  return withLock(reportFile(root, id), async () => {
    const report = await readReport(root, id);
    const { value, requestId } = readReply("suggestions", pasted);
    // Decisions already taken are kept; new suggestions start open and change nothing.
    const decided = report.suggestions.filter((s) => s.status !== "open");
    const fresh = value.suggestion.map((s, i) => ({
      id: `sg-${decided.length + i + 1}`,
      type: s["@type"],
      target: s["@target"],
      what: s.what,
      why: s.why,
      status: "open" as const,
    }));
    const next = reportSchema.parse({ ...report, suggestions: [...decided, ...fresh] });
    await writeJson(reportFile(root, id), next);
    return { report: next, warnings: requestId === report.suggestRequestId ? [] : [OTHER_PROMPT] };
  });
}

export const suggestionAnswer = z.object({
  status: z.enum(["accepted", "rejected"]),
  what: z.string().max(500),
  why: z.string().max(2000),
  target: z.string().max(100),
});

/** Nothing changes until a suggestion is accepted. */
export function answerSuggestion(root: string, id: string, suggestionId: string, answer: z.infer<typeof suggestionAnswer>): Promise<Report> {
  return withLock(reportFile(root, id), async () => {
    const report = await readReport(root, id);
    const suggestion = report.suggestions.find((s) => s.id === suggestionId);
    if (!suggestion || suggestion.status !== "open") throw new ConflictError("This suggestion was already decided");
    Object.assign(suggestion, answer);
    if (answer.status === "accepted") {
      const cards = await readCards(root);
      const [groupId = "", optionId] = answer.target.split("/");
      const group = cards.find((g) => g.id === groupId);
      const config = await readConfig(root);
      const channel = await requireChannel(root, report.channelId);
      const idea = () =>
        createDraft(root, {
          title: answer.what.slice(0, 200) || "Suggested idea",
          idea: answer.why,
          size: config.defaultSize,
          language: config.language,
          platform: channel.platform,
          format: channel.platform === "instagram" ? "carousel" : "text",
          decisions: group && optionId && group.options.some((o) => o.id === optionId) ? { [groupId]: optionId } : {},
        });
      if (suggestion.type === "add_option" || suggestion.type === "retire_option") {
        if (!group) throw new ConflictError(`There is no card group "${groupId}". Edit the target first.`);
        if (suggestion.type === "add_option") group.options.push({ id: "", name: answer.what.slice(0, 80), description: answer.why.slice(0, 500) });
        else {
          const option = group.options.find((o) => o.id === optionId);
          if (!option) throw new ConflictError(`There is no option "${answer.target}". Edit the target first.`);
          option.archived = true;
        }
        await saveSettings(root, { cards });
      } else if (suggestion.type === "plan_change") {
        const goals = await readText(inside(root, "plans/goals.md"));
        await saveSettings(root, { goals: [goals.trim(), answer.what].filter(Boolean).join("\n") });
      } else await idea();
    }
    await writeJson(reportFile(root, id), report);
    return report;
  });
}

