import { access, constants, cp, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, rmdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ConflictError } from "./errors.ts";
import { writeAtomic } from "./files.ts";

// Where the workspace is: KAROUSER_WORKSPACE, else the folder chosen in the app, else ./workspace.
// Where backups are written: the folder chosen in the app, else <workspace>/backups.

const project = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
export const DEFAULT_WORKSPACE = path.join(project, "workspace");

export type Location = {
  root: string;
  /** Files that remember the chosen folders. They live next to the app, not in a workspace. */
  pointer: string;
  exportPointer: string;
  locked: boolean;
  missing?: string;
};

/** What a workspace holds, and so what moves along to a new one. */
const CONTENTS = ["companies", "backups", "replaced", "ai.json", "tools.json"];
/** Folders of a home folder that are never emptied, whatever is confirmed. */
const PERSONAL = ["Desktop", "Documents", "Downloads", "Music", "Pictures", "Videos", "Movies", "Library", "AppData", "OneDrive"];

const isDirectory = (dir: string) =>
  stat(dir).then(
    (s) => s.isDirectory(),
    () => false,
  );

const remembered = async (pointer: string) => (await readFile(pointer, "utf8").catch(() => "")).trim();

export async function locate(env = process.env.KAROUSER_WORKSPACE, files = project): Promise<Location> {
  const at = { pointer: path.join(files, ".workspace-path"), exportPointer: path.join(files, ".export-path") };
  if (env) return { ...at, root: path.resolve(env), locked: true };
  const chosen = await remembered(at.pointer);
  if (!chosen) return { ...at, root: DEFAULT_WORKSPACE, locked: false };
  // A drive that is not connected must not turn into a new, empty workspace in its place.
  if (!(await isDirectory(chosen))) return { ...at, root: DEFAULT_WORKSPACE, locked: false, missing: chosen };
  return { ...at, root: chosen, locked: false };
}

function absolute(input: string): string {
  const expanded = input.trim().replace(/^~(?=$|[/\\])/, homedir());
  if (!path.isAbsolute(expanded)) throw new ConflictError("Give the full path of the folder");
  return path.resolve(expanded);
}

/** The path with links followed, also when its last parts do not exist yet. */
async function real(dir: string): Promise<string> {
  try {
    return await realpath(dir);
  } catch {
    const parent = path.dirname(dir);
    return parent === dir ? dir : path.join(await real(parent), path.basename(dir));
  }
}

const within = (outer: string, inner: string) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);

/** The folders inside one folder, for choosing in the browser. */
export async function listFolders(input: string) {
  const dir = absolute(input);
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => {
    throw new ConflictError(`Cannot open ${dir}`);
  });
  return {
    path: dir,
    parent: path.dirname(dir) === dir ? null : path.dirname(dir),
    folders: entries
      .filter((e) => e.isDirectory() && !e.name.startsWith("."))
      .map((e) => ({ name: e.name, path: path.join(dir, e.name) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export type FolderCheck = {
  path: string;
  /** "workspace" already holds Karouser data; "other" holds something else. */
  kind: "same" | "empty" | "workspace" | "other";
  entries: string[];
};

/** Looks at a folder before it becomes the workspace, and refuses the ones that must never be emptied. */
export async function inspectFolder(current: string, input: string, exportDir: string): Promise<FolderCheck> {
  const target = await real(absolute(input));
  const now = await real(current);
  if (target === now) return { path: target, kind: "same", entries: [] };

  const home = await real(homedir());
  const app = await real(project);
  const exports = await real(exportDir);
  const refuse = (why: string) => new ConflictError(`${target} cannot be the workspace: ${why}. Choose or make another folder.`);
  if (path.dirname(target) === target) throw refuse("it is a whole drive");
  if (within(target, home)) throw refuse("it is or holds your home folder");
  if (path.dirname(target) === home && (PERSONAL.includes(path.basename(target)) || path.basename(target).startsWith("."))) {
    throw refuse("it is one of your main folders");
  }
  if (target !== path.join(app, "workspace") && (within(target, app) || within(app, target))) {
    throw refuse("it holds Karouser itself");
  }
  if (within(target, now) || within(now, target)) throw refuse("it is inside the current workspace, or holds it");
  // The export folder inside the current workspace moves along, so it is not at risk.
  if (!within(now, exports) && within(target, exports)) throw refuse("it holds your export folder");

  const entries = (await readdir(target).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw new ConflictError(`Cannot open ${target}`);
  })).sort();
  const kind = !entries.length ? "empty" : (await isDirectory(path.join(target, "companies"))) ? "workspace" : "other";
  return { path: target, kind, entries };
}

export type FolderAction = "copy" | "open" | "replace";

/**
 * Makes a folder the workspace. "copy" fills an empty folder, "open" uses the Karouser data already
 * there, and "replace" deletes everything in the folder for good and puts the current workspace in it.
 * The current workspace itself is never touched.
 */
export async function useFolder(current: string, input: string, at: Pick<Location, "pointer">, action: FolderAction, exportDir: string): Promise<string> {
  const { path: target, kind } = await inspectFolder(current, input, exportDir);
  if (kind === "same") return current;
  if (action === "open" && kind !== "workspace") throw new ConflictError("This folder has no Karouser data to open");
  if (action === "copy" && kind !== "empty") throw new ConflictError("This folder is not empty");
  await mkdir(target, { recursive: true });
  await access(target, constants.W_OK).catch(() => {
    throw new ConflictError(`Cannot write to ${target}`);
  });

  if (action !== "open") {
    // Copied next to the old files first, so a failed copy deletes nothing.
    const staging = await mkdtemp(path.join(target, ".karouser-moving-"));
    try {
      for (const name of CONTENTS) {
        await cp(path.join(current, name), path.join(staging, name), { recursive: true }).catch((error) => {
          if (error.code !== "ENOENT") throw error;
        });
      }
    } catch (error) {
      await rm(staging, { recursive: true, force: true });
      throw error;
    }
    if (action === "replace") {
      for (const name of await readdir(target)) {
        if (name !== path.basename(staging)) await rm(path.join(target, name), { recursive: true, force: true });
      }
    }
    for (const name of await readdir(staging)) await rename(path.join(staging, name), path.join(target, name));
    await rmdir(staging);
  }

  if (target === (await real(DEFAULT_WORKSPACE))) await rm(at.pointer, { force: true });
  else await writeAtomic(at.pointer, `${target}\n`);
  return target;
}

export type ExportFolder = { path: string; custom: boolean };

export async function exportFolder(workspace: string, pointer?: string): Promise<ExportFolder> {
  const chosen = pointer ? await remembered(pointer) : "";
  return chosen ? { path: chosen, custom: true } : { path: path.join(workspace, "backups"), custom: false };
}

/** The folder to write a backup into. A chosen folder that is gone is reported, not made again. */
export async function readyExportFolder(folder: ExportFolder): Promise<string> {
  if (folder.custom && !(await isDirectory(folder.path))) {
    throw new ConflictError(`The export folder ${folder.path} is not there. Connect it or choose another.`);
  }
  await mkdir(folder.path, { recursive: true });
  return folder.path;
}

/** `null` goes back to <workspace>/backups. Nothing in either folder is moved or deleted. */
export async function setExportFolder(workspace: string, pointer: string, input: string | null): Promise<ExportFolder> {
  if (input === null) {
    await rm(pointer, { force: true });
  } else {
    const target = await real(absolute(input));
    if (within(path.join(await real(workspace), "companies"), target)) throw new ConflictError("Choose a folder outside your companies");
    await mkdir(target, { recursive: true }).catch(() => {
      throw new ConflictError(`Cannot make ${target}`);
    });
    await access(target, constants.W_OK).catch(() => {
      throw new ConflictError(`Cannot write to ${target}`);
    });
    await writeAtomic(pointer, `${target}\n`);
  }
  return exportFolder(workspace, pointer);
}
