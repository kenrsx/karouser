import { z } from "zod";
import type { TemplateId } from "./schemas.ts";

export type FieldSpec = { maxChars: number; required: boolean };

/**
 * Fields and character limits per template. The validator uses these now; the
 * prompts will use the same numbers, so change them here only.
 */
export const TEMPLATE_FIELDS = {
  cover: {
    headline: { maxChars: 70, required: true },
    subhead: { maxChars: 120, required: false },
  },
  text: {
    title: { maxChars: 60, required: false },
    body: { maxChars: 420, required: true },
  },
} satisfies Partial<Record<TemplateId, Record<string, FieldSpec>>>;

export type ReadyTemplateId = keyof typeof TEMPLATE_FIELDS;

export function isReadyTemplate(id: string): id is ReadyTemplateId {
  return Object.hasOwn(TEMPLATE_FIELDS, id);
}

export function fieldsSchema(id: ReadyTemplateId) {
  const specs: Record<string, FieldSpec> = TEMPLATE_FIELDS[id];
  const shape = Object.fromEntries(
    Object.entries(specs).map(([name, spec]) => {
      const text = z.string().max(spec.maxChars, `Too long (limit ${spec.maxChars} characters)`);
      return [name, spec.required ? text.min(1, "Required") : text.optional()];
    }),
  );
  return z.strictObject(shape);
}
