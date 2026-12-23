import { readdir, rm } from "node:fs/promises";
import { chromium } from "playwright";
import { type Draft, dimensions } from "../shared/schemas.ts";
import { draftDir, readDraft, saveDraft } from "./drafts.ts";
import { inside, writeAtomic } from "./files.ts";
import { checkSlides } from "./slide-page.tsx";

// Never resolved: every request from the render browser is answered in-process or aborted.
const RENDER_ORIGIN = "http://karouser.invalid";

export type Fetch = (request: Request) => Response | Promise<Response>;

function captionFile(draft: Draft): string {
  const tags = draft.hashtags.map((tag) => `#${tag.replace(/^#/, "")}`).join(" ");
  return `${[draft.caption, tags].filter(Boolean).join("\n\n")}\n`;
}

async function screenshots(draft: Draft, fetch: Fetch): Promise<Buffer[]> {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: dimensions(draft.size),
      deviceScaleFactor: 1,
      javaScriptEnabled: false,
      serviceWorkers: "block",
    });
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== RENDER_ORIGIN) return route.abort();
      const response = await fetch(new Request(url));
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      });
    });
    const page = await context.newPage();
    const images: Buffer[] = [];
    for (let number = 1; number <= draft.slides.length; number++) {
      const response = await page.goto(`${RENDER_ORIGIN}/render/${draft.id}/${number}`);
      if (!response?.ok()) throw new Error(`Slide ${number} could not be loaded: ${await response?.text()}`);
      const failedFonts = await page.evaluate(async () => {
        await document.fonts.ready;
        await Promise.all([...document.images].map((image) => image.decode()));
        return [...document.fonts].filter((font) => font.status === "error").map((font) => font.family);
      });
      if (failedFonts.length > 0) throw new Error(`Fonts failed to load: ${failedFonts.join(", ")}`);
      images.push(await page.screenshot({ type: "png" }));
    }
    return images;
  } finally {
    await browser.close();
  }
}

const running = new Map<string, Promise<unknown>>();

/** Writes slides/NN.png and caption.md. Renders of one draft run one after another. */
export function renderDraft(root: string, id: string, fetch: Fetch): Promise<{ files: string[] }> {
  const key = draftDir(root, id);
  const job = (running.get(key) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const draft = await readDraft(root, id);
      checkSlides(draft);
      const images = await screenshots(draft, fetch);

      const names = images.map((_, i) => `${String(i + 1).padStart(2, "0")}.png`);
      const slidesDir = inside(key, "slides");
      for (const [i, image] of images.entries()) await writeAtomic(inside(slidesDir, names[i]!), image);
      // Remove leftovers from a longer earlier render.
      for (const name of await readdir(slidesDir)) {
        if (/^\d+\.png$/.test(name) && !names.includes(name)) await rm(inside(slidesDir, name));
      }
      await writeAtomic(inside(key, "caption.md"), captionFile(draft));

      // Re-read so an edit made while rendering is kept and not marked as rendered.
      const latest = await readDraft(root, id);
      if (latest.updatedAt === draft.updatedAt) {
        await saveDraft(root, { ...latest, renderedAt: new Date().toISOString() });
      }
      return { files: names.map((name) => `drafts/${id}/slides/${name}`) };
    });
  running.set(key, job);
  return job;
}
