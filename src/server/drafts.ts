import { randomBytes } from "node:crypto";
import { cp, mkdir, readdir, rename, rm } from "node:fs/promises";
import { localDay } from "../shared/dates.ts";
import { type Draft, draftSchema } from "../shared/schemas.ts";
import { InvalidFileError, inside, readJson, writeJson } from "./files.ts";
import { withLock } from "./lock.ts";

export const DRAFT_ID = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]{1,60}$/;

export class NotFoundError extends Error {}

export function draftDir(root: string, id: string): string {
  if (!DRAFT_ID.test(id)) throw new NotFoundError("No such draft");
  return inside(root, "drafts", id);
}

export function slugify(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 40)
    .replace(/^-+|-+$/g, "");
  return slug || "untitled";
}

export async function readDraft(root: string, id: string): Promise<Draft> {
  const file = inside(draftDir(root, id), "draft.json");
  let draft: Draft;
  try {
    draft = await readJson(file, draftSchema);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") throw new NotFoundError("No such draft");
    throw error;
  }
  if (draft.id !== id) throw new InvalidFileError(file, `id "${draft.id}" does not match its folder`);
  return draft;
}

export async function listDrafts(root: string): Promise<{ drafts: Draft[]; problems: string[] }> {
  const entries = await readdir(inside(root, "drafts"), { withFileTypes: true });
  const drafts: Draft[] = [];
  const problems: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    if (!DRAFT_ID.test(entry.name)) {
      problems.push(`drafts/${entry.name}: folder name is not a draft id, skipped`);
      continue;
    }
    try {
      drafts.push(await readDraft(root, entry.name));
    } catch (error) {
      problems.push((error as Error).message);
    }
  }
  drafts.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { drafts, problems };
}

export async function saveDraft(root: string, draft: Draft): Promise<void> {
  await writeJson(inside(draftDir(root, draft.id), "draft.json"), draftSchema.parse(draft));
}

export type NewDraft = Pick<Draft, "title" | "idea" | "size" | "language"> &
  Partial<
    Pick<Draft, "status" | "mode" | "format" | "platform" | "slides" | "caption" | "hashtags" | "scheduledFor" | "decisions" | "planId" | "sourceId" | "expansion" | "research" | "brief">
  >;

async function newId(title: string): Promise<string> {
  return `${localDay()}-${slugify(title)}-${randomBytes(2).toString("hex")}`;
}

/** The folder name is chosen once, here, and never renamed. */
export async function createDraft(root: string, input: NewDraft): Promise<Draft> {
  const now = new Date().toISOString();
  const id = await newId(input.title);
  const draft = draftSchema.parse({
    status: "idea",
    slides: [],
    caption: "",
    hashtags: [],
    decisions: {},
    mode: "html",
    ...input,
    schemaVersion: 2,
    id,
    createdAt: now,
    updatedAt: now,
  });
  await mkdir(inside(root, "drafts"), { recursive: true });
  await mkdir(draftDir(root, id)); // fails on the unlikely id collision instead of overwriting
  await saveDraft(root, draft);
  return draft;
}

/** Moves the post folder to the trash, so a wrong click can be undone. */
export function trashDraft(root: string, id: string): Promise<void> {
  const from = draftDir(root, id);
  return withLock(from, async () => {
    await mkdir(inside(root, "trash"), { recursive: true });
    await rename(from, inside(root, "trash", id)).catch((error) => {
      if (error.code === "ENOENT") throw new NotFoundError("No such post");
      throw error;
    });
  });
}

export function restoreDraft(root: string, id: string): Promise<void> {
  const to = draftDir(root, id);
  return withLock(to, async () => {
    await rename(inside(root, "trash", id), to).catch((error) => {
      if (error.code === "ENOENT") throw new NotFoundError("It is no longer in the trash");
      throw error;
    });
  });
}

/** A copy of a post under a new id, without its publishing history. */
export async function duplicateDraft(root: string, id: string): Promise<Draft> {
  const source = await readDraft(root, id);
  const now = new Date().toISOString();
  const title = `${source.title} (copy)`.slice(0, 200);
  const copy = await newId(title);
  await cp(draftDir(root, id), draftDir(root, copy), { recursive: true, errorOnExist: true, force: false });
  for (const leftover of ["publications.json", "log", "slides"]) {
    await rm(inside(draftDir(root, copy), leftover), { recursive: true, force: true });
  }
  const draft: Draft = { ...source, id: copy, title, createdAt: now, updatedAt: now, sourceId: id };
  delete draft.renderedAt;
  delete draft.planId;
  delete draft.scheduledFor;
  if (draft.status === "done") draft.status = "draft";
  await saveDraft(root, draft);
  return draft;
}
