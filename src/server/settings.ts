import { readFile, rm } from "node:fs/promises";
import { z } from "zod";
import {
  type Brand,
  brandSchema,
  BUNDLED_FONTS,
  type CardGroup,
  cardsSchema,
  COLOR_ROLES,
  configSchema,
} from "../shared/schemas.ts";
import { listDrafts, slugify } from "./drafts.ts";
import { ConflictError } from "./errors.ts";
import { inside, readJson, writeAtomic, writeJson } from "./files.ts";
import { addGoogleFont } from "./fonts.ts";
import { inspectLogo, MIME, UploadError } from "./images.ts";
import { withLock } from "./lock.ts";
import { fill, loadPrompt } from "./prompts.ts";
import { readReply } from "./replies.ts";
import { readBrand, readConfig } from "./workspace.ts";

export const readCards = (root: string) => readJson(inside(root, "cards/cards.json"), cardsSchema);

// Starter text written by earlier versions; it is not something the user said.
const PLACEHOLDERS = ["# Company\n\nWhat you do, your audience, offers and tone.\n", "# Voice and visual rules\n"];

export async function readText(file: string): Promise<string> {
  const text = await readFile(file, "utf8").catch((error) => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  return PLACEHOLDERS.includes(text) ? "" : text;
}

const TEXT_FILES = { company: "company.md", guide: "brand/guide.md", copywriting: "brand/copywriting.md" } as const;

export async function readTexts(root: string) {
  return {
    company: await readText(inside(root, TEXT_FILES.company)),
    guide: await readText(inside(root, TEXT_FILES.guide)),
    copywriting: await readText(inside(root, TEXT_FILES.copywriting)),
  };
}

export async function readSettings(root: string) {
  return {
    config: await readConfig(root),
    brand: await readBrand(root),
    cards: await readCards(root),
    goals: await readText(inside(root, "plans/goals.md")),
    ...(await readTexts(root)),
  };
}

const text = z.string().max(20_000);
export const settingsPatch = z.object({
  company: text.optional(),
  guide: text.optional(),
  copywriting: text.optional(),
  // Fonts files and the logo have their own uploads; this is what a form can change.
  brand: z
    .object({
      handle: z.string().max(60),
      palette: z.array(z.object({ name: z.string(), hex: z.string() })).max(500),
      roles: z.object({ background: z.string(), text: z.string(), accent: z.string(), accentText: z.string() }),
      fonts: z.object({ heading: z.string(), body: z.string() }),
    })
    .partial()
    .optional(),
  general: z
    .object({
      language: configSchema.shape.language.unwrap(),
      defaultSize: configSchema.shape.defaultSize.unwrap(),
      limits: configSchema.shape.limits.unwrap(),
      insights: configSchema.shape.insights.unwrap(),
    })
    .partial()
    .optional(),
  cards: cardsSchema.optional(),
  goals: text.optional(),
});
export type SettingsPatch = z.infer<typeof settingsPatch>;

const unique = (wanted: string, taken: Set<string>) => {
  let id = wanted;
  for (let n = 2; taken.has(id); n++) id = `${wanted}-${n}`;
  taken.add(id);
  return id;
};

/** Gives new cards an id, and brings back (archived) anything removed that a post still refers to. */
function mergeCards(next: CardGroup[], current: CardGroup[], used: (group: string, option?: string) => boolean): CardGroup[] {
  const groupIds = new Set([...next, ...current].map((g) => g.id).filter(Boolean));
  const merged = next.map((group) => {
    const id = group.id || unique(slugify(group.name), groupIds);
    const before = current.find((g) => g.id === id)?.options ?? [];
    const optionIds = new Set([...group.options, ...before].map((o) => o.id).filter(Boolean));
    const options = group.options.map((o) => ({ ...o, id: o.id || unique(slugify(o.name), optionIds) }));
    const removed = before.filter((o) => !options.some((n) => n.id === o.id) && used(id, o.id));
    return { ...group, id, options: [...options, ...removed.map((o) => ({ ...o, archived: true }))] };
  });
  const removedGroups = current.filter((g) => !merged.some((n) => n.id === g.id) && used(g.id));
  return [...merged, ...removedGroups.map((g) => ({ ...g, archived: true }))];
}

/** Writes only the sections given. A file that is currently invalid is reported, never overwritten. */
export function saveSettings(root: string, patch: SettingsPatch): Promise<void> {
  return withLock(inside(root, "config.json"), async () => {
    // Validate everything that can fail before writing anything.
    let brand: Brand | undefined;
    if (patch.brand) {
      brand = brandSchema.parse({ ...(await readBrand(root)), ...patch.brand });
      for (const family of [brand.fonts.heading, brand.fonts.body]) {
        const known = (BUNDLED_FONTS as readonly string[]).includes(family) || brand.fontLibrary.some((f) => f.family === family);
        if (!known) throw new ConflictError(`Add the font "${family}" first`);
      }
    }
    for (const key of ["company", "guide", "copywriting"] as const) {
      const value = patch[key];
      if (value !== undefined) await writeAtomic(inside(root, TEXT_FILES[key]), value);
    }
    if (patch.goals !== undefined) await writeAtomic(inside(root, "plans/goals.md"), patch.goals);
    if (brand) await writeJson(inside(root, "brand/brand.json"), brand);
    if (patch.general) {
      await writeJson(inside(root, "config.json"), configSchema.parse({ ...(await readConfig(root)), ...patch.general }));
    }
    if (patch.cards) {
      const { drafts, problems } = await listDrafts(root);
      const used = (group: string, option?: string) =>
        problems.length > 0 ||
        drafts.some((d) => (option ? d.decisions[group] === option : d.decisions[group] !== undefined));
      await writeJson(inside(root, "cards/cards.json"), mergeCards(patch.cards, await readCards(root), used));
    }
  });
}

export async function saveLogo(root: string, bytes: Uint8Array | null): Promise<Brand> {
  const file = inside(root, "brand/brand.json");
  return withLock(file, async () => {
    const brand = await readBrand(root);
    const logo = bytes ? `logo.${inspectLogo(bytes)}` : "";
    if (bytes) await writeAtomic(inside(root, "brand/files", logo), bytes);
    if (brand.logo && brand.logo !== logo) await rm(inside(root, "brand/files", brand.logo), { force: true });
    const next = { ...brand, logo };
    await writeJson(file, next);
    return next;
  });
}

export async function readBrandFile(root: string, name: string) {
  const brand = await readBrand(root);
  // Only files the brand actually refers to are served.
  const known = [brand.logo, ...brand.fontLibrary.flatMap((f) => f.faces.map((face) => face.file))];
  if (!name || !known.includes(name)) throw new UploadError("No such brand file");
  const bytes = new Uint8Array(await readFile(inside(root, "brand/files", name)));
  return { bytes, type: MIME[name.split(".").pop() as keyof typeof MIME] };
}

// ---- setup interview ----

export async function setupPrompt(root: string, requestId: string): Promise<string> {
  return fill(await loadPrompt(root, "setup"), { requestId, language: (await readConfig(root)).language });
}

export type Setup = {
  company: string;
  guide: string;
  copywriting: string;
  handle: string;
  language: string;
  colors: { name: string; hex: string; role?: string }[];
  headingFont: string;
  bodyFont: string;
  pillars: { name: string; description: string }[];
};

export function parseSetup(pasted: string): { setup: Setup; notes: string; requestId: string } {
  const { value, notes, requestId } = readReply("setup", pasted);
  return {
    notes,
    requestId,
    setup: {
      company: value.company,
      guide: value.guide,
      copywriting: value.copywriting,
      handle: value.handle,
      language: value.language,
      colors: value.color
        .filter((c) => /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c["@hex"]))
        .map((c) => ({ name: c["@name"].trim(), hex: c["@hex"], role: c["@role"] })),
      headingFont: value.heading_font.trim(),
      bodyFont: value.body_font.trim(),
      pillars: value.pillar.map((p) =>
        typeof p === "string" ? { name: p, description: "" } : { name: p["@name"], description: p["#text"] },
      ),
    },
  };
}

export const setupSchema = z.object({
  company: text,
  guide: text,
  copywriting: text,
  handle: z.string().max(60),
  language: z.string().max(60),
  colors: z.array(z.object({ name: z.string(), hex: z.string(), role: z.string().optional() })).max(500),
  headingFont: z.string().max(60),
  bodyFont: z.string().max(60),
  pillars: z.array(z.object({ name: z.string().max(80), description: z.string().max(500) })).max(50),
});

/** Saves what the interview produced. Empty answers leave the current value alone. */
export async function applySetup(root: string, setup: Setup): Promise<{ warnings: string[] }> {
  const warnings: string[] = [];
  let brand = await readBrand(root);

  const fonts = { ...brand.fonts };
  for (const [key, family] of [["heading", setup.headingFont], ["body", setup.bodyFont]] as const) {
    if (!family) continue;
    try {
      const known = (BUNDLED_FONTS as readonly string[]).includes(family) || brand.fontLibrary.some((f) => f.family === family);
      if (!known) brand = await addGoogleFont(root, family);
      fonts[key] = family;
    } catch (error) {
      warnings.push(`Font "${family}" was not added: ${(error as Error).message}`);
    }
  }

  let { palette, roles } = brand;
  if (setup.colors.length) {
    palette = [...new Map(setup.colors.map((c) => [c.name, { name: c.name, hex: c.hex }])).values()];
    roles = { ...roles };
    for (const [index, role] of COLOR_ROLES.entries()) {
      const chosen = setup.colors.find((c) => c.role === role)?.name;
      const kept = palette.some((c) => c.name === roles[role]) ? roles[role] : undefined;
      roles[role] = chosen ?? kept ?? palette[Math.min(index, palette.length - 1)]!.name;
    }
  }

  let cards: CardGroup[] | undefined;
  if (setup.pillars.length) {
    cards = await readCards(root);
    const pillar = cards.find((g) => g.id === "pillar");
    const fresh = setup.pillars.filter((p) => !pillar?.options.some((o) => o.name.toLowerCase() === p.name.toLowerCase()));
    if (pillar) pillar.options.push(...fresh.map((p) => ({ id: "", ...p })));
  }

  await saveSettings(root, {
    company: setup.company || undefined,
    guide: setup.guide || undefined,
    copywriting: setup.copywriting || undefined,
    brand: { handle: setup.handle || brand.handle, palette, roles, fonts },
    general: setup.language ? { language: setup.language } : undefined,
    cards,
  });
  return { warnings };
}


// ---- revising the setup ----

/** What is saved now, as text for a prompt. */
async function currentSetup(root: string): Promise<string> {
  const [texts, brand, cards, config] = await Promise.all([readTexts(root), readBrand(root), readCards(root), readConfig(root)]);
  const colors = brand.palette.map((color) => {
    const role = COLOR_ROLES.find((r) => brand.roles[r] === color.name);
    return `- ${color.name} ${color.hex}${role ? ` (role: ${role})` : ""}`;
  });
  const pillars = cards
    .find((g) => g.id === "pillar")
    ?.options.filter((o) => !o.archived)
    .map((o) => `- ${o.name}${o.description ? `: ${o.description}` : ""}`);
  return [
    ["Company", texts.company],
    ["Voice and visual guide", texts.guide],
    ["Copywriting rules", texts.copywriting],
    ["Handle", brand.handle],
    ["Content language", config.language],
    ["Colors", colors.join("\n")],
    ["Heading font", brand.fonts.heading],
    ["Body font", brand.fonts.body],
    ["Content pillars", pillars?.join("\n")],
  ]
    .map(([title, value]) => `### ${title}\n${value?.trim() || "(empty)"}`)
    .join("\n\n");
}

export async function revisePrompt(root: string, requestId: string, comment: string): Promise<string> {
  return fill(await loadPrompt(root, "setup-revise"), {
    requestId,
    language: (await readConfig(root)).language,
    current: await currentSetup(root),
    comment: comment.trim() || "(nothing written yet: ask me what to change)",
  });
}

// ---- decision cards ----

export async function cardsPrompt(root: string, requestId: string, comment: string): Promise<string> {
  const cards = (await readCards(root))
    .filter((g) => !g.archived)
    .map((g) => ({ ...g, options: g.options.filter((o) => !o.archived) }));
  const current = cards.map((g) =>
    [
      `### ${g.name} (id="${g.id}")${g.description ? `\n${g.description}` : ""}`,
      ...g.options.map((o) => `- ${o.name} (id="${o.id}")${o.description ? `: ${o.description}` : ""}`),
    ].join("\n"),
  );
  const texts = await readTexts(root);
  return fill(await loadPrompt(root, "cards"), {
    requestId,
    language: (await readConfig(root)).language,
    company: texts.company.trim() || "(not written yet)",
    copywriting: texts.copywriting.trim() || "(not written yet)",
    cards: current.join("\n\n") || "(none yet)",
    comment: comment.trim() || "(nothing written: ask me what I want)",
  });
}

type Entry = { id: string; name: string; description: string; archived?: boolean };
type Change = { "@id": string; "@name": string; "@remove"?: string };

const findEntry = (list: Entry[], change: Change) => {
  const name = change["@name"].trim().toLowerCase();
  const byId = list.findIndex((e) => e.id !== "" && e.id === change["@id"]);
  return byId >= 0 ? byId : list.findIndex((e) => e.name.toLowerCase() === name);
};

/** Applies one reply entry to a list. Returns the entry to work further on, if it stays. */
function applyEntry<T extends Entry>(list: T[], change: Change, description: string, create: () => T, label: string, log: string[]): T | undefined {
  const at = findEntry(list, change);
  const old = list[at];
  const name = change["@name"].trim();
  if (change["@remove"] === "true") {
    if (old) {
      list.splice(at, 1);
      log.push(`Remove ${label} "${old.name}"`);
    }
    return undefined;
  }
  if (!old) {
    if (!name) return undefined;
    const entry = { ...create(), name, description: description.trim() };
    list.push(entry);
    log.push(`Add ${label} "${name}"`);
    return entry;
  }
  const next = { ...old, name: name || old.name, description: description.trim() || old.description, archived: false };
  if (next.name !== old.name) log.push(`Rename ${label} "${old.name}" to "${next.name}"`);
  if (next.description !== old.description) log.push(`Change the description of ${label} "${next.name}"`);
  if (old.archived) log.push(`Restore ${label} "${next.name}"`);
  list[at] = next;
  return next;
}

/** Reads a cards reply into the full list it would give. Nothing is saved; cards it does not mention stay. */
export async function parseCards(root: string, pasted: string) {
  const { value, notes, requestId } = readReply("cards", pasted);
  const cards = structuredClone(await readCards(root));
  const changes: string[] = [];
  for (const change of value.card) {
    // "pillar" is the id the content plan looks for, so it survives being recreated.
    const create = (): CardGroup => ({ id: change["@id"] === "pillar" ? "pillar" : "", name: "", description: "", options: [] });
    const card = applyEntry(cards, change, change.description, create, "card", changes);
    if (!card) continue;
    card.options = [...card.options];
    for (const choice of change.choice) {
      applyEntry(card.options, choice, choice["#text"], () => ({ id: "", name: "", description: "" }), `choice in ${card.name}:`, changes);
    }
  }
  return { cards, changes, notes, requestId };
}
