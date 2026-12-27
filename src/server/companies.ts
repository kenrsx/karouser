import { cp, mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { type Company, companySchema, draftSchema, brandSchema, DEFAULT_METRICS } from "../shared/schemas.ts";
import { slugify } from "./drafts.ts";
import { ConflictError } from "./errors.ts";
import { inside, readJson, writeJson } from "./files.ts";
import { withLock } from "./lock.ts";
import { initWorkspace } from "./workspace.ts";

/** What version 1 kept at the top of the workspace and now belongs to a company. */
const LEGACY = ["company.md", "brand", "assets", "cards", "plans", "drafts", "config.json"];

const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  );

export const companyDir = (workspace: string, id: string) =>
  inside(workspace, "companies", companySchema.shape.id.parse(id));

export async function needsMigration(workspace: string): Promise<boolean> {
  if (await exists(inside(workspace, "companies"))) return false;
  for (const name of ["drafts", "company.md", "brand"]) if (await exists(inside(workspace, name))) return true;
  return false;
}

export async function suggestName(workspace: string): Promise<string> {
  const text = await readFile(inside(workspace, "company.md"), "utf8").catch(() => "");
  // The starter file of earlier versions is a placeholder, not a name.
  const starter = ["Company", "What you do, your audience, offers and tone."];
  const line = text.split("\n").map((l) => l.replace(/^#+\s*/, "").trim()).find((l) => l && !starter.includes(l));
  return (line ?? "My company").slice(0, 80);
}

export async function listCompanies(workspace: string): Promise<{ companies: Company[]; problems: string[] }> {
  const entries = await readdir(inside(workspace, "companies"), { withFileTypes: true }).catch(() => []);
  const companies: Company[] = [];
  const problems: string[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    try {
      const file = inside(workspace, "companies", entry.name, "company.json");
      companies.push(await readJson(file, companySchema));
    } catch (error) {
      problems.push((error as Error).message);
    }
  }
  return { companies: companies.sort((a, b) => a.name.localeCompare(b.name)), problems };
}

export async function freeId(workspace: string, name: string): Promise<string> {
  const base = slugify(name);
  let id = base;
  for (let n = 2; await exists(inside(workspace, "companies", id)); n++) id = `${base}-${n}`;
  return id;
}

export function createCompany(workspace: string, name: string, copyCardsFrom?: string): Promise<Company> {
  return withLock(inside(workspace, "companies"), async () => {
    await mkdir(inside(workspace, "companies"), { recursive: true });
    const company = companySchema.parse({ id: await freeId(workspace, name), name: name.trim() });
    const dir = companyDir(workspace, company.id);
    await mkdir(dir);
    if (copyCardsFrom) {
      await mkdir(inside(dir, "cards"), { recursive: true });
      await cp(inside(companyDir(workspace, copyCardsFrom), "cards/cards.json"), inside(dir, "cards/cards.json"));
    }
    await initWorkspace(dir);
    await writeJson(inside(dir, "company.json"), company);
    return company;
  });
}

/** Renames or archives. A company folder is never deleted. */
export async function updateCompany(workspace: string, id: string, patch: { name?: string; archived?: boolean }) {
  const file = inside(companyDir(workspace, id), "company.json");
  return withLock(file, async () => {
    const company = companySchema.parse({ ...(await readJson(file, companySchema)), ...patch });
    await writeJson(file, company);
    return company;
  });
}

async function countFiles(dir: string): Promise<number> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true }).catch(() => []);
  return entries.filter((e) => e.isFile()).length;
}

/** Version 1 drafts become version 2 carousels; posting dates become Instagram publications. */
async function upgradeData(dir: string): Promise<void> {
  const drafts = await readdir(inside(dir, "drafts"), { withFileTypes: true }).catch(() => []);
  let postedAny = false;
  for (const entry of drafts) {
    if (!entry.isDirectory()) continue;
    const file = inside(dir, "drafts", entry.name, "draft.json");
    let raw: Record<string, unknown>;
    try {
      raw = JSON.parse(await readFile(file, "utf8"));
    } catch {
      continue; // an unreadable draft is reported by the app, not touched here
    }
    if (raw.schemaVersion !== 1) continue;
    const parsed = draftSchema.safeParse(raw);
    if (!parsed.success) continue;
    await writeJson(file, parsed.data);
    if (typeof raw.postedAt === "string") {
      postedAny = true;
      const insights = inside(dir, "drafts", entry.name, "insights.json");
      const old = await readFile(insights, "utf8").then(JSON.parse, () => []);
      const snapshots = (Array.isArray(old) ? old : [old]).map(({ measuredAt, ...values }) => ({
        asOf: String(measuredAt).slice(0, 10),
        values,
      }));
      await writeJson(inside(dir, "drafts", entry.name, "publications.json"), [
        { id: "pub-1", channelId: "instagram", postedAt: raw.postedAt, snapshots },
      ]);
    }
  }
  const brand = await readFile(inside(dir, "brand/brand.json"), "utf8").then(JSON.parse, () => null);
  const parsedBrand = brandSchema.safeParse(brand);
  if (parsedBrand.success) await writeJson(inside(dir, "brand/brand.json"), parsedBrand.data);
  const handle = parsedBrand.success ? parsedBrand.data.handle.replace(/^@/, "") : "";
  if (handle || postedAny) {
    await writeJson(inside(dir, "channels.json"), [
      {
        id: "instagram",
        platform: "instagram",
        username: handle,
        name: handle,
        description: "",
        metrics: DEFAULT_METRICS.instagram,
      },
    ]);
  }
}

/** Backs up, moves everything under one company, checks nothing was lost, and undoes it otherwise. */
export function migrateWorkspace(workspace: string, name: string): Promise<{ company: Company; backup: string }> {
  return withLock(inside(workspace, "companies"), async () => {
    if (!(await needsMigration(workspace))) throw new ConflictError("This workspace does not need migrating");
    const stamp = new Date().toISOString().slice(0, 19).replaceAll(":", "-");
    const backup = `${path.resolve(workspace)}-backup-${stamp}`;
    await cp(workspace, backup, { recursive: true, errorOnExist: true, force: false });

    const id = slugify(name);
    const dir = inside(workspace, "companies", id);
    try {
      const company = companySchema.parse({ id, name: name.trim() });
      await mkdir(dir, { recursive: true });
      let expected = 0;
      for (const item of LEGACY) {
        const from = inside(workspace, item);
        if (!(await exists(from))) continue;
        expected += (await stat(from)).isDirectory() ? await countFiles(from) : 1;
        await rename(from, inside(dir, item));
      }
      if ((await countFiles(dir)) !== expected) throw new Error("File counts do not match after moving");
      await upgradeData(dir);
      await initWorkspace(dir);
      await writeJson(inside(dir, "company.json"), company);
      return { company, backup };
    } catch (error) {
      await rm(workspace, { recursive: true, force: true });
      await cp(backup, workspace, { recursive: true });
      throw new Error(`Migration failed and the backup was restored: ${(error as Error).message}`);
    }
  });
}

