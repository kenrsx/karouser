import { mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, expect, it } from "vitest";
import { inspectFolder, locate, useFolder } from "../src/server/location.ts";
import { startServer } from "../src/server/server.ts";

let parent: string;
beforeAll(async () => {
  parent = await realpath(await mkdtemp(path.join(tmpdir(), "karouser-")));
});
afterAll(() => rm(parent, { recursive: true, force: true }));

async function running(name: string) {
  const root = path.join(parent, name);
  const location = { root, pointer: path.join(parent, `${name}.workspace`), exportPointer: path.join(parent, `${name}.export`), locked: false };
  const server = await startServer({ root, port: 0, location });
  const call = async (url: string, method = "GET", body?: object) => {
    const response = await fetch(server.url + url, { method, body: body && JSON.stringify(body) });
    return (await response.json()) as any;
  };
  await call("/api/companies", "POST", { name: "Kopi" });
  return { root, location, server, call };
}

it("fills an empty folder while running, keeps the old one, and remembers the choice", async () => {
  const { root, location, server, call } = await running("old");
  const next = path.join(parent, "new");
  try {
    expect(await call("/api/workspace", "PUT", { path: next, action: "copy" })).toEqual({ path: next });
    expect((await call("/api/workspace")).path).toBe(next);
    expect((await call("/api/companies")).companies.map((c: { id: string }) => c.id)).toEqual(["kopi"]);
    expect(await readFile(path.join(root, "companies/kopi/company.json"), "utf8")).toContain("Kopi");
    expect((await readFile(location.pointer, "utf8")).trim()).toBe(next);
  } finally {
    await server.close();
  }
});

it("empties a folder only when told to replace it, without following links out of it", async () => {
  const { server, call } = await running("replacing");
  const target = path.join(parent, "full");
  const outside = path.join(parent, "outside");
  await mkdir(path.join(target, "stuff"), { recursive: true });
  await mkdir(outside);
  await writeFile(path.join(outside, "keep.txt"), "keep");
  await writeFile(path.join(target, ".hidden"), "x");
  await symlink(outside, path.join(target, "link"), "junction");
  try {
    expect(await call("/api/workspace/inspect", "POST", { path: target })).toMatchObject({ kind: "other", entries: [".hidden", "link", "stuff"] });
    expect((await call("/api/workspace", "PUT", { path: target, action: "copy" })).error).toContain("not empty");
    expect((await call("/api/workspace", "PUT", { path: target, action: "open" })).error).toContain("no Karouser data");
    expect(await readdir(target)).toHaveLength(3);

    await call("/api/workspace", "PUT", { path: target, action: "replace" });
    expect(await readdir(target)).toEqual(["companies"]);
    expect(await readdir(outside)).toEqual(["keep.txt"]);
  } finally {
    await server.close();
  }
});

it("writes backups to the chosen export folder, and reports it when it is gone", async () => {
  const { server, call } = await running("exporting");
  const exports = path.join(parent, "exports");
  try {
    expect(await call("/api/export-folder", "PUT", { path: exports })).toEqual({ path: exports, custom: true });
    const made = await call("/api/companies/kopi/backups", "POST");
    expect(await readdir(exports)).toEqual([made.name]);
    expect((await call("/api/backups")).map((b: { name: string }) => b.name)).toEqual([made.name]);
    // A folder that holds the export folder would take the backups with it.
    expect((await call("/api/workspace/inspect", "POST", { path: exports })).error).toContain("export folder");
    await rm(exports, { recursive: true });
    expect((await call("/api/companies/kopi/backups", "POST")).error).toContain("is not there");
  } finally {
    await server.close();
  }
});

// Only looks, never changes anything: these are real folders.
it("never offers to empty a drive, the home folder, main folders or the app", async () => {
  const project = fileURLToPath(new URL("..", import.meta.url));
  const current = path.join(parent, "current");
  const home = homedir();
  for (const folder of [path.parse(home).root, path.dirname(home), home, path.join(home, "Documents"), path.join(home, ".ssh"), project, path.join(project, "src"), path.dirname(project)]) {
    await expect(inspectFolder(current, folder, path.join(current, "backups")), folder).rejects.toThrow("cannot be the workspace");
  }
  await expect(inspectFolder(current, path.join(current, "in"), current)).rejects.toThrow("cannot be the workspace");
  await expect(useFolder(current, "relative", { pointer: path.join(parent, "p") }, "replace", current)).rejects.toThrow("full path");
});

it("does not make a new workspace where a chosen one has gone missing", async () => {
  const files = path.join(parent, "app");
  await mkdir(files);
  await writeFile(path.join(files, ".workspace-path"), path.join(parent, "unplugged"));
  expect((await locate("", files)).missing).toBe(path.join(parent, "unplugged"));
});
