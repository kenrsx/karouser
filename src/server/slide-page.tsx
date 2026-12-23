import { readFile } from "node:fs/promises";
import { renderToStaticMarkup } from "react-dom/server";
import { type Brand, type Draft, type Slide, describeIssues, dimensions } from "../shared/schemas.ts";
import { fieldsSchema, isReadyTemplate } from "../shared/templates.ts";
import { SLIDE_COMPONENTS } from "../templates/slides.tsx";
import { FONT_FAMILIES, fontFaces } from "./fonts.ts";

export const SLIDE_CSP = "default-src 'none'; style-src 'unsafe-inline'; font-src 'self'; img-src 'self'";

export class SlideError extends Error {}

function prepare(slide: Slide, number: number) {
  const fail = (reason: string) => new SlideError(`Slide ${number}: ${reason}`);
  if (!("template" in slide)) throw fail("custom HTML slides are not supported yet");
  if (slide.assetId || slide.image) throw fail("images are not supported yet");
  if (!isReadyTemplate(slide.template)) throw fail(`the "${slide.template}" template is not built yet`);
  const fields = fieldsSchema(slide.template).safeParse(slide.fields);
  if (!fields.success) throw fail(describeIssues(fields.error));
  return {
    Component: SLIDE_COMPONENTS[slide.template],
    fields: fields.data as Record<string, string | undefined>,
  };
}

/** Throws before any file is written if one slide cannot be drawn. */
export function checkSlides(draft: Draft): void {
  if (draft.slides.length === 0) throw new SlideError("This draft has no slides yet");
  draft.slides.forEach((slide, i) => prepare(slide, i + 1));
}

/** Horizontal padding: Instagram's 3:4 grid tile trims the sides; text stays 80px inside the trim. */
export function sidePadding(width: number, height: number): number {
  const trim = Math.ceil(Math.max(0, width - (height * 3) / 4) / 2);
  return Math.max(96, trim + 80);
}

/** The one renderer: the preview iframe and the PNG export both load this document. */
export async function slidePage(draft: Draft, number: number, brand: Brand): Promise<string> {
  const slide = draft.slides[number - 1];
  if (!slide) throw new SlideError(`There is no slide ${number}`);
  const { Component, fields } = prepare(slide, number);
  const { width, height } = dimensions(draft.size);
  const css = await readFile(new URL("../templates/slides.css", import.meta.url), "utf8");
  const family = (id: Brand["fonts"]["heading"]) => `"${FONT_FAMILIES[id]}"`;
  const variables = `:root{--width:${width}px;--height:${height}px;--pad-x:${sidePadding(width, height)}px;
--color-background:${brand.colors.background};--color-text:${brand.colors.text};
--color-accent:${brand.colors.accent};--color-accent-text:${brand.colors.accentText};
--font-heading:${family(brand.fonts.heading)};--font-body:${family(brand.fonts.body)};}`;
  const body = renderToStaticMarkup(
    <Component fields={fields} handle={brand.handle} page={number} total={draft.slides.length} />,
  );
  return `<!doctype html><html><head><meta charset="utf-8"><style>
${fontFaces([brand.fonts.heading, brand.fonts.body])}
${variables}
${css}</style></head><body>${body}</body></html>`;
}
