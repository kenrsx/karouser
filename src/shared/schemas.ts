import { z } from "zod";

export const SIZES = ["1080x1350", "1080x1080"] as const;
export const sizeSchema = z.enum(SIZES);
export type Size = z.infer<typeof sizeSchema>;

export function dimensions(size: Size): { width: number; height: number } {
  const [width, height] = size.split("x").map(Number) as [number, number];
  return { width, height };
}

export const TEMPLATE_IDS = ["cover", "text", "list", "big-number", "quote", "cta"] as const;
export const templateIdSchema = z.enum(TEMPLATE_IDS);
export type TemplateId = z.infer<typeof templateIdSchema>;

const date = z.iso.date();
const timestamp = z.iso.datetime({ offset: true });

const stage = <T extends z.ZodType>(data: T) =>
  z.object({ data, acceptedAt: timestamp, stale: z.boolean() });

const expansionSchema = z.object({
  angle: z.string(),
  audience: z.string(),
  problem: z.string(),
  promise: z.string(),
  keyPoints: z.array(z.string()),
  hooks: z.array(z.string()),
  researchQuestions: z.array(z.string()),
});

const researchSchema = z.object({
  findings: z.array(
    z.object({
      id: z.string(),
      claim: z.string(),
      detail: z.string(),
      sourceTitle: z.string(),
      url: z.string(),
      confidence: z.enum(["high", "medium", "low"]),
      checked: z.boolean(),
    }),
  ),
  gaps: z.array(z.string()),
});

const briefSchema = z.object({
  objective: z.string(),
  audience: z.string(),
  keyMessage: z.string(),
  outline: z.array(
    z.object({
      slide: z.number().int().positive(),
      role: z.string(),
      point: z.string(),
      findingIds: z.array(z.string()),
    }),
  ),
  cta: z.string(),
  visualDirection: z.string(),
  captionAngle: z.string(),
});

const templateSlideSchema = z.strictObject({
  id: z.string().min(1),
  template: templateIdSchema,
  fields: z.record(z.string(), z.unknown()),
  assetId: z.string().optional(),
  image: z.string().optional(),
});

const htmlSlideSchema = z.strictObject({
  id: z.string().min(1),
  html: z.string(),
  css: z.string(),
});

export const draftSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  title: z.string().min(1),
  status: z.enum(["idea", "draft", "done"]),
  size: sizeSchema,
  language: z.string().min(1),
  scheduledFor: date.optional(),
  postedAt: timestamp.optional(),
  idea: z.string(),
  expansion: stage(expansionSchema).optional(),
  research: stage(researchSchema).optional(),
  brief: stage(briefSchema).optional(),
  decisions: z.record(z.string(), z.string()),
  mode: z.enum(["template", "html"]),
  slides: z.array(z.union([templateSlideSchema, htmlSlideSchema])),
  planId: z.string().optional(),
  caption: z.string(),
  hashtags: z.array(z.string()),
  renderedAt: timestamp.optional(),
  createdAt: timestamp,
  updatedAt: timestamp,
});
export type Draft = z.infer<typeof draftSchema>;
export type Slide = Draft["slides"][number];

export const configSchema = z.object({
  language: z.string().min(1).default("Indonesian"),
  defaultSize: sizeSchema.default("1080x1350"),
  limits: z
    .object({
      slides: z.number().int().positive().default(20),
      captionChars: z.number().int().positive().default(2200),
      hashtags: z.number().int().nonnegative().default(5),
    })
    .prefault({}),
  insights: z
    .object({
      metric: z.enum(["saves-shares", "engagement", "follows", "reach"]).default("saves-shares"),
      compareDay: z.number().int().positive().default(7),
      earliestDay: z.number().int().positive().default(5),
      latestDay: z.number().int().positive().default(10),
    })
    .prefault({}),
});
export type Config = z.infer<typeof configSchema>;

// Brand values are written into CSS, so only strict formats are accepted.
const hexColor = z.string().regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/, "Use a hex color like #1a1a1a");
export const FONT_IDS = ["inter", "fraunces"] as const;

export const brandSchema = z.object({
  handle: z.string().max(60).default(""),
  logo: z.string().default(""),
  colors: z
    .object({
      background: hexColor.default("#f7f3ec"),
      text: hexColor.default("#1c1b19"),
      accent: hexColor.default("#c2410c"),
      accentText: hexColor.default("#ffffff"),
    })
    .prefault({}),
  fonts: z
    .object({
      heading: z.enum(FONT_IDS).default("fraunces"),
      body: z.enum(FONT_IDS).default("inter"),
    })
    .prefault({}),
});
export type Brand = z.infer<typeof brandSchema>;

export const cardsSchema = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    description: z.string(),
    archived: z.boolean().optional(),
    options: z.array(
      z.object({ id: z.string(), name: z.string(), description: z.string(), archived: z.boolean().optional() }),
    ),
  }),
);
export type CardGroup = z.infer<typeof cardsSchema>[number];

export const assetsSchema = z.array(
  z.object({
    id: z.string(),
    file: z.string(),
    description: z.string(),
    tags: z.array(z.string()),
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
);

export const insightSchema = z.object({
  measuredAt: timestamp,
  reach: z.number().int().nonnegative(),
  likes: z.number().int().nonnegative(),
  comments: z.number().int().nonnegative(),
  saves: z.number().int().nonnegative(),
  shares: z.number().int().nonnegative(),
  follows: z.number().int().nonnegative().optional(),
  profileVisits: z.number().int().nonnegative().optional(),
});
export type Insight = z.infer<typeof insightSchema>;

/** One problem per line, naming the field, for error messages in the UI. */
export function describeIssues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
}
