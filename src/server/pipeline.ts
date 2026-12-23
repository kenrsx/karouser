import { randomBytes } from "node:crypto";
import { readdir } from "node:fs/promises";
import { isDeepStrictEqual } from "node:util";
import type { Draft, Format, Platform, Size } from "../shared/schemas.ts";
import {
  blockedBy,
  type CarouselData,
  carouselSchema,
  isThread,
  STAGE_DATA,
  STAGES,
  type StageData,
  type StageId,
  stageData,
  type ThreadData,
  threadSchema,
} from "../shared/stages.ts";
import { readAssets } from "./assets.ts";
import { createDraft, draftDir, readDraft, saveDraft } from "./drafts.ts";
import { ConflictError } from "./errors.ts";
import { captionFile, decisionsFile } from "./exports.ts";
import { inside, writeAtomic } from "./files.ts";
import { cleanCss, sanitizeHtml } from "./html-slide.ts";
import { withLock } from "./lock.ts";
import {
  type Change,
  describeChanges,
  type PromptInput,
  repairPrompt,
  revisePrompt,
  stagePrompt,
} from "./prompts.ts";
import { checkCarousel, checkDecisions, type Context, parseReply, type Reply } from "./replies.ts";
import { readCards, readTexts } from "./settings.ts";
import { readBrand, readConfig } from "./workspace.ts";
import { ReplyError } from "./xml.ts";

async function openStage(root: string, id: string, stage: StageId): Promise<Draft> {
  const draft = await readDraft(root, id);
  const reason = blockedBy(draft, stage);
  if (reason) throw new ConflictError(reason);
  return draft;
}

let lastStamp = 0;

/** Every prompt and pasted reply is kept, with names that sort in the order they were written. */
export async function log(dir: string, name: string, text: string): Promise<void> {
  lastStamp = Math.max(Date.now(), lastStamp + 1);
  const stamp = new Date(lastStamp).toISOString().replaceAll(":", "-");
  await writeAtomic(inside(dir, "log", `${stamp}-${name}`), text);
}

/** The id in the newest prompt of this stage: a reply carrying another one is probably stale. */
export async function latestRequestId(dir: string, stage: string): Promise<string | undefined> {
  const names = await readdir(inside(dir, "log")).catch(() => [] as string[]);
  const pattern = new RegExp(`-${stage}-prompt-(r-[0-9a-f]+)\\.md$`);
  return names.sort().map((name) => pattern.exec(name)?.[1]).filter(Boolean).at(-1);
}

export const OTHER_PROMPT = "This looks like a reply to another prompt. Accept it only if you are sure it is the right one.";

export const newRequestId = () => `r-${randomBytes(3).toString("hex")}`;

async function promptInput(root: string, draft: Draft, requestId: string): Promise<PromptInput> {
  return {
    root,
    draft,
    ...(await readTexts(root)),
    assets: await readAssets(root),
    brand: await readBrand(root),
    cards: await readCards(root),
    limits: (await readConfig(root)).limits,
    requestId,
  };
}

export async function createPrompt(
  root: string,
  id: string,
  stage: StageId,
  revision: { note?: string; changes?: Change[] } = {},
): Promise<string> {
  const draft = await openStage(root, id, stage);
  const changes = revision.changes ?? [];
  const brand = await readBrand(root);
  const note = changes.length > 0 ? describeChanges(changes, draft, brand.handle, Boolean(brand.logo)) : revision.note;
  if (note && !stageData(draft, stage)) throw new ConflictError("There is nothing to revise yet");
  const requestId = newRequestId();
  const input = await promptInput(root, draft, requestId);
  const prompt = note ? await revisePrompt(stage, input, note) : await stagePrompt(stage, input);
  await log(draftDir(root, id), `${stage}-prompt-${requestId}.md`, prompt);
  return prompt;
}

export async function createRepairPrompt(
  root: string,
  id: string,
  stage: StageId,
  reply: string,
  errors: string[],
): Promise<string> {
  const draft = await openStage(root, id, stage);
  const requestId = (await latestRequestId(draftDir(root, id), stage)) ?? newRequestId();
  const prompt = await repairPrompt(stage, await promptInput(root, draft, requestId), reply, errors);
  await log(draftDir(root, id), `${stage}-prompt-${requestId}.md`, prompt);
  return prompt;
}

/** A checked box survives a revised reply when the claim and its link did not change. */
function keepChecked(next: StageData["research"], current: StageData["research"] | undefined): void {
  for (const finding of next.findings) {
    finding.checked = Boolean(
      current?.findings.some((f) => f.checked && f.claim === finding.claim && f.url === finding.url),
    );
  }
}

export type ParseResult = ({ ok: true; requestWarning?: string } & Reply) | { ok: false; errors: string[] };

export async function replyContext(root: string, draft: Draft): Promise<Context> {
  const brand = await readBrand(root);
  return {
    cards: await readCards(root),
    limits: (await readConfig(root)).limits,
    findingIds: draft.research?.data.findings.map((f) => f.id) ?? [],
    assetIds: [...(await readAssets(root)).filter((a) => !a.archived).map((a) => a.id), ...draft.images.map((i) => i.id)],
    palette: brand.palette.map((c) => c.name),
    current: draft.slides.length ? { slides: draft.slides as CarouselData["slides"], caption: draft.caption, hashtags: draft.hashtags } : undefined,
    placements: (draft.brief?.data.assetRequests ?? []).flatMap((request) => {
      const assetId = draft.requestState[request.id]?.assetId;
      return assetId ? [{ slide: request.slide, assetId }] : [];
    }),
    format: draft.format ?? "carousel",
    platform: draft.platform === "threads" ? "threads" : "x",
  };
}

/** Reads a pasted reply. Nothing in the draft changes until the preview is accepted. */
export async function previewReply(root: string, id: string, stage: StageId, pasted: string): Promise<ParseResult> {
  const draft = await openStage(root, id, stage);
  await log(draftDir(root, id), `${stage}-reply.txt`, pasted);
  try {
    const reply = parseReply(stage, pasted, await replyContext(root, draft));
    if (stage === "research") keepChecked(reply.data as StageData["research"], stageData(draft, "research"));
    const expected = await latestRequestId(draftDir(root, id), stage);
    const requestWarning = expected && reply.requestId !== expected ? OTHER_PROMPT : undefined;
    return { ok: true, ...reply, requestWarning };
  } catch (error) {
    if (error instanceof ReplyError) return { ok: false, errors: error.errors };
    throw error;
  }
}

/** Ticking "checked" is not a change to the content that later stages were built on. */
function content(stage: StageId, data: unknown): unknown {
  if (stage !== "research" || !data) return data;
  const research = data as StageData["research"];
  return { ...research, findings: research.findings.map(({ checked: _, ...finding }) => finding) };
}

function markStaleAfter(draft: Draft, stage: StageId): void {
  for (const later of STAGES.slice(STAGES.indexOf(stage) + 1)) {
    if (later === "build") draft.slidesStale = Boolean(stageData(draft, "build"));
    else if (draft[later]) draft[later].stale = true;
  }
}

/** Any edit sends a done post back to draft and invalidates the exported files. */
export function touch(draft: Draft): void {
  draft.updatedAt = new Date().toISOString();
  delete draft.renderedAt;
  if (draft.status === "done") draft.status = "draft";
}

async function readForWrite(root: string, id: string, baseUpdatedAt: string): Promise<Draft> {
  const draft = await readDraft(root, id);
  if (draft.updatedAt !== baseUpdatedAt) {
    throw new ConflictError("This post changed somewhere else. Reload the page and try again.");
  }
  return draft;
}

async function acceptBuild(root: string, draft: Draft, input: unknown): Promise<void> {
  const { limits } = await readConfig(root);
  if (isThread(draft)) {
    const data: ThreadData = threadSchema.parse(input);
    if (data.parts.length > limits.parts) throw new ConflictError(`Too many parts (limit ${limits.parts})`);
    draft.parts = data.parts;
    return;
  }
  const data: CarouselData = carouselSchema.parse(input);
  checkCarousel(data, limits);
  const known = new Set([...(await readAssets(root)).map((a) => a.id), ...draft.images.map((i) => i.id)]);
  const missing = data.slides.find((s) => "assetId" in s && s.assetId && !known.has(s.assetId));
  if (missing) throw new ConflictError("A slide uses an image that no longer exists. Pick another one.");
  draft.slides = data.slides.map((slide) =>
    "template" in slide ? slide : { id: slide.id, html: sanitizeHtml(slide.html).html, css: cleanCss(slide.css).css },
  ) as Draft["slides"];
  draft.caption = data.caption;
  draft.hashtags = data.hashtags;
}

export function acceptStage(
  root: string,
  id: string,
  stage: StageId,
  input: { data: unknown; decisions: Record<string, string>; baseUpdatedAt: string; notes?: string },
): Promise<Draft> {
  return withLock(draftDir(root, id), async () => {
    await openStage(root, id, stage);
    const draft = await readForWrite(root, id, input.baseUpdatedAt);
    const cards = await readCards(root);
    checkDecisions(input.decisions, cards);
    const before = structuredClone(content(stage, stageData(draft, stage)));

    if (stage === "build") {
      await acceptBuild(root, draft, input.data);
      draft.slidesStale = false;
    } else {
      const data = STAGE_DATA[stage].parse(input.data);
      if (!isDeepStrictEqual(before, content(stage, data))) markStaleAfter(draft, stage);
      Object.assign(draft, { [stage]: { data, acceptedAt: new Date().toISOString(), stale: false } });
    }
    draft.decisions = input.decisions;
    // Undefined means "accepted by hand": keep the notes of the reply it came from.
    if (input.notes !== undefined) draft.notes = { ...draft.notes, [stage]: input.notes };
    if (draft.status === "idea") draft.status = "draft";
    touch(draft);
    await saveDraft(root, draft);

    await writeAtomic(inside(draftDir(root, id), "decisions.md"), decisionsFile(draft, cards));
    if (stage === "build" && !isThread(draft)) {
      await writeAtomic(inside(draftDir(root, id), "caption.md"), captionFile(draft));
    }
    return draft;
  });
}

export type Details = Partial<{
  title: string;
  idea: string;
  language: string;
  format: Format | null;
  platform: Platform | null;
  size: Size;
  scheduledFor: string | null;
  decisions: Record<string, string>;
  mode: "template" | "html";
}>;

/** Everything about a post that is not a stage result. null clears a value. */
export function updateDetails(root: string, id: string, patch: Details, baseUpdatedAt?: string): Promise<Draft> {
  return withLock(draftDir(root, id), async () => {
    const draft = baseUpdatedAt ? await readForWrite(root, id, baseUpdatedAt) : await readDraft(root, id);
    const before = structuredClone(draft);
    if (patch.decisions) checkDecisions(patch.decisions, await readCards(root));
    for (const [key, value] of Object.entries(patch)) {
      if (value === null) delete (draft as Record<string, unknown>)[key];
      else if (value !== undefined) (draft as Record<string, unknown>)[key] = value;
    }
    if (draft.format !== before.format && stageData(before, "build")) {
      throw new ConflictError("This post is already built. Use Repurpose to make the other format.");
    }
    // A text post is for X or Threads; a carousel is an Instagram one.
    if (draft.format === "carousel") draft.platform = "instagram";
    if (draft.format === "text" && draft.platform === "instagram") delete draft.platform;
    if (isDeepStrictEqual(before, draft)) return draft;

    const rewritten = ["title", "idea", "language"].some(
      (key) => before[key as "title"] !== draft[key as "title"],
    );
    if (rewritten) {
      for (const stage of ["expansion", "research", "brief"] as const) {
        if (draft[stage]) draft[stage].stale = true;
      }
      draft.slidesStale = Boolean(stageData(draft, "build"));
    }
    // Moving the planned date is not a change to the post itself.
    const onlyPlanning = isDeepStrictEqual({ ...before, scheduledFor: draft.scheduledFor, decisions: draft.decisions }, draft);
    if (onlyPlanning) draft.updatedAt = new Date().toISOString();
    else touch(draft);
    await saveDraft(root, draft);
    return draft;
  });
}

/** "done" is exported and approved by the user. */
export function setStatus(root: string, id: string, status: "draft" | "done"): Promise<Draft> {
  return withLock(draftDir(root, id), async () => {
    const draft = await readDraft(root, id);
    if (status === "done") {
      if (!draft.renderedAt) throw new ConflictError("Export the post first");
      if (draft.slidesStale) throw new ConflictError("The build is out of date: review it before marking done");
    }
    draft.status = status;
    draft.updatedAt = new Date().toISOString();
    await saveDraft(root, draft);
    return draft;
  });
}

/** A text post from a carousel or the reverse, sharing its idea, research and brief. */
export async function repurpose(root: string, id: string, platform: Platform): Promise<Draft> {
  const source = await readDraft(root, id);
  const format: Format = platform === "instagram" ? "carousel" : "text";
  const carried = (["expansion", "research", "brief"] as const).reduce<Partial<Draft>>((acc, key) => {
    if (source[key]) Object.assign(acc, { [key]: structuredClone(source[key]) });
    return acc;
  }, {});
  // The outline was written for the other format, so it should be looked at again.
  if (carried.brief) carried.brief.stale = true;
  return createDraft(root, {
    title: source.title,
    idea: source.idea,
    size: source.size,
    language: source.language,
    status: source.expansion ? "draft" : "idea",
    format,
    platform,
    sourceId: id,
    ...carried,
  });
}
