import { readFile, rm } from "node:fs/promises";
import { readAssetFile } from "./assets.ts";
import { readDraftImage } from "./draft-images.ts";
import type { Asset, CardGroup, Config, Draft, Brand } from "../shared/schemas.ts";
import { dimensions, PLATFORM_LABELS } from "../shared/schemas.ts";
import { type CarouselData, type StageData, type StageId, type ThreadData, isThread, STAGES, stageData } from "../shared/stages.ts";
import { slideElements, TEMPLATE_FIELDS } from "../shared/templates.ts";
import { inside, writeAtomic } from "./files.ts";
import { addSkills, readSkills } from "./skills.ts";
import { toXml } from "./replies.ts";
import { sidePadding } from "./slide-page.tsx";

export const PROMPT_NAMES = [
  "setup", "setup-revise", "cards", "expansion", "research", "brief", "carousel", "thread",
  "revise", "repair", "plan", "report", "suggest",
] as const;
export type PromptName = (typeof PROMPT_NAMES)[number];

/** One pass, so {{...}} typed by the user in their own text is never expanded. */
export function fill(template: string, values: Record<string, string>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`Unknown placeholder {{${name}}} in a prompt`);
    return value;
  });
}

const defaultPrompt = (name: PromptName) => readFile(new URL(`../../prompts/${name}.md`, import.meta.url), "utf8");

const overrideFile = (root: string, name: PromptName) => inside(root, "prompts", `${name}.md`);

/** The company's own version of a prompt if it wrote one, else the built-in one. */
export async function loadPrompt(root: string, name: PromptName): Promise<string> {
  return readFile(overrideFile(root, name), "utf8").catch((error) => {
    if (error.code !== "ENOENT") throw error;
    return defaultPrompt(name);
  });
}

const placeholders = (text: string) => new Set([...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]!));

export async function listPrompts(root: string) {
  return Promise.all(
    PROMPT_NAMES.map(async (name) => {
      const original = await defaultPrompt(name);
      const text = await loadPrompt(root, name);
      return { name, text, original, custom: text !== original, placeholders: [...placeholders(original)] };
    }),
  );
}

export class PromptError extends Error {}

/** Saves a custom prompt, or goes back to the built-in one when `text` is null. */
export async function savePrompt(root: string, name: PromptName, text: string | null): Promise<void> {
  if (text === null) return rm(overrideFile(root, name), { force: true });
  const allowed = placeholders(await defaultPrompt(name));
  const used = placeholders(text);
  const unknown = [...used].filter((p) => !allowed.has(p));
  if (unknown.length) throw new PromptError(`Unknown placeholder: ${unknown.map((p) => `{{${p}}}`).join(", ")}`);
  if (allowed.has("requestId") && !used.has("requestId")) {
    throw new PromptError("Keep {{requestId}}: it is how a pasted reply is matched to its prompt");
  }
  await writeAtomic(overrideFile(root, name), text);
}

export type PromptInput = {
  root: string;
  draft: Draft;
  company: string;
  guide: string;
  copywriting: string;
  assets: Asset[];
  brand: Brand;
  cards: CardGroup[];
  limits: Config["limits"];
  requestId: string;
  /** Text naming assets the user is asking about now; their code goes in first. */
  focus?: string;
};

export function describeCards(cards: CardGroup[], chosen: Record<string, string>): string {
  const groups = cards
    .filter((group) => !group.archived)
    .flatMap((group) => {
      const options = group.options.filter((o) => !o.archived);
      if (options.length === 0) return [];
      const list = options.map((o) => `${o.id} (${o.name}${o.description ? `: ${o.description}` : ""})`).join(", ");
      const picked = chosen[group.id];
      return [`- group="${group.id}" (${group.name}): ${picked ? `already chosen: ${picked}` : `suggest one of ${list}`}`];
    });
  if (!groups.length) return "(none)";
  return `${groups.join("\n")}\nThese are the only decision cards. Use only the group and option ids listed above, and never invent a new card or option. If none fits, leave that group out.`;
}

const describePalette = (brand: Brand) =>
  brand.palette
    .map((c) => {
      const roles = Object.entries(brand.roles).filter(([, name]) => name === c.name).map(([role]) => role);
      return `- ${c.name} ${c.hex}${roles.length ? ` (default ${roles.join(", ")})` : ""}`;
    })
    .join("\n");

function describeTemplates(): string {
  return Object.entries(TEMPLATE_FIELDS)
    .map(([id, fields]) => {
      const list = Object.entries(fields)
        .map(([name, spec]) => {
          const extra = spec.list ? `, repeat ${spec.list.min} to ${spec.list.max} times` : spec.required ? "" : ", optional";
          return `<${name}> (max ${spec.maxChars}${extra})`;
        })
        .join(", ");
      return `- ${id}: ${list}`;
    })
    .join("\n");
}

/** Id and description only: the AI never needs the files. */
function describeLibrary(assets: Asset[]): string {
  const lines = assets
    .filter((asset) => !asset.archived)
    .map((a) => `- ${a.id} (${a.width}x${a.height}): ${a.description}${a.tags.length ? ` [${a.tags.join(", ")}]` : ""}`);
  return lines.join("\n") || "(none)";
}

/** Keeps a prompt small enough to paste into a chat. */
const SVG_BUDGET = 60_000;

/** The code of SVG assets, so the AI can redraw them inline. The ones this post uses come first. */
async function describeSvg(input: PromptInput): Promise<string> {
  const { root, draft, assets } = input;
  const wanted = `${JSON.stringify([draft.requestState, draft.slides])} ${input.focus ?? ""}`;
  const isWanted = (id: string) => new RegExp(`\\b${id}(?!\\d)`).test(wanted);
  const vectors = [...draft.images, ...assets.filter((a) => !a.archived)]
    .filter((a) => a.file.endsWith(".svg"))
    .sort((a, b) => Number(isWanted(b.id)) - Number(isWanted(a.id)));
  const blocks: string[] = [];
  const left: string[] = [];
  let size = 0;
  for (const { id } of vectors) {
    const file = await (id.startsWith("img-") ? readDraftImage(root, draft.id, id) : readAssetFile(root, id));
    const code = new TextDecoder().decode(file.bytes);
    if (size + code.length > SVG_BUDGET) left.push(id);
    else {
      size += code.length;
      blocks.push(`### ${id}\n\`\`\`svg\n${code}\n\`\`\``);
    }
  }
  if (!blocks.length && !left.length) return "";
  const rest = left.length ? `\nToo large to include here: ${left.join(", ")}. Use these as pictures.` : "";
  return `\n\n## SVG code of the vector assets\nOn a freeform slide you may redraw these inline instead of showing them as pictures, to recolor, crop or take them apart. Keep the shapes faithful, put data-asset="ID" on the inline <svg>, and move any <style> rules into the slide's <css>.\n${blocks.join("\n")}${rest}`;
}

/** For the build step: written from what really exists. */
function describeAvailable(input: PromptInput): string {
  const { draft, assets } = input;
  const requests = draft.brief?.data.assetRequests ?? [];
  const used = new Map<string, string>();
  for (const request of requests) {
    const id = draft.requestState[request.id]?.assetId;
    if (id) used.set(id, `slide ${request.slide}`);
  }
  const everything = [...draft.images, ...assets.filter((a) => !a.archived)];
  const lines = everything
    .map((a) => `${a.id} | ${used.get(a.id) ?? "any"} | ${a.description} | ${a.width}x${a.height}`)
    .sort((a, b) => Number(a.includes("| any |")) - Number(b.includes("| any |")));
  const skipped = requests
    .filter((r) => draft.requestState[r.id]?.status === "skipped")
    .map((r) => `${r.id} (slide ${r.slide}, ${r.type}: ${r.what}): skipped. Use this instead: ${r.fallback}`);
  const block = lines.length
    ? `## Assets available (use only these ids)\n${lines.join("\n")}`
    : "## Assets\nNo image assets. Design with type, color and shapes only.";
  const missing = skipped.length ? `\n## Requested but NOT available\n${skipped.join("\n")}` : "";
  return `${block}${missing}\n## Rules\nDo not refer to any other image. Do not leave empty image boxes or placeholders. Do not ask for more assets.`;
}

/** Only what each stage needs, per the table in the spec. */
function describeInput(stage: StageId, draft: Draft): string {
  const idea = `Title: ${draft.title}\nIdea: ${draft.idea || "(only a title so far)"}`;
  const earlier = (from: StageId) => toXml(from, stageData(draft, from)!, {});
  if (stage === "expansion") return idea;
  if (stage === "research") return earlier("expansion");
  if (stage === "brief") return `${earlier("expansion")}\n\n${earlier("research")}`;

  const brief = stageData(draft, "brief")!;
  const used = new Set(brief.outline.flatMap((p) => p.findingIds));
  const research: StageData["research"] = {
    findings: stageData(draft, "research")!.findings.filter((f) => used.has(f.id)),
    gaps: [],
  };
  return `${toXml("brief", { ...brief, assetRequests: [] }, {})}\n\nFindings the brief refers to:\n${toXml("research", research, {})}`;
}

export function promptName(stage: StageId, draft: Draft): PromptName {
  if (stage !== "build") return stage;
  if (isThread(draft)) return "thread";
  return "carousel";
}

export async function stagePrompt(stage: StageId, input: PromptInput): Promise<string> {
  const { draft, limits } = input;
  const thread = isThread(draft);
  const platform = draft.platform === "threads" ? "threads" : "x";
  const { width, height } = dimensions(draft.size);
  const kind = thread ? `${PLATFORM_LABELS[platform]} text post or thread` : "Instagram-style carousel";
  const step = promptName(stage, draft);
  const prompt = fill(await loadPrompt(input.root, step), {
    stage: `stage ${STAGES.indexOf(stage) + 1} of ${STAGES.length}`,
    company: input.company.trim() || "(not filled in)",
    guide: input.guide.trim() || "(not filled in)",
    copywriting: input.copywriting.trim() || "(not filled in)",
    assets: stage !== "build" ? describeLibrary(input.assets) : describeAvailable(input) + (thread ? "" : await describeSvg(input)),
    palette: describePalette(input.brand),
    input: describeInput(stage, draft),
    cards: describeCards(input.cards, draft.decisions),
    templates: describeTemplates(),
    size: draft.size,
    safe: String(sidePadding(width, height)),
    handle: input.brand.handle,
    language: draft.language,
    kind,
    structure: thread
      ? `There is one outline entry per part of the thread (a single post has one), at most ${limits.parts}. The first entry is the opening line, built on the first hook listed above (the one picked).`
      : `It is a slide-by-slide outline with at most ${limits.slides} slides. The first slide is the cover, built on the first hook listed above (the one picked), and the last one carries the call to action.\n\nEvery slide can be designed freely (layouts, diagrams, illustrations, photos), so plan the visuals the subject deserves. A slide may also use a ready-made template:\n${describeTemplates()}`,
    platform: PLATFORM_LABELS[platform],
    limit: String(platform === "x" ? limits.xChars : limits.threadsChars),
    partLimit: String(limits.parts),
    countRule:
      platform === "x"
        ? "On X a link counts as 23 characters, and an emoji or a Chinese or Japanese character as 2."
        : `On Threads an emoji counts as several characters, and there may be at most ${limits.threadsLinks} different links per part.`,
    slideLimit: String(limits.slides),
    captionLimit: String(limits.captionChars),
    hashtagLimit: String(limits.hashtags),
    requestId: input.requestId,
  });
  return addSkills(prompt, await readSkills(input.root), step);
}

export type Change = { slide?: number; element?: string; part?: number; note: string };

/** Turns the things the user pointed at into instructions the AI can follow. */
export function describeChanges(changes: Change[], draft: Draft, handle: string, logo: boolean): string {
  return changes
    .map(({ slide, element, part, note }) => {
      if (part !== undefined) return `- Part ${part} (id t${part}): ${note}`;
      if (slide === undefined) return `- The carousel as a whole: ${note}`;
      const target = draft.slides[slide - 1];
      if (!target) return `- Slide ${slide}: ${note}`;
      if (!("template" in target)) {
        return element ? `- Slide ${slide}, the element with data-edit="${element}": ${note}` : `- Slide ${slide}: ${note}`;
      }
      if (!element) return `- Slide ${slide} (${target.template}): ${note}`;
      const found = slideElements(target, { handle, logo }).find((e) => e.name === element);
      const content = found?.content ? ` containing "${found.content}"` : "";
      return `- Element id ${target.id}.${element} (slide ${slide}, ${found?.label ?? element}${content}): ${note}`;
    })
    .join("\n");
}

export async function revisePrompt(stage: StageId, input: PromptInput, note: string): Promise<string> {
  const current = stageData(input.draft, stage) as CarouselData | ThreadData;
  const extra = fill(await loadPrompt(input.root, "revise"), {
    current: toXml(stage, current, input.draft.decisions),
    note,
    how: isThread(input.draft)
      ? "Reply with the complete result again."
      : `To keep the reply short, send only what changes. Inside <slides>, list EVERY slide of the result in order: an unchanged one as just <slide id="its id" keep="true"/>, a changed one in full with its id, a new one in full without an id. A slide you leave out is deleted. Leave out <caption> and <hashtags> if they do not change.`,
    requestId: input.requestId,
  });
  return `${await stagePrompt(stage, { ...input, focus: note })}${extra}`;
}

export async function repairPrompt(stage: StageId, input: PromptInput, reply: string, errors: string[]): Promise<string> {
  const extra = fill(await loadPrompt(input.root, "repair"), {
    errors: errors.map((e) => `- ${e}`).join("\n"),
    reply,
    requestId: input.requestId,
  });
  return `${await stagePrompt(stage, input)}${extra}`;
}
