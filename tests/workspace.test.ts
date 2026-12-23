import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createDraft, draftDir, listDrafts, slugify } from "../src/server/drafts.ts";
import { inside, writeJson } from "../src/server/files.ts";
import { initWorkspace, readBrand, readConfig } from "../src/server/workspace.ts";
import { brandSchema, draftSchema } from "../src/shared/schemas.ts";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "karouser-"));
  await initWorkspace(root);
});
afterEach(() => rm(root, { recursive: true, force: true }));

describe("workspace", () => {
  it("starts with valid defaults", async () => {
    expect((await readConfig(root)).language).toBe("Indonesian");
    expect((await readBrand(root)).fonts.body).toBe("inter");
  });

  it("never overwrites a file you edited", async () => {
    const file = path.join(root, "config.json");
    await writeFile(file, "{ broken");
    await initWorkspace(root);
    expect(await readFile(file, "utf8")).toBe("{ broken");
    await expect(readConfig(root)).rejects.toThrow(/config\.json is not valid/);
  });

  it("leaves no temp files after an atomic write", async () => {
    await writeJson(path.join(root, "plans", "a.json"), { ok: true });
    expect(await readdir(path.join(root, "plans"))).toEqual(["a.json"]);
  });
});

describe("path safety", () => {
  it.each(["..", "../x", "/etc/passwd", "a/../../x"])("refuses %s", (part) => {
    expect(() => inside(root, part)).toThrow();
  });

  it.each(["..", "2026-12-23-../..", "%2e%2e", "2026-12-23-A"])("refuses draft id %s", (id) => {
    expect(() => draftDir(root, id)).toThrow();
  });

  it("builds safe folder names from any title", async () => {
    expect(slugify("../../Étude: hook!")).toBe("etude-hook");
    expect(slugify("🎉")).toBe("untitled");
    const draft = await createDraft(root, { title: "../..", idea: "", size: "1080x1350", language: "Indonesian" });
    expect(draft.id).toMatch(/^\d{4}-\d{2}-\d{2}-untitled-[0-9a-f]{4}$/);
  });
});

describe("drafts and schemas", () => {
  it("reports an invalid draft and keeps the good ones", async () => {
    await createDraft(root, { title: "Good", idea: "", size: "1080x1350", language: "Indonesian" });
    const bad = path.join(root, "drafts", "2026-01-01-bad-0000");
    await mkdir(bad);
    await writeFile(path.join(bad, "draft.json"), "{}");
    const { drafts, problems } = await listDrafts(root);
    expect(drafts.map((d) => d.title)).toEqual(["Good"]);
    expect(problems).toHaveLength(1);
    expect(await readFile(path.join(bad, "draft.json"), "utf8")).toBe("{}");
  });

  it("rejects an unknown size and CSS in brand colors", () => {
    expect(draftSchema.shape.size.safeParse("1080x1920").success).toBe(false);
    expect(brandSchema.safeParse({ colors: { text: "red;}body{display:none" } }).success).toBe(false);
  });
});
