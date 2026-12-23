import { copyFile, mkdir, readdir, rm } from "node:fs/promises";
import { chromium, type Page } from "playwright";
import { partProblems } from "../shared/counting.ts";
import { type Draft, dimensions } from "../shared/schemas.ts";
import { isThread } from "../shared/stages.ts";
import { overflows } from "../shared/overflow.ts";
import { readAssets } from "./assets.ts";
import { draftDir, readDraft, saveDraft } from "./drafts.ts";
import { captionFile, decisionsFile, threadMarkdown, threadText } from "./exports.ts";
import { inside, writeAtomic } from "./files.ts";
import { withLock } from "./lock.ts";
import { readCards } from "./settings.ts";
import { checkSlides, SlideError } from "./slide-page.tsx";
import { readConfig } from "./workspace.ts";

// Never resolved: every request from the render browser is answered in-process or aborted.
const RENDER_ORIGIN = "http://karouser.invalid";

export type Fetch = (request: Request) => Response | Promise<Response>;

/** Opens each slide in turn in a browser that can reach nothing but the app itself. */
async function visitSlides<T>(
  draft: Draft,
  fetch: Fetch,
  base: string,
  scale: number,
  visit: (page: Page, number: number) => Promise<T>,
): Promise<T[]> {
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: dimensions(draft.size),
      deviceScaleFactor: scale,
      javaScriptEnabled: false,
      serviceWorkers: "block",
    });
    await context.route("**/*", async (route) => {
      const url = new URL(route.request().url());
      if (url.origin !== RENDER_ORIGIN) return route.abort();
      // Pages link to /c/<company>/...; the company app answers without that prefix.
      if (base && url.pathname.startsWith(`${base}/`)) url.pathname = url.pathname.slice(base.length);
      const response = await fetch(new Request(url));
      await route.fulfill({
        status: response.status,
        headers: Object.fromEntries(response.headers),
        body: Buffer.from(await response.arrayBuffer()),
      });
    });
    const page = await context.newPage();
    const results: T[] = [];
    for (let number = 1; number <= draft.slides.length; number++) {
      const response = await page.goto(`${RENDER_ORIGIN}/render/${draft.id}/${number}`);
      if (!response?.ok()) throw new Error(`Slide ${number} could not be loaded: ${await response?.text()}`);
      results.push(await visit(page, number));
    }
    return results;
  } finally {
    await browser.close();
  }
}

/** What is wrong with the open slide, in words the AI can act on. */
async function problemsOn(page: Page): Promise<string[]> {
  const found = await page.evaluate(async () => {
    await document.fonts.ready;
    const pictures = await Promise.all([...document.images].map((i) => i.decode().then(() => 0, () => 1)));
    const fonts = [...document.fonts].filter((font) => font.status === "error").map((font) => font.family);
    const small = [...document.querySelectorAll("[data-edit]")].filter((e) => {
      const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim());
      return own && !e.closest("svg") && parseFloat(getComputedStyle(e).fontSize) < 24;
    });
    return { fonts, pictures: pictures.reduce<number>((a, b) => a + b, 0), small: small.map((e) => e.getAttribute("data-edit")) };
  });
  const problems: string[] = [];
  if (found.fonts.length) problems.push(`fonts failed to load: ${found.fonts.join(", ")}`);
  if (found.pictures) problems.push("an image could not be loaded");
  if (found.small.length) problems.push(`text too small to read on a phone: ${found.small.join(", ")}`);
  // Never cut text silently: a slide whose content does not fit stops the export.
  if (await page.locator("body").evaluate(overflows)) {
    problems.push("the content does not fit. Shorten the text or remove the image.");
  }
  return problems;
}

async function screenshots(draft: Draft, fetch: Fetch, base: string): Promise<Buffer[]> {
  return visitSlides(draft, fetch, base, 1, async (page, number) => {
    // Small text is advice, not a reason to refuse the export.
    const stop = (await problemsOn(page)).find((p) => !p.startsWith("text too small"));
    if (stop) throw new SlideError(`Slide ${number}: ${stop}`);
    return page.screenshot({ type: "png" });
  });
}

/** Looks at every slide without saving anything, optionally with half-size pictures of them. */
export async function inspectSlides(root: string, id: string, fetch: Fetch, base: string, pictures: boolean) {
  const draft = await readDraft(root, id);
  checkSlides(draft);
  const seen = await visitSlides(draft, fetch, base, pictures ? 0.5 : 1, async (page, number) => ({
    problems: (await problemsOn(page)).map((note) => ({ slide: number, note })),
    shot: pictures ? (await page.screenshot({ type: "jpeg", quality: 70 })).toString("base64") : undefined,
  }));
  return { problems: seen.flatMap((s) => s.problems), shots: seen.flatMap((s) => s.shot ?? []) };
}

/** A text post: post.md, post.txt and a copy of the attached pictures. */
async function writeThread(root: string, draft: Draft): Promise<string[]> {
  if (!draft.parts.length) throw new SlideError("This post has no text yet");
  const platform = draft.platform === "threads" ? "threads" : "x";
  const { limits } = await readConfig(root);
  draft.parts.forEach((part, i) => {
    const problems = partProblems(platform, part.text, limits);
    if (problems.length) throw new SlideError(`Part ${i + 1}: ${problems.join(", ")}`);
  });
  const dir = draftDir(root, draft.id);
  await writeAtomic(inside(dir, "post.md"), threadMarkdown(draft));
  await writeAtomic(inside(dir, "post.txt"), threadText(draft));

  const media = inside(dir, "media");
  await rm(media, { recursive: true, force: true });
  await mkdir(media, { recursive: true });
  const assets = await readAssets(root);
  const files = ["post.md", "post.txt"];
  for (const [i, part] of draft.parts.entries()) {
    for (const { assetId } of part.media) {
      const image = draft.images.find((x) => x.id === assetId);
      const asset = assets.find((x) => x.id === assetId);
      const source = image ? inside(dir, "images", image.file) : asset && inside(root, "assets/files", asset.file);
      if (!source) continue;
      const name = `${String(i + 1).padStart(2, "0")}-${(image ?? asset)!.file}`;
      await copyFile(source, inside(media, name));
      files.push(`media/${name}`);
    }
  }
  return files;
}

async function writeSlides(root: string, draft: Draft, fetch: Fetch, base: string): Promise<string[]> {
  checkSlides(draft);
  const images = await screenshots(draft, fetch, base);
  const names = images.map((_, i) => `${String(i + 1).padStart(2, "0")}.png`);
  const slidesDir = inside(draftDir(root, draft.id), "slides");
  for (const [i, image] of images.entries()) await writeAtomic(inside(slidesDir, names[i]!), image);
  // Remove leftovers from a longer earlier render.
  for (const name of await readdir(slidesDir)) {
    if (/^\d+\.png$/.test(name) && !names.includes(name)) await rm(inside(slidesDir, name));
  }
  await writeAtomic(inside(draftDir(root, draft.id), "caption.md"), captionFile(draft));
  return names.map((name) => `slides/${name}`);
}

/** Writes the exported files of a post. Edits wait until it is done. */
export function renderDraft(root: string, id: string, fetch: Fetch, base = ""): Promise<{ files: string[] }> {
  const key = draftDir(root, id);
  return withLock(key, async () => {
    const draft = await readDraft(root, id);
    const files = isThread(draft) ? await writeThread(root, draft) : await writeSlides(root, draft, fetch, base);
    await writeAtomic(inside(key, "decisions.md"), decisionsFile(draft, await readCards(root)));
    await saveDraft(root, { ...draft, renderedAt: new Date().toISOString() });
    return { files: files.map((file) => `drafts/${id}/${file}`) };
  });
}
