import { readFile } from "node:fs/promises";
import { z } from "zod";
import { type Size, draftSchema } from "../shared/schemas.ts";
import { createDraft } from "./drafts.ts";

const sampleSchema = draftSchema.pick({
  title: true,
  idea: true,
  language: true,
  slides: true,
  caption: true,
  hashtags: true,
});

export async function createSampleDraft(root: string, size: Size) {
  const text = await readFile(new URL("../../examples/sample-draft.json", import.meta.url), "utf8");
  const sample: z.infer<typeof sampleSchema> = sampleSchema.parse(JSON.parse(text));
  return createDraft(root, { ...sample, size, status: "draft" });
}
