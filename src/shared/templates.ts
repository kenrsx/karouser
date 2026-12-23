import { z } from "zod";
import type { TemplateId } from "./schemas.ts";

export type FieldSpec = {
  maxChars: number;
  required: boolean;
  /** A repeated field, such as list items. */
  list?: { min: number; max: number };
};

/**
 * Fields and character limits per template. The validator and the prompts both
 * use these numbers, so change them here only.
 */
export const TEMPLATE_FIELDS: Record<TemplateId, Record<string, FieldSpec>> = {
  cover: {
    headline: { maxChars: 70, required: true },
    subhead: { maxChars: 120, required: false },
  },
  text: {
    title: { maxChars: 60, required: false },
    body: { maxChars: 420, required: true },
  },
  list: {
    title: { maxChars: 60, required: true },
    item: { maxChars: 90, required: true, list: { min: 2, max: 6 } },
  },
  "big-number": {
    number: { maxChars: 12, required: true },
    label: { maxChars: 90, required: true },
    detail: { maxChars: 200, required: false },
  },
  quote: {
    quote: { maxChars: 220, required: true },
    author: { maxChars: 60, required: false },
  },
  cta: {
    headline: { maxChars: 70, required: true },
    button: { maxChars: 30, required: true },
  },
};

export function isTemplate(id: string): id is TemplateId {
  return Object.hasOwn(TEMPLATE_FIELDS, id);
}

export function fieldsSchema(id: TemplateId) {
  const shape = Object.fromEntries(
    Object.entries(TEMPLATE_FIELDS[id]).map(([name, spec]) => {
      const text = z.string().max(spec.maxChars, `Too long (limit ${spec.maxChars} characters)`);
      const required = text.min(1, "Required");
      if (spec.list) {
        const { min, max } = spec.list;
        return [name, z.array(required).min(min, `Needs at least ${min}`).max(max, `At most ${max}`)];
      }
      return [name, spec.required ? required : text.optional()];
    }),
  );
  return z.strictObject(shape);
}

export type SlideElement = { id: string; name: string; label: string; content: string };

/**
 * Every part of a slide that can be pointed at, decoration included. `name` is
 * the key used in `styles`; `id` is unique across the carousel.
 */
export function slideElements(
  slide: { id: string; template: string; fields: Record<string, unknown>; assetId?: string },
  extra: { handle?: string; logo?: boolean } = {},
): SlideElement[] {
  const elements: Omit<SlideElement, "id">[] = [{ name: "background", label: "background", content: "" }];
  if (slide.assetId) elements.push({ name: "image", label: "image", content: `asset ${slide.assetId}` });
  if (slide.template === "cover" || slide.template === "quote") {
    elements.push({ name: "mark", label: slide.template === "cover" ? "accent line" : "quote mark", content: "" });
  }
  const fields = isTemplate(slide.template) ? TEMPLATE_FIELDS[slide.template] : {};
  for (const [name, spec] of Object.entries(fields)) {
    const value = slide.fields[name];
    if (spec.list) {
      (Array.isArray(value) ? value : []).forEach((item, i) =>
        elements.push({ name: `${name}-${i + 1}`, label: `${name} ${i + 1}`, content: String(item) }),
      );
    } else if (value) {
      elements.push({ name, label: name, content: String(value) });
    }
  }
  if (extra.logo) elements.push({ name: "logo", label: "logo", content: "" });
  if (extra.handle) elements.push({ name: "handle", label: "handle", content: extra.handle });
  elements.push({ name: "page", label: "page number", content: "" });
  return elements.map((element) => ({ ...element, id: `${slide.id}.${element.name}` }));
}
