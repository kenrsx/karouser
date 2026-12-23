import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { readDraft, saveDraft } from "../src/server/drafts.ts";
import { renderDraft } from "../src/server/render.ts";
import { createSampleDraft } from "../src/server/sample.ts";
import { initWorkspace } from "../src/server/workspace.ts";
import { SIZES, dimensions } from "../src/shared/schemas.ts";

let root: string;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "karouser-"));
  await initWorkspace(root);
});
afterAll(() => rm(root, { recursive: true, force: true }));

const fetchFrom = () => {
  const app = createApp(root);
  return (request: Request) => app.fetch(request);
};

/** Width and height from the PNG header. */
const pngSize = (png: Buffer) => ({ width: png.readUInt32BE(16), height: png.readUInt32BE(20) });

describe.each(SIZES)("render %s", (size) => {
  it("writes exact-size PNGs and the caption into the draft folder", async () => {
    const draft = await createSampleDraft(root, size);
    const { files } = await renderDraft(root, draft.id, fetchFrom());

    expect(files).toEqual([`drafts/${draft.id}/slides/01.png`, `drafts/${draft.id}/slides/02.png`]);
    for (const file of files) {
      expect(pngSize(await readFile(path.join(root, file)))).toEqual(dimensions(size));
    }
    const caption = await readFile(path.join(root, "drafts", draft.id, "caption.md"), "utf8");
    expect(caption).toContain("#kontenmarketing #carousel");
    expect((await readDraft(root, draft.id)).renderedAt).toBeDefined();
  });

  it("loads bundled fonts and keeps cover text inside the grid safe area", async () => {
    const draft = await createSampleDraft(root, size);
    const app = createApp(root);
    const { width, height } = dimensions(size);
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.route("**/*", async (route) => {
        const response = await app.fetch(new Request(route.request().url()));
        await route.fulfill({
          status: response.status,
          headers: Object.fromEntries(response.headers),
          body: Buffer.from(await response.arrayBuffer()),
        });
      });
      await page.goto(`http://karouser.invalid/render/${draft.id}/1`);
      const { fonts, boxes } = await page.evaluate(async () => {
        await document.fonts.ready;
        return {
          fonts: [...document.fonts].filter((f) => f.status === "loaded").map((f) => f.family.replaceAll('"', "")),
          boxes: [...document.querySelectorAll("h1, .content p")].map((e) => e.getBoundingClientRect().toJSON()),
        };
      });
      expect(fonts).toContain("Fraunces Variable");
      expect(fonts).toContain("Inter Variable");
      const trim = Math.max(0, width - (height * 3) / 4) / 2;
      for (const box of boxes) {
        expect(box.left).toBeGreaterThanOrEqual(trim + 80);
        expect(box.right).toBeLessThanOrEqual(width - trim - 80);
      }
    } finally {
      await browser.close();
    }
  });
});

describe("render failures", () => {
  it("removes PNGs left from a longer earlier render", async () => {
    const draft = await createSampleDraft(root, "1080x1080");
    await renderDraft(root, draft.id, fetchFrom());
    const saved = await readDraft(root, draft.id);
    await saveDraft(root, { ...saved, slides: saved.slides.slice(0, 1) });
    await renderDraft(root, draft.id, fetchFrom());
    expect(await readdir(path.join(root, "drafts", draft.id, "slides"))).toEqual(["01.png"]);
  });

  it("rejects text over the limit and writes nothing", async () => {
    const draft = await createSampleDraft(root, "1080x1350");
    await saveDraft(root, {
      ...draft,
      slides: [{ id: "s1", template: "cover", fields: { headline: "x".repeat(71) } }],
    });
    await expect(renderDraft(root, draft.id, fetchFrom())).rejects.toThrow(/limit 70/);
    await expect(readdir(path.join(root, "drafts", draft.id, "slides"))).rejects.toThrow();
  });
});
