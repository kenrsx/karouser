import { createWriteStream } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import { DatabaseSync } from "node:sqlite";
import { type Company, companySchema } from "../shared/schemas.ts";
import { companyDir, freeId } from "./companies.ts";
import { NotFoundError } from "./drafts.ts";
import { ConflictError } from "./errors.ts";
import { inside, readJson, writeJson } from "./files.ts";
import { withLock } from "./lock.ts";
import { initWorkspace } from "./workspace.ts";

// One SQLite file holds one company: every file of its folder, byte for byte.

const FORMAT = "karouser-company";
const VERSION = "1";
const MAX_BACKUP_BYTES = 2 * 1024 ** 3;

export class BackupError extends Error {}

export type BackupFile = { name: string; size: number; madeAt: string };

export type ImportMode = "new" | "copy" | "replace";
export type BackupSummary = { company: Company; posts: number; files: number; exportedAt: string; exists: boolean };

const scratch = () => mkdtemp(path.join(tmpdir(), "karouser-backup-"));
const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  );
const stamp = () => new Date().toISOString().slice(0, 23).replaceAll(/[:.]/g, "-");

const isBackupName = (name: string) => /^karouser-[^/\\\0]+\.sqlite$/.test(name);

/** The path of one backup in the export folder. */
export async function backupFile(dir: string, name: string): Promise<string> {
  if (!isBackupName(name)) throw new NotFoundError("No such backup");
  const file = inside(dir, name);
  if (!(await exists(file))) throw new NotFoundError("No such backup");
  return file;
}

export async function listBackups(dir: string): Promise<BackupFile[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  const files = await Promise.all(
    entries
      .filter((e) => e.isFile() && isBackupName(e.name))
      .map(async (e) => {
        const info = await stat(inside(dir, e.name));
        return { name: e.name, size: info.size, madeAt: info.mtime.toISOString() };
      }),
  );
  return files.sort((a, b) => b.madeAt.localeCompare(a.madeAt));
}

/** Writes the company into a new SQLite file in the export folder. */
export async function exportCompany(workspace: string, id: string, dir: string): Promise<BackupFile> {
  const root = companyDir(workspace, id);
  const company = await readJson(inside(root, "company.json"), companySchema).catch((error) => {
    if (error.code === "ENOENT") throw new NotFoundError("No such company");
    throw error;
  });
  await mkdir(dir, { recursive: true });
  const name = `karouser-${company.id}-${stamp().toLowerCase()}.sqlite`;
  const target = inside(dir, name);
  // Written under another name, so an interrupted export never looks like a backup.
  const temp = `${target}.tmp`;
  try {
    const db = new DatabaseSync(temp);
    try {
      db.exec("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); CREATE TABLE file (path TEXT PRIMARY KEY, data BLOB NOT NULL); BEGIN");
      const meta = db.prepare("INSERT INTO meta VALUES (?, ?)");
      meta.run("format", FORMAT);
      meta.run("version", VERSION);
      meta.run("exportedAt", new Date().toISOString());
      const insert = db.prepare("INSERT INTO file VALUES (?, ?)");
      for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
        // Links are left out: a backup only ever holds what is inside the company folder.
        if (!entry.isFile() || entry.name.endsWith(".tmp")) continue;
        const full = path.join(entry.parentPath, entry.name);
        insert.run(path.relative(root, full).split(path.sep).join("/"), await readFile(full));
      }
      db.exec("COMMIT");
    } finally {
      db.close();
    }
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
  const info = await stat(target);
  return { name, size: info.size, madeAt: info.mtime.toISOString() };
}

/** Saves an uploaded backup to a temporary file for as long as `job` needs it. */
export async function withUpload<T>(body: globalThis.ReadableStream<Uint8Array> | null, job: (file: string) => Promise<T>): Promise<T> {
  if (!body) throw new BackupError("Choose a backup file");
  const dir = await scratch();
  try {
    const file = path.join(dir, "upload.sqlite");
    let size = 0;
    const limit = new Transform({
      transform(chunk: Buffer, _, next) {
        size += chunk.length;
        next(size > MAX_BACKUP_BYTES ? new BackupError("The file is larger than 2 GB") : null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(body as ReadableStream), limit, createWriteStream(file));
    return await job(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** A path from a backup is untrusted: only plain names, on every system. */
function safeParts(name: string): string[] {
  const parts = name.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || /[\\:\0]/.test(part))) {
    throw new BackupError(`The backup holds a file with an unsafe name: ${name}`);
  }
  return parts;
}

function open<T>(file: string, job: (db: DatabaseSync, meta: Map<string, string>) => T): T {
  const wrong = "This is not a Karouser company backup";
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(file, { readOnly: true });
    // Real tables only: a view in a crafted file could run for ever.
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('meta', 'file')").all();
    if (tables.length !== 2) throw new BackupError(wrong);
    const rows = db.prepare("SELECT key, value FROM meta").all() as { key: string; value: string }[];
    const meta = new Map(rows.map((row) => [row.key, row.value]));
    if (meta.get("format") !== FORMAT) throw new BackupError(wrong);
    if (meta.get("version") !== VERSION) throw new BackupError("This backup was made by a newer Karouser. Run karouser update first.");
    return job(db, meta);
  } catch (error) {
    if (error instanceof BackupError) throw error;
    if ((error as { code?: string }).code === "ERR_SQLITE_ERROR") throw new BackupError(`${wrong}, or it is damaged`);
    throw error;
  } finally {
    db?.close();
  }
}

function readCompany(db: DatabaseSync): Company {
  const row = db.prepare("SELECT data FROM file WHERE path = 'company.json'").get() as { data: Uint8Array } | undefined;
  try {
    return companySchema.parse(JSON.parse(Buffer.from(row!.data).toString("utf8")));
  } catch {
    throw new BackupError("The backup has no readable company");
  }
}

/** What a backup holds, without importing it. */
export async function inspectBackup(workspace: string, file: string): Promise<BackupSummary> {
  const summary = open(file, (db, meta) => {
    const paths = (db.prepare("SELECT path FROM file").all() as { path: string }[]).map((row) => String(row.path));
    return {
      company: readCompany(db),
      posts: paths.filter((p) => /^drafts\/[^/]+\/draft\.json$/.test(p)).length,
      files: paths.length,
      exportedAt: meta.get("exportedAt") ?? "",
    };
  });
  return { ...summary, exists: await exists(companyDir(workspace, summary.company.id)) };
}

/**
 * Unpacks next to the companies first, so a bad file changes nothing. A replaced company is moved to
 * `replaced/`, never deleted.
 */
export function importCompany(workspace: string, file: string, mode: ImportMode): Promise<{ company: Company; replaced?: string }> {
  return withLock(inside(workspace, "companies"), async () => {
    await mkdir(inside(workspace, "companies"), { recursive: true });
    const staging = await mkdtemp(inside(workspace, "import-"));
    try {
      const writes: [string, Uint8Array][] = [];
      let company = open(file, (db) => {
        for (const row of db.prepare("SELECT path, data FROM file").iterate()) {
          if (!(row.data instanceof Uint8Array)) throw new BackupError("The backup is damaged");
          writes.push([inside(staging, ...safeParts(String(row.path))), row.data]);
        }
        return readCompany(db);
      });
      for (const [target, data] of writes) {
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, data, { flag: "wx" });
      }

      const taken = await exists(companyDir(workspace, company.id));
      if (taken && mode === "new") throw new ConflictError("This company is already here. Choose to replace it or add a copy.");
      if (taken && mode === "copy") {
        const name = `${company.name.slice(0, 69)} (imported)`;
        company = companySchema.parse({ ...company, id: await freeId(workspace, name), name });
        await writeJson(inside(staging, "company.json"), company);
      }
      await initWorkspace(staging);

      const target = companyDir(workspace, company.id);
      let replaced: string | undefined;
      if (taken && mode === "replace") {
        await mkdir(inside(workspace, "replaced"), { recursive: true });
        replaced = inside(workspace, "replaced", `${company.id}-${stamp()}`);
        await rename(target, replaced);
      }
      try {
        await rename(staging, target);
      } catch (error) {
        if (replaced) await rename(replaced, target);
        throw error;
      }
      return { company, replaced };
    } finally {
      await rm(staging, { recursive: true, force: true });
    }
  });
}
