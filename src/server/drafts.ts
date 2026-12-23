import { randomBytes } from "node:crypto";
import { mkdir, readdir } from "node:fs/promises";
import { type Draft, draftSchema } from "../shared/schemas.ts";
import { InvalidFileError, inside, readJson, writeJson } from "./files.ts";

const DRAFT_ID = /^\d{4}-\d{2}-\d{2}-[a-z0-9-]{1,60}$/;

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
  Partial<Pick<Draft, "status" | "slides" | "caption" | "hashtags">>;

/** The folder name is chosen once, here, and never renamed. */
export async function createDraft(root: string, input: NewDraft): Promise<Draft> {
  const now = new Date();
  const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map((n) => String(n).padStart(2, "0"))
    .join("-");
  const id = `${day}-${slugify(input.title)}-${randomBytes(2).toString("hex")}`;
  const draft = draftSchema.parse({
    status: "idea",
    slides: [],
    caption: "",
    hashtags: [],
    ...input,
    schemaVersion: 1,
    id,
    decisions: {},
    mode: "template",
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
  await mkdir(inside(root, "drafts"), { recursive: true });
  await mkdir(draftDir(root, id)); // fails on the unlikely id collision instead of overwriting
  await saveDraft(root, draft);
  return draft;
}
