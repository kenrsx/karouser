import type { CarouselData } from "./stages.ts";

type Slide = CarouselData["slides"][number];
type TemplateSlide = Extract<Slide, { template: string }>;
type HtmlSlide = Extract<Slide, { html: string }>;

const escape = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");

const STARTER_CSS = `.slide{display:flex;flex-direction:column;justify-content:center;gap:40px;height:100%;padding:var(--pad-x)}
h1{font-family:var(--font-heading);font-size:88px;line-height:1.1}
p{font-size:42px;line-height:1.45}
img{width:100%;min-height:0;flex:1;object-fit:cover}`;

/** A starting point with the same words and picture, free to be redesigned. */
export function toFreeform(slide: TemplateSlide): HtmlSlide {
  const texts = Object.entries(slide.fields).flatMap(([name, value]) =>
    Array.isArray(value) ? value.map((v, i) => [`${name}-${i + 1}`, String(v)]) : [[name, String(value)]],
  );
  const parts = texts.map(([name, value], i) => {
    const tag = i === 0 ? "h1" : "p";
    return `<${tag} data-edit="${escape(name!)}">${escape(value!)}</${tag}>`;
  });
  if (slide.assetId) parts.push(`<img src="asset:${slide.assetId}" alt="" data-edit="image">`);
  return { id: slide.id, html: `<main class="slide">${parts.join("")}</main>`, css: STARTER_CSS };
}
