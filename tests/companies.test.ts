import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { companyDir, migrateWorkspace, needsMigration, suggestName } from "../src/server/companies.ts";
import { createDraft } from "../src/server/drafts.ts";
import { listPosts } from "../src/server/publishing.ts";
import { initWorkspace, readBrand } from "../src/server/workspace.ts";

let parent: string;
let workspace: string;
beforeAll(async () => {
  parent = await mkdtemp(path.join(tmpdir(), "karouser-"));
  workspace = path.join(parent, "workspace");
});
afterAll(() => rm(parent, { recursive: true, force: true }));

it("moves a version 1 workspace into one company, with a backup", async () => {
  const id = "2026-12-01-old-0000";
  const draft = path.join(workspace, "drafts", id);
  await mkdir(draft, { recursive: true });
  await mkdir(path.join(workspace, "brand"), { recursive: true });
  await writeFile(path.join(workspace, "company.md"), "# Kopi Kita\n");
  await writeFile(
    path.join(workspace, "brand/brand.json"),
    JSON.stringify({ handle: "@kopi", colors: { background: "#000000" }, fonts: { heading: "inter", body: "inter" } }),
  );
  const at = "2026-12-01T00:00:00.000Z";
  await writeFile(
    path.join(draft, "draft.json"),
    JSON.stringify({ schemaVersion: 1, id, title: "Old", status: "done", size: "1080x1350", language: "en", idea: "", decisions: {}, mode: "template", slides: [], caption: "", hashtags: [], postedAt: at, createdAt: at, updatedAt: at }),
  );
  await writeFile(path.join(draft, "insights.json"), JSON.stringify({ measuredAt: "2026-12-08", reach: 50 }));

  expect(await needsMigration(workspace)).toBe(true);
  expect(await suggestName(workspace)).toBe("Kopi Kita");
  await writeFile(path.join(workspace, "company.md"), "# Company\n\nWhat you do, your audience, offers and tone.\n");
  expect(await suggestName(workspace)).toBe("My company");
  const { company, backup } = await migrateWorkspace(workspace, "Kopi Kita");
  expect(await readdir(path.join(backup, "drafts"))).toEqual([id]);
  expect(await needsMigration(workspace)).toBe(false);

  const root = companyDir(workspace, company.id);
  const { posts, problems } = await listPosts(root);
  expect(problems).toEqual([]);
  expect(posts[0]).toMatchObject({ schemaVersion: 2, format: "carousel", platform: "instagram" });
  expect(posts[0]!.publications[0]!.snapshots).toEqual([{ asOf: "2026-12-08", values: { reach: 50 } }]);
  expect((await readBrand(root)).palette[0]!.hex).toBe("#000000");
});

it("deletes a post to the trash, restores it, and duplicates without its history", async () => {
  const root = path.join(parent, "one");
  await initWorkspace(root);
  const app = createApp(root);
  const call = async (method: string, url: string) => {
    const response = await app.request(url, { method });
    return { status: response.status, body: (await response.json()) as any };
  };
  const { id } = await createDraft(root, { title: "Bye", idea: "", size: "1080x1350", language: "en" });

  const copy = (await call("POST", `/api/drafts/${id}/duplicate`)).body;
  expect(copy).toMatchObject({ title: "Bye (copy)", sourceId: id });

  expect((await call("DELETE", `/api/drafts/${id}`)).status).toBe(200);
  expect((await call("GET", `/api/drafts/${id}`)).status).toBe(404);
  expect(await readFile(path.join(root, "trash", id, "draft.json"), "utf8")).toContain("Bye");
  expect((await call("DELETE", "/api/drafts/..%2F..")).status).not.toBe(200);

  await call("POST", `/api/drafts/${id}/restore`);
  expect((await call("GET", `/api/drafts/${id}`)).status).toBe(200);
});
