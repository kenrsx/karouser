import { readFile } from "node:fs/promises";
import { z } from "zod";
import { type Size, draftShape } from "../shared/schemas.ts";
import { createDraft } from "./drafts.ts";

const sampleSchema = z.object({
  title: draftShape.title,
  idea: draftShape.idea,
  language: draftShape.language,
  slides: draftShape.slides,
  caption: draftShape.caption,
  hashtags: draftShape.hashtags,
});

export async function createSampleDraft(root: string, size: Size) {
  const text = await readFile(new URL("../../examples/sample-draft.json", import.meta.url), "utf8");
  const sample: z.infer<typeof sampleSchema> = sampleSchema.parse(JSON.parse(text));
  return createDraft(root, { ...sample, size, status: "draft", format: "carousel", platform: "instagram", mode: "template" });
}
