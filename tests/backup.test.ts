import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createWorkspaceApp } from "../src/server/app.ts";
import { companyDir, createCompany, listCompanies } from "../src/server/companies.ts";
import { createDraft } from "../src/server/drafts.ts";

let parent: string;
beforeAll(async () => {
  parent = await mkdtemp(path.join(tmpdir(), "karouser-"));
});
afterAll(() => rm(parent, { recursive: true, force: true }));

const send = async (workspace: string, url: string, bytes: Uint8Array<ArrayBuffer>) => {
  const response = await createWorkspaceApp(workspace).request(url, { method: "POST", body: bytes });
  return { status: response.status, body: (await response.json()) as any };
};

async function made() {
  const workspace = await mkdtemp(path.join(parent, "from-"));
  const company = await createCompany(workspace, "Kopi Kita");
  const root = companyDir(workspace, company.id);
  const draft = await createDraft(root, { title: "Halo", idea: "", size: "1080x1350", language: "id" });
  await writeFile(path.join(root, "assets/files/x.png"), new Uint8Array([137, 80, 0, 255]));
  await writeFile(path.join(workspace, "ai.json"), '{"key":"SECRET-KEY"}');
  const app = createWorkspaceApp(workspace);
  const made = (await (await app.request(`/api/companies/${company.id}/backups`, { method: "POST" })).json()) as { name: string };
  expect(made.name).toMatch(/^karouser-kopi-kita-.*\.sqlite$/);
  expect(await readdir(path.join(workspace, "backups"))).toEqual([made.name]);
  const response = await app.request(`/api/backups/${made.name}`);
  return { workspace, company, root, draft, name: made.name, bytes: new Uint8Array(await response.arrayBuffer()) };
}

it("restores a company into an empty workspace, byte for byte and without API keys", async () => {
  const { company, draft, bytes } = await made();
  expect(Buffer.from(bytes).includes("SECRET-KEY")).toBe(false);
  const target = await mkdtemp(path.join(parent, "to-"));
  const seen = await send(target, "/api/backup/inspect", bytes);
  expect(seen.body).toMatchObject({ posts: 1, exists: false, company: { id: company.id } });
  expect((await send(target, "/api/backup/import", bytes)).status).toBe(201);
  const root = companyDir(target, company.id);
  expect([...(await readFile(path.join(root, "assets/files/x.png")))]).toEqual([137, 80, 0, 255]);
  expect(await readdir(path.join(root, "drafts"))).toEqual([draft.id]);
  expect((await listCompanies(target)).problems).toEqual([]);
});

it("never overwrites: asks, adds a copy, or keeps the replaced folder", async () => {
  const { workspace, company, root, bytes } = await made();
  await writeFile(path.join(root, "company.md"), "newer");
  expect((await send(workspace, "/api/backup/import", bytes)).status).toBe(409);

  const copy = await send(workspace, "/api/backup/import?mode=copy", bytes);
  expect(copy.body.company).toMatchObject({ id: "kopi-kita-imported", name: "Kopi Kita (imported)" });
  expect(await readFile(path.join(root, "company.md"), "utf8")).toBe("newer");

  const replaced = await send(workspace, "/api/backup/import?mode=replace", bytes);
  expect(await readFile(path.join(root, "company.md"), "utf8")).toBe("");
  expect(await readFile(path.join(replaced.body.replaced, "company.md"), "utf8")).toBe("newer");
  expect((await listCompanies(workspace)).companies.map((c) => c.id)).toEqual([company.id, "kopi-kita-imported"]);
});

it("refuses other files and unsafe paths, changing nothing", async () => {
  const { bytes } = await made();
  const target = await mkdtemp(path.join(parent, "bad-"));
  expect((await send(target, "/api/backup/import", new TextEncoder().encode("hello"))).status).toBe(422);

  for (const name of ["../escape.txt", "/etc/x", "a\\..\\b"]) {
    const file = path.join(parent, "crafted.sqlite");
    await writeFile(file, bytes);
    const db = new DatabaseSync(file);
    db.prepare("INSERT INTO file VALUES (?, ?)").run(name, new Uint8Array([1]));
    db.close();
    const result = await send(target, "/api/backup/import", new Uint8Array(await readFile(file)));
    expect(result.body.error).toContain("unsafe name");
  }
  expect((await listCompanies(target)).companies).toEqual([]);
  expect(await readdir(target)).toEqual(["companies"]);
});

it("restores from the workspace's own backups and reads nothing outside them", async () => {
  const { workspace, name } = await made();
  const app = createWorkspaceApp(workspace);
  const copy = await app.request(`/api/backups/${name}/import?mode=copy`, { method: "POST" });
  expect(copy.status).toBe(201);
  expect((await app.request("/api/backups/..%2Fai.json")).status).toBe(404);
});
