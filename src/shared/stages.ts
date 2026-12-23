import { z } from "zod";
import {
  briefSchema,
  type Draft,
  elementStyleSchema,
  expansionSchema,
  researchSchema,
  slideColorsSchema,
  textPartSchema,
} from "./schemas.ts";

export const STAGES = ["expansion", "research", "brief", "build"] as const;
export const stageSchema = z.enum(STAGES);
export type StageId = z.infer<typeof stageSchema>;

export const STAGE_LABELS: Record<StageId, string> = {
  expansion: "Expansion",
  research: "Research",
  brief: "Brief",
  build: "Build",
};

const required = z.string().trim().min(1, "Required");
const list = z.array(required).min(1, "Add at least one");

export const carouselSchema = z.object({
  slides: z
    .array(
      z.union([
        z.strictObject({
          id: z.string().min(1),
          template: z.string(),
          fields: z.record(z.string(), z.unknown()),
          assetId: z.string().optional(),
          colors: slideColorsSchema.optional(),
          styles: z.record(z.string(), elementStyleSchema).optional(),
        }),
        z.strictObject({ id: z.string().min(1), html: z.string().max(100_000), css: z.string().max(100_000) }),
      ]),
    )
    .min(1, "Add at least one slide"),
  caption: z.string(),
  // Blanks come from spaces typed in the form.
  hashtags: z.array(z.string().trim()).transform((tags) => tags.filter(Boolean)),
});

export const threadSchema = z.object({
  parts: z.array(textPartSchema).min(1, "Add at least one part"),
});

/** What a stage must contain before it can be accepted: stricter than what may sit on disk. */
export const STAGE_DATA = {
  expansion: expansionSchema.extend({
    angle: required,
    audience: required,
    problem: required,
    promise: required,
    keyPoints: list,
    hooks: list,
    researchQuestions: list,
  }),
  research: researchSchema.refine(
    (r) => new Set(r.findings.map((f) => f.id)).size === r.findings.length,
    "Finding ids must be unique",
  ),
  brief: briefSchema.extend({
    objective: required,
    audience: required,
    keyMessage: required,
    outline: briefSchema.shape.outline.min(1, "Add at least one entry"),
    cta: required,
  }),
};

export type CarouselData = z.infer<typeof carouselSchema>;
export type ThreadData = z.infer<typeof threadSchema>;
export type StageData = {
  expansion: NonNullable<Draft["expansion"]>["data"];
  research: NonNullable<Draft["research"]>["data"];
  brief: NonNullable<Draft["brief"]>["data"];
  build: CarouselData | ThreadData;
};

export const isThread = (draft: Pick<Draft, "format">) => draft.format === "text";

export function stageData<S extends StageId>(draft: Draft, stage: S): StageData[S] | undefined {
  if (stage === "build") {
    if (isThread(draft)) return draft.parts.length ? ({ parts: draft.parts } as StageData[S]) : undefined;
    if (draft.slides.length === 0) return undefined;
    const { slides, caption, hashtags } = draft;
    return { slides, caption, hashtags } as StageData[S];
  }
  return draft[stage as Exclude<StageId, "build">]?.data as StageData[S] | undefined;
}

export function isStale(draft: Draft, stage: StageId): boolean {
  return stage === "build" ? Boolean(draft.slidesStale) : Boolean(draft[stage]?.stale);
}

/** Asset requests of the brief that are neither uploaded, picked nor skipped. */
export function openRequests(draft: Draft) {
  return (draft.brief?.data.assetRequests ?? []).filter((request) => !draft.requestState[request.id]);
}

/** Why a stage cannot be started yet, or null. No skipping. */
export function blockedBy(draft: Draft, stage: StageId): string | null {
  const previous = STAGES[STAGES.indexOf(stage) - 1];
  if (previous && stageData(draft, previous) === undefined) return `Accept the ${STAGE_LABELS[previous]} step first`;
  if (stage === "build" && openRequests(draft).length > 0) return "Upload, pick or skip every asset request first";
  return null;
}

export const isWebUrl = (url: string) => /^https?:\/\//i.test(url) && URL.canParse(url);
