import { z } from "zod";
import {
  ASSET_REQUEST_TYPES,
  type CardGroup,
  type Config,
  type ElementStyle,
  type Format,
  SUGGESTION_TYPES,
} from "../shared/schemas.ts";
import {
  type CarouselData,
  carouselSchema,
  isWebUrl,
  STAGE_DATA,
  type StageData,
  type StageId,
  type ThreadData,
  threadSchema,
} from "../shared/stages.ts";
import { usesAsset } from "../shared/asset-refs.ts";
import { count, type TextPlatform, limitFor } from "../shared/counting.ts";
import { fieldsSchema, isTemplate, slideElements, TEMPLATE_FIELDS } from "../shared/templates.ts";
import { cleanCss, sanitizeHtml } from "./html-slide.ts";
import { ReplyError, parseReplyXml, surroundingText } from "./xml.ts";

export type Context = {
  cards: CardGroup[];
  limits: Config["limits"];
  findingIds: string[];
  assetIds: string[];
  palette: string[];
  /** Pictures the user gave for a particular slide, in answer to the brief. */
  placements?: { slide: number; assetId: string }[];
  format: Format;
  platform: TextPlatform;
  /** The accepted slides, so that a revision may send only what it changed. */
  current?: CarouselData;
};

export type Reply<S extends StageId = StageId> = {
  data: StageData[S];
  decisions: Record<string, string>;
  warnings: string[];
  requestId: string;
  /** Whatever the AI wanted to tell the user, inside <notes> or around the code block. */
  notes: string;
};

export const MAX_REQUESTS = 4;

const text = z.string({ error: "Expected text" }).default("");
const texts = z.array(z.string({ error: "Expected plain text" })).default([]);
const root = {
  "@kind": z.string().optional(),
  "@version": z.string().optional(),
  "@request_id": z.string().optional(),
  notes: z.array(z.string({ error: "Expected plain text" })).default([]),
};
const decision = z.object({ "@group": z.string(), "@option": z.string() });
const decisions = z.array(decision).default([]);
// <decisions>…</decisions> and friends parse to "" when they are empty.
const wrapper = <T extends z.ZodType>(shape: T) => z.preprocess((v) => (v === "" ? undefined : v), shape);
const items = <T extends z.ZodType>(name: string, item: T) =>
  wrapper(z.strictObject({ [name]: z.array(item).default([]) } as Record<string, z.ZodDefault<z.ZodArray<T>>>).prefault({}));
const record = z.record(z.string(), z.unknown());

const replySchemas = {
  expansion: z.strictObject({
    ...root,
    angle: text,
    audience: text,
    problem: text,
    promise: text,
    key_point: texts,
    hook: texts,
    question: texts,
    decision: decisions,
  }),
  research: z.strictObject({
    ...root,
    finding: z
      .array(
        z.strictObject({
          "@id": z.string(),
          "@confidence": z.enum(["high", "medium", "low"]),
          claim: text,
          detail: text,
          source: z.union([z.string(), z.strictObject({ "@url": text, "#text": text })]).default(""),
        }),
      )
      .default([]),
    gap: texts,
  }),
  brief: z.strictObject({
    ...root,
    objective: text,
    audience: text,
    key_message: text,
    outline: items("point", z.strictObject({ "@slide": z.string().optional(), "@role": text, "@findings": text, "#text": text })),
    cta: text,
    visual_direction: text,
    caption_angle: text,
    asset_request: z
      .array(
        z.strictObject({
          "@id": z.string(),
          "@slide": z.coerce.number().int().positive().default(1),
          "@type": z.enum(ASSET_REQUEST_TYPES),
          "@ratio": text,
          what: text,
          why: text,
          prompt: text,
          fallback: z.string().trim().min(1, "Every asset request needs a fallback"),
        }),
      )
      .default([]),
  }),
  carousel: z.strictObject({
    ...root,
    decisions: items("decision", decision),
    slides: items("slide", record),
    caption: text,
    hashtags: items("tag", z.string()),
  }),
  thread: z.strictObject({
    ...root,
    decisions: items("decision", decision),
    part: z.array(z.strictObject({ "@asset": z.string().optional(), text: text, media_note: text })).default([]),
  }),
  setup: z.strictObject({
    ...root,
    company: text,
    guide: text,
    copywriting: text,
    handle: text,
    language: text,
    heading_font: text,
    body_font: text,
    color: z.array(z.object({ "@name": z.string(), "@hex": z.string(), "@role": z.string().optional() })).default([]),
    pillar: z.array(z.union([z.string(), z.object({ "@name": z.string(), "#text": text })])).default([]),
  }),
  cards: z.strictObject({
    ...root,
    card: z
      .array(
        z.strictObject({
          "@id": z.string().default(""),
          "@name": z.string().default(""),
          "@remove": z.string().optional(),
          description: text,
          choice: z
            .array(
              z.strictObject({
                "@id": z.string().default(""),
                "@name": z.string().default(""),
                "@remove": z.string().optional(),
                "#text": text,
              }),
            )
            .default([]),
        }),
      )
      .default([]),
  }),
  plan: z.strictObject({
    ...root,
    slot: z
      .array(z.strictObject({ "@id": z.string(), title: text, idea: text, goal: text, decision: decisions }))
      .default([]),
  }),
  report: z.strictObject({
    ...root,
    summary: text,
    finding: z.array(z.union([z.string(), z.strictObject({ "@refs": text, "#text": text })])).default([]),
    caveat: texts,
    data_request: z.array(z.strictObject({ "@post": z.string(), "@need": text, why: text })).default([]),
  }),
  suggestions: z.strictObject({
    ...root,
    suggestion: z
      .array(z.strictObject({ "@type": z.enum(SUGGESTION_TYPES), "@target": text, what: text, why: text }))
      .default([]),
  }),
};
export type ReplyKind = keyof typeof replySchemas;

function check<T extends z.ZodType>(schema: T, value: unknown, prefix = ""): z.output<T> {
  const result = schema.safeParse(value);
  if (result.success) return result.data;
  throw new ReplyError(
    result.error.issues.map((i) => `${[prefix, i.path.join(".")].filter(Boolean).join(" ") || "reply"}: ${i.message}`),
  );
}

/** Finds the block, checks its kind and shape. */
export function readReply<K extends ReplyKind>(kind: K, pasted: string) {
  const parsed = parseReplyXml(pasted);
  if (parsed["@kind"] !== kind) {
    throw new ReplyError([`This is a "${parsed["@kind"] ?? "unknown"}" reply, but this step needs kind="${kind}".`]);
  }
  const value = check(replySchemas[kind] as z.ZodType, parsed) as z.output<(typeof replySchemas)[K]>;
  const inside = (value as { notes: string[] }).notes;
  return {
    value,
    requestId: String(parsed["@request_id"] ?? ""),
    notes: [surroundingText(pasted), ...inside].filter(Boolean).join("\n\n").slice(0, 5000),
  };
}

/** Errors for unknown groups or options, shared by pasted replies and accepted forms. */
export function checkDecisions(chosen: Record<string, string>, cards: CardGroup[]): void {
  const errors = Object.entries(chosen).flatMap(([groupId, optionId]) => {
    const group = cards.find((g) => g.id === groupId);
    if (!group) return [`Unknown decision group "${groupId}"`];
    return group.options.some((o) => o.id === optionId) ? [] : [`Unknown option "${optionId}" in group "${groupId}"`];
  });
  if (errors.length) throw new ReplyError(errors);
}

/** The cards belong to the user: a group or option the AI made up is left out, not added. */
export function knownDecisions(chosen: Record<string, string>, cards: CardGroup[], warnings: string[]): Record<string, string> {
  return Object.fromEntries(
    Object.entries(chosen).filter(([group, option]) => {
      const known = cards.find((g) => g.id === group)?.options.some((o) => o.id === option);
      if (!known) warnings.push(`The reply made up a decision card ("${group}: ${option}"). It was left out.`);
      return known;
    }),
  );
}

const toDecisions = (list: z.output<typeof decisions>) => Object.fromEntries(list.map((d) => [d["@group"], d["@option"]]));

/** Template and limit checks for the build step, for pasted replies and accepted forms alike. */
export function checkCarousel(data: CarouselData, limits: Config["limits"]): void {
  const errors: string[] = [];
  data.slides.forEach((slide, i) => {
    const name = `Slide ${i + 1}`;
    if (!("template" in slide)) return;
    if (!isTemplate(slide.template)) {
      errors.push(`${name}: unknown template "${slide.template}". Use one of: ${Object.keys(TEMPLATE_FIELDS).join(", ")}`);
      return;
    }
    const result = fieldsSchema(slide.template).safeParse(slide.fields);
    if (!result.success) {
      errors.push(...result.error.issues.map((e) => `${name} ${e.path.join(".")}: ${e.message}`.replace(" :", ":")));
    }
  });
  if (data.slides.length > limits.slides) errors.push(`Too many slides (${data.slides.length}, limit ${limits.slides})`);
  if (data.caption.length > limits.captionChars) {
    errors.push(`The caption is too long (${data.caption.length} characters, limit ${limits.captionChars})`);
  }
  if (data.hashtags.length > limits.hashtags) errors.push(`Too many hashtags (${data.hashtags.length}, limit ${limits.hashtags})`);
  if (errors.length) throw new ReplyError(errors);
}

const flag = (value: unknown) => value === "true" || value === "1";

/** A picture that was asked for and provided must not silently go missing. */
function placeMissing(slides: CarouselData["slides"], context: Context, warnings: string[]): void {
  for (const { slide: number, assetId } of context.placements ?? []) {
    const used = slides.some((s) => ("template" in s ? s.assetId === assetId : usesAsset(s.html + s.css, assetId)));
    // Also left alone if the post already showed it and the new reply took it out.
    if (used || context.current?.slides.some((s) => ("template" in s ? s.assetId === assetId : usesAsset(s.html + s.css, assetId)))) continue;
    const target = slides[number - 1];
    if (target && "template" in target && !target.assetId) {
      target.assetId = assetId;
      warnings.push(`The reply left out ${assetId}, so it was added to slide ${number}, where the brief asked for it.`);
    } else {
      warnings.push(`The reply does not use ${assetId}, which you provided for slide ${number}.`);
    }
  }
}

/** Reads every slide, taking those marked keep="true" from the current post. */
function readSlides(raw: Record<string, unknown>[], context: Context, warnings: string[]): CarouselData["slides"] {
  const current = new Map(context.current?.slides.map((s) => [s.id, s]));
  const used = new Set<string>();
  // A slide keeps its id (and so its element ids) when the reply names it.
  const slides = raw.map((entry, i) => {
    const named = String(entry["@id"] ?? "");
    const old = current.get(named);
    const id = old && !used.has(named) ? named : undefined;
    if (id) used.add(id);
    if (entry["@keep"] === "true") {
      if (!old) throw new ReplyError([`Slide ${i + 1}: there is no current slide "${named}" to keep. Send it in full.`]);
      return { slide: structuredClone(old), id };
    }
    return { slide: mapSlide(entry, i, context, warnings), id };
  });
  let next = 0;
  return slides.map(({ slide, id }, i) => {
    let fresh = id ?? `s${i + 1}`;
    while (!id && used.has(fresh)) fresh = `s${raw.length + ++next}`;
    used.add(fresh);
    return { ...slide, id: fresh };
  });
}

/** One <slide> element, template or custom HTML. */
function mapSlide(raw: Record<string, unknown>, i: number, context: Context, warnings: string[]): CarouselData["slides"][number] {
  const id = `s${i + 1}`;
  const name = `Slide ${i + 1}`;
  if (raw.html !== undefined) {
    const html = sanitizeHtml(String(raw.html));
    const css = cleanCss(String(raw.css ?? ""));
    for (const removed of new Set([...html.removed, ...css.removed])) warnings.push(`${name}: removed ${removed}`);
    return { id, html: html.html, css: css.css };
  }
  const {
    "@id": _id,
    "@template": template,
    "@asset": asset,
    "@background": background,
    "@text": textColor,
    "@accent": accent,
    style: styles,
    ...fields
  } = raw;
  const slide: Extract<CarouselData["slides"][number], { template: string }> = { id, template: String(template ?? ""), fields };
  if (asset !== undefined) {
    if (context.assetIds.includes(String(asset))) slide.assetId = String(asset);
    else warnings.push(`${name}: dropped unknown asset "${asset}"`);
  }
  const known = (color: unknown) => {
    if (color === undefined) return undefined;
    if (context.palette.includes(String(color))) return String(color);
    warnings.push(`${name}: "${color}" is not in the palette, ignored`);
    return undefined;
  };
  const colors = Object.fromEntries(
    Object.entries({ background: known(background), text: known(textColor), accent: known(accent) }).filter(([, v]) => v),
  );
  if (Object.keys(colors).length) slide.colors = colors;

  if (Array.isArray(styles)) {
    const elements = new Set([
      ...slideElements(slide, { handle: "x", logo: true }).map((e) => e.name),
      "background",
      "image",
    ]);
    for (const style of styles as Record<string, string>[]) {
      const element = style["@element"]?.replace(/^s\d+\./, "") ?? "";
      if (!elements.has(element)) {
        warnings.push(`${name}: there is no element "${element}" to style`);
        continue;
      }
      const next: ElementStyle = {};
      const color = known(style["@color"]);
      if (color) next.color = color;
      const scale = Number(style["@scale"]);
      if (style["@scale"] !== undefined && Number.isFinite(scale)) next.scale = Math.min(2, Math.max(0.5, scale));
      const align = style["@align"];
      if (align === "left" || align === "center" || align === "right") next.align = align;
      if (flag(style["@hidden"])) next.hidden = true;
      if (Object.keys(next).length) slide.styles = { ...slide.styles, [element]: next };
    }
  }
  return slide;
}

type Mapped = { data: unknown; decisions?: z.output<typeof decisions> };
type Reader = (pasted: string, context: Context, warnings: string[]) => Mapped & { requestId: string; notes: string };

const stageReaders: Record<StageId, Reader> = {
  expansion(pasted) {
    const { value: r, ...meta } = readReply("expansion", pasted);
    return {
      ...meta,
      data: {
        angle: r.angle,
        audience: r.audience,
        problem: r.problem,
        promise: r.promise,
        keyPoints: r.key_point,
        hooks: r.hook,
        researchQuestions: r.question,
      },
      decisions: r.decision,
    };
  },

  research(pasted, _context, warnings) {
    const { value: r, ...meta } = readReply("research", pasted);
    return {
      ...meta,
      data: {
        findings: r.finding.map((f) => {
          const source = typeof f.source === "string" ? { "#text": f.source, "@url": "" } : f.source;
          let url = source["@url"].trim();
          if (url && !isWebUrl(url)) {
            warnings.push(`Finding ${f["@id"]}: "${url}" is not a web address, so it was removed`);
            url = "";
          }
          return {
            id: f["@id"],
            claim: f.claim,
            detail: f.detail,
            sourceTitle: source["#text"],
            url,
            confidence: f["@confidence"],
            checked: false,
          };
        }),
        gaps: r.gap.filter(Boolean),
      },
    };
  },

  brief(pasted, context, warnings) {
    const { value: r, ...meta } = readReply("brief", pasted);
    const points = (r.outline as { point: { "@role": string; "@findings": string; "#text": string }[] }).point;
    let requests = r.asset_request;
    if (requests.length > MAX_REQUESTS) {
      warnings.push(`Only the first ${MAX_REQUESTS} asset requests were kept`);
      requests = requests.slice(0, MAX_REQUESTS);
    }
    return {
      ...meta,
      data: {
        objective: r.objective,
        audience: r.audience,
        keyMessage: r.key_message,
        outline: points.map((point, i) => {
          const ids = point["@findings"].split(/[\s,]+/).filter(Boolean);
          const unknown = ids.filter((id) => !context.findingIds.includes(id));
          if (unknown.length) warnings.push(`Entry ${i + 1}: dropped unknown finding ids ${unknown.join(", ")}`);
          return {
            slide: i + 1,
            role: point["@role"],
            point: point["#text"],
            findingIds: ids.filter((id) => context.findingIds.includes(id)),
          };
        }),
        cta: r.cta,
        visualDirection: r.visual_direction,
        captionAngle: r.caption_angle,
        assetRequests: requests.map((a) => ({
          id: a["@id"],
          slide: a["@slide"],
          type: a["@type"],
          ratio: a["@ratio"],
          what: a.what,
          why: a.why,
          prompt: a["@type"] === "generate" ? a.prompt : "",
          fallback: a.fallback,
        })),
      },
    };
  },

  build(pasted, context, warnings) {
    if (context.format === "text") {
      const { value: r, ...meta } = readReply("thread", pasted);
      return {
        ...meta,
        data: {
          parts: r.part.map((part, i) => {
            const asset = part["@asset"];
            if (asset && !context.assetIds.includes(asset)) warnings.push(`Part ${i + 1}: dropped unknown asset "${asset}"`);
            const assetId = asset && context.assetIds.includes(asset) ? asset : undefined;
            const total = count(context.platform, part.text);
            const limit = limitFor(context.platform, context.limits);
            if (total > limit) warnings.push(`Part ${i + 1} is over the limit (${total} of ${limit}). Shorten it before marking done.`);
            return {
              id: `t${i + 1}`,
              text: part.text,
              media: assetId || part.media_note ? [{ assetId, note: part.media_note }] : [],
            };
          }),
        },
        decisions: (r.decisions as { decision: z.output<typeof decisions> }).decision,
      };
    }
    const { value: r, ...meta } = readReply("carousel", pasted);
    const slides = (r.slides as { slide: Record<string, unknown>[] }).slide;
    const mapped = readSlides(slides, context, warnings);
    // Only for fresh builds: in a revision, a missing picture may be what was asked for.
    if (!slides.some((slide) => slide["@keep"] === "true")) placeMissing(mapped, context, warnings);
    return {
      ...meta,
      data: {
        slides: mapped,
        caption: readCaption(r.caption as string) || (context.current?.caption ?? ""),
        hashtags: readHashtags((r.hashtags as { tag: string[] }).tag) ?? context.current?.hashtags ?? [],
      },
      decisions: (r.decisions as { decision: z.output<typeof decisions> }).decision,
    };
  },
};

/** Some chats write "\\n" as two characters instead of breaking the line. */
const readCaption = (caption: string) => (caption.includes("\n") ? caption : caption.replaceAll("\\n", "\n"));

function readHashtags(tags: string[]): string[] | undefined {
  const clean = tags.map((tag) => tag.trim().replace(/^#+/, "")).filter(Boolean);
  return clean.length ? clean : undefined;
}

export function parseReply<S extends StageId>(stage: S, pasted: string, context: Context): Reply<S> {
  const warnings: string[] = [];
  const mapped = stageReaders[stage](pasted, context, warnings);
  const schema = stage === "build" ? (context.format === "text" ? threadSchema : carouselSchema) : STAGE_DATA[stage as Exclude<StageId, "build">];
  const data = check(schema as z.ZodType, mapped.data) as StageData[S];
  const chosen = knownDecisions(toDecisions(mapped.decisions ?? []), context.cards, warnings);
  if (stage === "build") {
    if (context.format === "text") {
      const parts = (data as ThreadData).parts;
      if (parts.length > context.limits.parts) throw new ReplyError([`Too many parts (limit ${context.limits.parts})`]);
    } else checkCarousel(data as CarouselData, context.limits);
  }
  return { data, decisions: chosen, warnings, notes: mapped.notes, requestId: mapped.requestId };
}

const cdata = (value: unknown) => `<![CDATA[${String(value ?? "").replaceAll("]]>", "]]]]><![CDATA[>")}]]>`;
const attr = (value: unknown) =>
  String(value).replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
const attrs = (attributes: Record<string, unknown>) =>
  Object.entries(attributes)
    .filter(([, v]) => v !== undefined && v !== "")
    .map(([k, v]) => ` ${k}="${attr(v)}"`)
    .join("");
const el = (name: string, value: unknown, attributes: Record<string, unknown> = {}) =>
  `<${name}${attrs(attributes)}>${cdata(value)}</${name}>`;

function slideXml(slide: CarouselData["slides"][number]): string {
  if (!("template" in slide)) return `<slide id="${attr(slide.id)}">${el("html", slide.html)}${el("css", slide.css)}</slide>`;
  const fields = Object.entries(slide.fields).flatMap(([name, value]) =>
    (Array.isArray(value) ? value : [value]).map((v) => el(name, v)),
  );
  const styles = Object.entries(slide.styles ?? {}).map(([element, style]) => `<style${attrs({ element, ...style })}/>`);
  const open = attrs({ id: slide.id, template: slide.template, asset: slide.assetId, ...slide.colors });
  return `<slide${open}>${[...fields, ...styles].join("")}</slide>`;
}

/** The reverse of parseReply, used to show the current result to the AI and to export XML. */
export function toXml<S extends StageId>(stage: S, data: StageData[S], chosen: Record<string, string>): string {
  const decisionTags = Object.entries(chosen).map(
    ([group, option]) => `<decision group="${attr(group)}" option="${attr(option)}"/>`,
  );
  let kind: string = stage;
  let lines: string[];
  if (stage === "expansion") {
    const d = data as StageData["expansion"];
    lines = [
      el("angle", d.angle),
      el("audience", d.audience),
      el("problem", d.problem),
      el("promise", d.promise),
      ...d.keyPoints.map((v) => el("key_point", v)),
      ...d.hooks.map((v) => el("hook", v)),
      ...d.researchQuestions.map((v) => el("question", v)),
      ...decisionTags,
    ];
  } else if (stage === "research") {
    const d = data as StageData["research"];
    lines = [
      ...d.findings.map(
        (f) =>
          `<finding id="${attr(f.id)}" confidence="${f.confidence}">${el("claim", f.claim)}${el("detail", f.detail)}` +
          `<source url="${attr(f.url)}">${cdata(f.sourceTitle)}</source></finding>`,
      ),
      ...d.gaps.map((v) => el("gap", v)),
    ];
  } else if (stage === "brief") {
    const d = data as StageData["brief"];
    lines = [
      el("objective", d.objective),
      el("audience", d.audience),
      el("key_message", d.keyMessage),
      "<outline>",
      ...d.outline.map((p, i) => el("point", p.point, { slide: i + 1, role: p.role, findings: p.findingIds.join(",") })),
      "</outline>",
      el("cta", d.cta),
      el("visual_direction", d.visualDirection),
      el("caption_angle", d.captionAngle),
      ...d.assetRequests.map(
        (a) =>
          `<asset_request${attrs({ id: a.id, slide: a.slide, type: a.type, ratio: a.ratio })}>` +
          `${el("what", a.what)}${el("why", a.why)}${a.prompt ? el("prompt", a.prompt) : ""}${el("fallback", a.fallback)}</asset_request>`,
      ),
    ];
  } else if ("parts" in (data as object)) {
    kind = "thread";
    lines = [
      `<decisions>${decisionTags.join("")}</decisions>`,
      ...(data as ThreadData).parts.map(
        (part) =>
          `<part${attrs({ asset: part.media.find((m) => m.assetId)?.assetId })}>${el("text", part.text)}` +
          `${el("media_note", part.media.map((m) => m.note).filter(Boolean).join("; "))}</part>`,
      ),
    ];
  } else {
    kind = "carousel";
    const d = data as CarouselData;
    lines = [
      `<decisions>${decisionTags.join("")}</decisions>`,
      "<slides>",
      ...d.slides.map(slideXml),
      "</slides>",
      el("caption", d.caption),
      `<hashtags>${d.hashtags.map((v) => el("tag", v)).join("")}</hashtags>`,
    ];
  }
  return `<karouser kind="${kind}" version="1">\n${lines.join("\n")}\n</karouser>`;
}
