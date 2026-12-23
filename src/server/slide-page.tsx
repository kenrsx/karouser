import { readFile } from "node:fs/promises";
import type { CSSProperties } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type Brand, type Draft, type Slide, describeIssues, dimensions } from "../shared/schemas.ts";
import { fieldsSchema, isTemplate } from "../shared/templates.ts";
import { SlideView } from "../templates/slides.tsx";
import { fontFaces } from "./fonts.ts";
import { cleanCss, resolveAssets, sanitizeHtml } from "./html-slide.ts";

/**
 * Only the app's own fonts and pictures. A preview is drawn inside `srcdoc`, where Firefox
 * does not let 'self' stand for the app, so there the address is named as well.
 */
export const slideCsp = (origin = "") => {
  const own = origin ? `'self' ${origin}` : "'self'";
  return `default-src 'none'; style-src 'unsafe-inline'; font-src ${own}; img-src ${own} data:`;
};

export class SlideError extends Error {}

export const colorMap = (brand: Brand) => new Map(brand.palette.map((c) => [c.name, c.hex]));

export const roleColor = (brand: Brand, role: keyof Brand["roles"]) => colorMap(brand).get(brand.roles[role])!;

export function assetUrl(base: string, draftId: string, id: string): string {
  return id.startsWith("img-")
    ? `${base}/draft-files/${draftId}/${encodeURIComponent(id)}`
    : `${base}/asset-files/${encodeURIComponent(id)}`;
}

function templateFields(slide: Extract<Slide, { template: string }>, number: number) {
  if (!isTemplate(slide.template)) throw new SlideError(`Slide ${number}: unknown template "${slide.template}"`);
  const fields = fieldsSchema(slide.template).safeParse(slide.fields);
  if (!fields.success) throw new SlideError(`Slide ${number}: ${describeIssues(fields.error)}`);
  return fields.data as Record<string, unknown>;
}

/** Throws before any file is written if one slide cannot be drawn. */
export function checkSlides(draft: Draft): void {
  if (draft.slides.length === 0) throw new SlideError("This post has no slides yet");
  draft.slides.forEach((slide, i) => "template" in slide && templateFields(slide, i + 1));
}

/** Horizontal padding: Instagram's 3:4 grid tile trims the sides; text stays 80px inside the trim. */
export function sidePadding(width: number, height: number): number {
  const trim = Math.ceil(Math.max(0, width - (height * 3) / 4) / 2);
  return Math.max(96, trim + 80);
}

/** CSS custom properties shared by templates and custom HTML. */
export function brandVariables(brand: Brand, width: number, height: number): string {
  const colors = colorMap(brand);
  // Every palette color is also available by name, e.g. --palette-deep-sea.
  const palette = [...colors].map(([name, hex]) => `--palette-${name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-")}:${hex};`);
  return `:root{--width:${width}px;--height:${height}px;--pad-x:${sidePadding(width, height)}px;
--color-background:${roleColor(brand, "background")};--color-text:${roleColor(brand, "text")};
--color-accent:${roleColor(brand, "accent")};--color-accent-text:${roleColor(brand, "accentText")};
--font-heading:"${brand.fonts.heading}";--font-body:"${brand.fonts.body}";${palette.join("")}}`;
}

const document = (csp: string, styles: string[], body: string) =>
  `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${csp}">` +
  `<style>\n${styles.join("\n")}</style></head><body>${body}</body></html>`;

/** The one renderer: the preview frame and the PNG export both load this document. */
export async function slidePage(draft: Draft, number: number, brand: Brand, base = "", origin = ""): Promise<string> {
  const slide = draft.slides[number - 1];
  if (!slide) throw new SlideError(`There is no slide ${number}`);
  const { width, height } = dimensions(draft.size);
  const head = [fontFaces(brand, base), brandVariables(brand, width, height)];
  const url = (id: string) => assetUrl(base, draft.id, id);

  if (!("template" in slide)) {
    // Sanitized again on the way out: the file on disk could have been edited.
    const html = resolveAssets(sanitizeHtml(slide.html).html, url);
    const css = resolveAssets(cleanCss(slide.css).css, url);
    const reset = `*{box-sizing:border-box;margin:0;padding:0}html,body{width:${width}px;height:${height}px;overflow:hidden}
body{background:var(--color-background);color:var(--color-text);font-family:var(--font-body)}`;
    return document(slideCsp(origin), [...head, reset, css], html);
  }

  const fields = templateFields(slide, number);
  const colors = colorMap(brand);
  const overrides: Record<string, string> = {};
  for (const [role, name] of Object.entries(slide.colors ?? {})) {
    const hex = colors.get(name);
    if (hex) overrides[`--color-${role}`] = hex;
  }
  const css = await readFile(new URL("../templates/slides.css", import.meta.url), "utf8");
  const body = renderToStaticMarkup(
    <SlideView
      template={slide.template}
      slideId={slide.id}
      fields={fields}
      image={slide.assetId ? url(slide.assetId) : undefined}
      logo={brand.logo ? `${base}/brand-files/${brand.logo}` : undefined}
      handle={brand.handle}
      page={number}
      total={draft.slides.length}
      styles={slide.styles ?? {}}
      colors={colors}
      vars={overrides as CSSProperties}
    />,
  );
  return document(slideCsp(origin), [...head, css], body);
}
