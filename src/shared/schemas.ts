import { z } from "zod";

export const SIZES = ["1080x1350", "1080x1080"] as const;
export const sizeSchema = z.enum(SIZES);
export type Size = z.infer<typeof sizeSchema>;

export function dimensions(size: Size): { width: number; height: number } {
  const [width, height] = size.split("x").map(Number) as [number, number];
  return { width, height };
}

export const PLATFORMS = ["instagram", "x", "threads"] as const;
export const platformSchema = z.enum(PLATFORMS);
export type Platform = z.infer<typeof platformSchema>;
export const PLATFORM_LABELS: Record<Platform, string> = { instagram: "Instagram", x: "X", threads: "Threads" };

export const formatSchema = z.enum(["carousel", "text"]);
export type Format = z.infer<typeof formatSchema>;

export const TEMPLATE_IDS = ["cover", "text", "list", "big-number", "quote", "cta"] as const;
export const templateIdSchema = z.enum(TEMPLATE_IDS);
export type TemplateId = z.infer<typeof templateIdSchema>;

const date = z.iso.date();
const timestamp = z.iso.datetime({ offset: true });

const stage = <T extends z.ZodType>(data: T) => z.object({ data, acceptedAt: timestamp, stale: z.boolean() });

export const expansionSchema = z.object({
  angle: z.string(),
  audience: z.string(),
  problem: z.string(),
  promise: z.string(),
  keyPoints: z.array(z.string()),
  hooks: z.array(z.string()),
  researchQuestions: z.array(z.string()),
});

export const researchSchema = z.object({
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

export const ASSET_REQUEST_TYPES = ["generate", "logo", "photo", "stock", "screenshot"] as const;

export const assetRequestSchema = z.object({
  id: z.string().regex(/^[\w-]{1,30}$/),
  /** Slide (or thread part) number, from 1. */
  slide: z.number().int().positive(),
  type: z.enum(ASSET_REQUEST_TYPES),
  ratio: z.string(),
  what: z.string(),
  why: z.string(),
  /** Only for "generate". */
  prompt: z.string(),
  fallback: z.string(),
});
export type AssetRequest = z.infer<typeof assetRequestSchema>;

export const briefSchema = z.object({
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
  assetRequests: z.array(assetRequestSchema).default([]),
});

/** Per-element overrides inside one slide. Colors are names from the brand palette. */
export const elementStyleSchema = z.strictObject({
  color: z.string().optional(),
  scale: z.number().min(0.5).max(2).optional(),
  align: z.enum(["left", "center", "right"]).optional(),
  hidden: z.boolean().optional(),
});
export type ElementStyle = z.infer<typeof elementStyleSchema>;

export const slideColorsSchema = z.strictObject({
  background: z.string().optional(),
  text: z.string().optional(),
  accent: z.string().optional(),
});

export const templateSlideSchema = z.strictObject({
  id: z.string().min(1),
  template: templateIdSchema,
  fields: z.record(z.string(), z.unknown()),
  assetId: z.string().optional(),
  colors: slideColorsSchema.optional(),
  styles: z.record(z.string(), elementStyleSchema).optional(),
});

export const htmlSlideSchema = z.strictObject({
  id: z.string().min(1),
  html: z.string(),
  css: z.string(),
});

export const textPartSchema = z.object({
  id: z.string().min(1),
  text: z.string(),
  media: z.array(z.object({ assetId: z.string().optional(), note: z.string() })).default([]),
});
export type TextPart = z.infer<typeof textPartSchema>;

/** An image that only this post uses. */
export const draftImageSchema = z.object({
  id: z.string().regex(/^img-\d+$/),
  file: z.string().regex(/^img-\d+\.(png|jpg|webp)$/),
  description: z.string(),
  source: z.string().default(""),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
export type DraftImage = z.infer<typeof draftImageSchema>;

const BUILD_NOTE_KEYS = ["expansion", "research", "brief", "build"] as const;

const postShape = z.object({
  schemaVersion: z.literal(2),
  id: z.string().min(1),
  title: z.string().min(1),
  status: z.enum(["idea", "draft", "done"]),
  // Empty until chosen: a title alone is a valid post.
  format: formatSchema.optional(),
  platform: platformSchema.optional(),
  size: sizeSchema,
  language: z.string().min(1),
  scheduledFor: date.optional(),
  idea: z.string(),
  expansion: stage(expansionSchema).optional(),
  research: stage(researchSchema).optional(),
  brief: stage(briefSchema).optional(),
  decisions: z.record(z.string(), z.string()),
  mode: z.enum(["template", "html"]),
  slides: z.array(z.union([templateSlideSchema, htmlSlideSchema])),
  parts: z.array(textPartSchema).default([]),
  /** What happened to each asset the brief asked for. Missing means still open. */
  requestState: z
    .record(z.string(), z.object({ status: z.enum(["fulfilled", "skipped"]), assetId: z.string().optional() }))
    .default({}),
  images: z.array(draftImageSchema).default([]),
  // What the AI said alongside each accepted reply.
  notes: z.partialRecord(z.enum(BUILD_NOTE_KEYS), z.string()).optional(),
  // The build step has no Stage wrapper, so its "out of date" mark lives here.
  slidesStale: z.boolean().optional(),
  planId: z.string().optional(),
  sourceId: z.string().optional(),
  caption: z.string(),
  hashtags: z.array(z.string()),
  renderedAt: timestamp.optional(),
  createdAt: timestamp,
  updatedAt: timestamp,
});

/** Version 1 files were all Instagram carousels. */
export const draftSchema = z.preprocess((value) => {
  const old = value as { schemaVersion?: unknown } | null;
  if (old?.schemaVersion !== 1) return value;
  return { ...old, schemaVersion: 2, format: "carousel", platform: "instagram" };
}, postShape);
export const draftShape = postShape.shape;
export type Draft = z.infer<typeof postShape>;
export type Slide = Draft["slides"][number];
export type TemplateSlide = z.infer<typeof templateSlideSchema>;

export const METRIC_CHOICES = ["saves-shares", "engagement", "follows", "reach"] as const;

export const configSchema = z.object({
  language: z.string().min(1).default("Indonesian"),
  defaultSize: sizeSchema.default("1080x1350"),
  limits: z
    .object({
      slides: z.number().int().positive().default(20),
      captionChars: z.number().int().positive().default(2200),
      hashtags: z.number().int().nonnegative().default(5),
      xChars: z.number().int().positive().default(280),
      threadsChars: z.number().int().positive().default(500),
      threadsLinks: z.number().int().nonnegative().default(5),
      parts: z.number().int().positive().default(25),
    })
    .prefault({}),
  insights: z
    .object({
      metric: z.enum(METRIC_CHOICES).default("saves-shares"),
      compareDay: z.number().int().positive().default(7),
      earliestDay: z.number().int().positive().default(5),
      latestDay: z.number().int().positive().default(10),
    })
    .prefault({}),
});
export type Config = z.infer<typeof configSchema>;

// Brand values are written into CSS, so only strict formats are accepted.
const hexColor = z.string().regex(/^#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/, "Use a hex color like #1a1a1a");
export const fontName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 ]{0,59}$/, "Use letters, numbers and spaces only");
export const colorName = z.string().regex(/^[\p{L}\p{N}][\p{L}\p{N} _-]{0,39}$/u, "Use a short name without punctuation");

export const BUNDLED_FONTS = ["Inter", "Fraunces"] as const;
export const COLOR_ROLES = ["background", "text", "accent", "accentText"] as const;

const DEFAULT_PALETTE = [
  { name: "Paper", hex: "#f7f3ec" },
  { name: "Ink", hex: "#1c1b19" },
  { name: "Accent", hex: "#c2410c" },
  { name: "White", hex: "#ffffff" },
];
const DEFAULT_ROLES = { background: "Paper", text: "Ink", accent: "Accent", accentText: "White" };

const brandShape = z
  .object({
    handle: z.string().max(60).default(""),
    logo: z.string().regex(/^(|logo\.(png|jpg|webp|svg))$/).default(""),
    palette: z.array(z.object({ name: colorName, hex: hexColor })).min(1).default(DEFAULT_PALETTE),
    roles: z
      .object({ background: z.string(), text: z.string(), accent: z.string(), accentText: z.string() })
      .default(DEFAULT_ROLES),
    fonts: z.object({ heading: fontName.default("Fraunces"), body: fontName.default("Inter") }).prefault({}),
    fontLibrary: z
      .array(
        z.object({
          family: fontName,
          source: z.enum(["google", "upload"]),
          faces: z.array(
            z.object({
              file: z.string().regex(/^[a-z0-9-]+\.(woff2|woff|ttf|otf)$/),
              weight: z.string().regex(/^\d{3}( \d{3})?$/),
              style: z.enum(["normal", "italic"]),
              unicodeRange: z.string().regex(/^[0-9A-Fa-fU+?, -]*$/).default(""),
            }),
          ),
        }),
      )
      .default([]),
  })
  .superRefine((brand, context) => {
    const names = brand.palette.map((c) => c.name);
    if (new Set(names).size !== names.length) {
      context.addIssue({ code: "custom", path: ["palette"], message: "Color names must be different" });
    }
    for (const role of COLOR_ROLES) {
      if (!names.includes(brand.roles[role])) {
        context.addIssue({ code: "custom", path: ["roles", role], message: "Pick a color from the palette" });
      }
    }
  });

/** Version 1 brands had four fixed colors and two font ids. */
export const brandSchema = z.preprocess((value) => {
  const old = value as { colors?: Record<string, string>; fonts?: Record<string, string> } | null;
  if (!old?.colors) return value;
  const { colors, ...rest } = old;
  const palette = COLOR_ROLES.map((role, i) => ({
    name: DEFAULT_PALETTE[i]!.name,
    hex: colors[role] ?? DEFAULT_PALETTE[i]!.hex,
  }));
  const family = (id?: string) => (id === "inter" ? "Inter" : id === "fraunces" ? "Fraunces" : id);
  return {
    ...rest,
    palette,
    roles: DEFAULT_ROLES,
    fonts: { heading: family(old.fonts?.heading), body: family(old.fonts?.body) },
  };
}, brandShape);
export type Brand = z.infer<typeof brandShape>;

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
    // Assets a draft still uses are hidden instead of deleted.
    archived: z.boolean().optional(),
  }),
);
export type Asset = z.infer<typeof assetsSchema>[number];

export const companySchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,50}$/),
  name: z.string().min(1).max(80),
  archived: z.boolean().optional(),
});
export type Company = z.infer<typeof companySchema>;

export const DEFAULT_METRICS: Record<Platform, string[]> = {
  instagram: ["reach", "likes", "comments", "saves", "shares", "follows", "profileVisits"],
  x: ["impressions", "likes", "replies", "reposts", "quotes", "bookmarks", "linkClicks", "profileVisits"],
  threads: ["views", "likes", "replies", "reposts", "quotes", "shares"],
};

export const channelSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]{1,60}$/),
  platform: platformSchema,
  username: z.string().max(60),
  name: z.string().max(80),
  avatar: z.string().regex(/^avatar\.(png|jpg|webp)$/).optional(),
  description: z.string().max(1000),
  metrics: z.array(z.string().regex(/^[a-zA-Z]{1,30}$/)).min(1),
});
export type Channel = z.infer<typeof channelSchema>;

const count = z.number().nonnegative();
export const accountSchema = z.array(
  z.object({
    asOf: date,
    followers: count,
    reach: count.optional(),
    profileVisits: count.optional(),
    note: z.string().optional(),
  }),
);
export type AccountSnapshot = z.infer<typeof accountSchema>[number];

export const publicationSchema = z.object({
  id: z.string().min(1),
  channelId: z.string(),
  scheduledAt: timestamp.optional(),
  postedAt: timestamp.optional(),
  url: z.string().max(500).optional(),
  snapshots: z.array(z.object({ asOf: date, values: z.record(z.string(), count) })),
});
export type Publication = z.infer<typeof publicationSchema>;
export const publicationsSchema = z.array(publicationSchema);

export const planSchema = z.object({
  id: z.string().regex(/^p-[0-9a-f]+$/),
  createdAt: timestamp,
  start: date,
  end: date,
  platform: platformSchema,
  format: formatSchema,
  goals: z.string(),
  slots: z.array(
    z.object({
      id: z.string(),
      date,
      pillar: z.string().optional(),
      title: z.string().default(""),
      idea: z.string().default(""),
      goal: z.string().default(""),
      decisions: z.record(z.string(), z.string()).default({}),
      locked: z.boolean().default(false),
      draftId: z.string().optional(),
    }),
  ),
});
export type Plan = z.infer<typeof planSchema>;

export const SUGGESTION_TYPES = ["add_option", "retire_option", "plan_change", "experiment", "content_idea"] as const;

export const reportSchema = z.object({
  id: z.string().regex(/^rep-[0-9a-f]+$/),
  channelId: z.string(),
  from: date,
  to: date,
  asOf: date,
  createdAt: timestamp,
  requestId: z.string(),
  suggestRequestId: z.string().optional(),
  summary: z.string().default(""),
  findings: z.array(z.object({ refs: z.array(z.string()), text: z.string() })).default([]),
  caveats: z.array(z.string()).default([]),
  dataRequests: z.array(z.object({ post: z.string(), need: z.string(), why: z.string() })).default([]),
  suggestions: z
    .array(
      z.object({
        id: z.string(),
        type: z.enum(SUGGESTION_TYPES),
        target: z.string(),
        what: z.string(),
        why: z.string(),
        status: z.enum(["open", "accepted", "rejected"]),
      }),
    )
    .default([]),
});
export type Report = z.infer<typeof reportSchema>;

export const viewsSchema = z.array(z.object({ id: z.string(), name: z.string().min(1).max(60), query: z.string() }));
export type SavedView = z.infer<typeof viewsSchema>[number];

/** One problem per line, naming the field, for error messages in the UI. */
export function describeIssues(error: z.ZodError): string {
  return error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
}
