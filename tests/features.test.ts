import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { readDraft, saveDraft } from "../src/server/drafts.ts";
import { renderDraft } from "../src/server/render.ts";
import { createSampleDraft } from "../src/server/sample.ts";
import { initWorkspace } from "../src/server/workspace.ts";

let root: string;
let app: ReturnType<typeof createApp>;
let png: Buffer;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "karouser-"));
  await initWorkspace(root);
  app = createApp(root);
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 400, height: 300 } });
  png = await page.screenshot();
  await browser.close();
});
afterAll(() => rm(root, { recursive: true, force: true }));

async function call(method: string, url: string, body?: unknown) {
  const response = await app.request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: (await response.json()) as any };
}

async function upload(bytes: Uint8Array<ArrayBuffer>, description: string, name = "photo.png") {
  const form = new FormData();
  form.set("file", new File([bytes], name));
  form.set("description", description);
  form.set("tags", "product, hero");
  const response = await app.request("/api/assets", { method: "POST", body: form });
  return { status: response.status, body: (await response.json()) as any };
}

const render = (id: string) => renderDraft(root, id, (request) => app.fetch(request));

/** A sample draft that has passed the earlier stages, so stage 4 is open. */
async function carouselDraft() {
  const draft = await createSampleDraft(root, "1080x1350");
  const at = new Date().toISOString();
  const brief = { objective: "o", audience: "a", keyMessage: "k", outline: [], cta: "c", visualDirection: "", captionAngle: "", assetRequests: [] };
  await saveDraft(root, { ...draft, brief: { data: brief, acceptedAt: at, stale: false }, research: { data: { findings: [], gaps: [] }, acceptedAt: at, stale: false } });
  return readDraft(root, draft.id);
}

describe("settings", () => {
  it("saves company and brand from the web and puts them in prompts", async () => {
    const saved = await call("PUT", "/api/settings", {
      company: "We sell coffee",
      copywriting: "Address the reader as kamu",
      guide: "Warm and plain",
      brand: {
        handle: "@kopi",
        palette: [{ name: "Night", hex: "#000000" }, { name: "Snow", hex: "#ffffff" }, ...["a", "b", "c", "d", "e"].map((n) => ({ name: n, hex: "#ff0000" }))],
        roles: { background: "Night", text: "Snow", accent: "a", accentText: "Night" },
        fonts: { heading: "Inter", body: "Inter" },
      },
    });
    expect(saved.status).toBe(200);
    const draft = await createSampleDraft(root, "1080x1350");
    const { body } = await call("POST", `/api/drafts/${draft.id}/stages/expansion/prompt`, {});
    for (const text of ["We sell coffee", "Address the reader as kamu", "Warm and plain"]) expect(body.prompt).toContain(text);
    const page = await (await app.request(`/render/${draft.id}/1`)).text();
    expect(page).toContain("--color-background:#000000");
    expect(page).toContain("@kopi");
  });

  it("never overwrites an invalid file", async () => {
    const file = path.join(root, "brand/brand.json");
    const before = await readFile(file, "utf8");
    await writeFile(file, "{ broken");
    const result = await call("PUT", "/api/settings", { brand: { handle: "x" } });
    expect(result.status).toBe(422);
    expect(await readFile(file, "utf8")).toBe("{ broken");
    await writeFile(file, before);
  });

  it("gives new cards ids and archives removed ones that a draft uses", async () => {
    const draft = await createSampleDraft(root, "1080x1350");
    await saveDraft(root, { ...draft, decisions: { hook: "mistake" } });
    const { cards } = (await call("GET", "/api/settings")).body;
    const next = cards.map((g: any) => {
      if (g.id === "pillar") return { ...g, options: [{ id: "", name: "Brew tips", description: "" }] };
      if (g.id === "hook") return { ...g, options: g.options.filter((o: any) => !["mistake", "story"].includes(o.id)) };
      return g;
    });
    const saved = (await call("PUT", "/api/settings", { cards: next })).body.cards;
    expect(saved.find((g: any) => g.id === "pillar").options[0].id).toBe("brew-tips");
    const hooks = saved.find((g: any) => g.id === "hook").options;
    expect(hooks.find((o: any) => o.id === "mistake").archived).toBe(true);
    expect(hooks.find((o: any) => o.id === "story")).toBeUndefined();
  });
});

describe("assets", () => {
  it("needs a description and checks the content, not the name", async () => {
    expect((await upload(new Uint8Array(png), "")).status).toBe(422);
    const fake = await upload(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"), "logo", "logo.png");
    expect(fake.status).toBe(422);
    expect(await readdir(path.join(root, "assets/files"))).toEqual([]);
  });

  it("is described to the AI, shown on a slide and kept while used", async () => {
    const { body: asset } = await upload(new Uint8Array(png), "A bag of beans on a table", "../../evil name.png");
    expect(asset).toMatchObject({ id: "a-1", file: "a-1.png", width: 400, height: 300, tags: ["product", "hero"] });

    const draft = await carouselDraft();
    const base = `/api/drafts/${draft.id}/stages/build`;
    const { body } = await call("POST", `${base}/prompt`, {});
    expect(body.prompt).toContain("a-1 | any | A bag of beans on a table | 400x300");
    expect(body.prompt).not.toContain("a-1.png");

    const reply = `Here is the draft. I could not recreate the photo.\n\`\`\`xml\n<karouser kind="carousel" version="1">
      <slides><slide template="cover" asset="a-1"><headline>Hi</headline></slide>
      <slide template="text" asset="a-99"><body>There</body></slide></slides>
      <notes>Colors cannot be changed here.</notes></karouser>\n\`\`\``;
    const parsed = (await call("POST", `${base}/parse`, { text: reply })).body;
    expect(parsed.data.slides.map((s: any) => s.assetId)).toEqual(["a-1", undefined]);
    expect(parsed.warnings.join()).toContain("a-99");
    expect(parsed.notes).toBe("Here is the draft. I could not recreate the photo.\n\nColors cannot be changed here.");

    const accepted = await call("PUT", base, { data: parsed.data, decisions: {}, baseUpdatedAt: draft.updatedAt, notes: parsed.notes });
    expect(accepted.body.notes.build).toBe(parsed.notes);
    await render(draft.id);

    expect((await call("DELETE", "/api/assets/a-1")).body).toEqual({ archived: true });
    await render(draft.id);
  });

  it("deletes an unused asset and its file", async () => {
    const { body: asset } = await upload(new Uint8Array(png), "Unused");
    expect((await call("DELETE", `/api/assets/${asset.id}`)).body).toEqual({ archived: false });
    expect(await readdir(path.join(root, "assets/files"))).not.toContain(asset.file);
  });

  it("stops the export when a picture and long text do not fit", async () => {
    const { body: asset } = await upload(new Uint8Array(png), "Tall layout test");
    const draft = await createSampleDraft(root, "1080x1080");
    const body = Array(14).fill("baris teks").join("\n");
    await saveDraft(root, { ...draft, slides: [{ id: "s1", template: "text", fields: { body }, assetId: asset.id }] });
    await expect(render(draft.id)).rejects.toThrow(/does not fit/);
  });
});

describe("revision", () => {
  it("names exactly what was pointed at", async () => {
    const draft = await carouselDraft();
    const url = `/api/drafts/${draft.id}/stages/build/prompt`;
    const { body } = await call("POST", url, {
      changes: [{ slide: 1, element: "headline", note: "shorter" }, { slide: 2, note: "warmer" }, { note: "more direct" }],
    });
    expect(body.prompt).toContain('- Element id s1.headline (slide 1, headline containing "5 kesalahan');
    expect(body.prompt).toContain("- Slide 2 (text): warmer");
    expect(body.prompt).toContain("- The carousel as a whole: more direct");
    expect(body.prompt).toContain("<karouser kind=\"carousel\"");
  });
});

describe("zip", () => {
  it("holds the slides, caption and decisions, only while they are current", async () => {
    const draft = await createSampleDraft(root, "1080x1350");
    const url = `/api/drafts/${draft.id}/zip`;
    expect((await app.request(url)).status).toBe(409);
    await render(draft.id);
    const bytes = Buffer.from(await (await app.request(url)).arrayBuffer()).toString("latin1");
    for (const name of ["01.png", "02.png", "caption.md", "decisions.md"]) expect(bytes).toContain(name);
  });
});

describe("AI help for the setup and the cards", () => {
  const reply = (kind: string, id: string, body: string) => `<karouser kind="${kind}" version="1" request_id="${id}">${body}</karouser>`;
  const idOf = (prompt: string) => /request_id="(r-[0-9a-f]+)"/.exec(prompt)![1]!;

  it("revises the setup from what is saved", async () => {
    await call("PUT", "/api/settings", { company: "We sell coffee\nand beans" });
    const { body } = await call("POST", "/api/setup/revise-prompt", { comment: "We sell tea too" });
    expect(body.prompt).toContain("We sell coffee\nand beans");
    expect(body.prompt).toContain("We sell tea too");
    const parsed = await call("POST", "/api/setup/parse", { text: reply("setup", idOf(body.prompt), "<company><![CDATA[Coffee\nand tea]]></company>") });
    expect(parsed.body.warnings).toEqual([]);
    expect(parsed.body.setup.company).toBe("Coffee\nand tea");
  });

  it("fills and edits decision cards, keeping what the reply does not mention", async () => {
    const { body } = await call("POST", "/api/cards/prompt", { comment: "Add a tone card" });
    expect(body.prompt).toContain("Add a tone card");
    const before = (await call("GET", "/api/settings")).body.cards;
    const text = reply("cards", idOf(body.prompt), '<card name="Tone"><choice name="Playful"><![CDATA[light topics]]></choice></card>');
    const parsed = await call("POST", "/api/cards/parse", { text });
    expect(parsed.body.changes).toHaveLength(2);
    expect((await call("GET", "/api/settings")).body.cards).toEqual(before);
    const saved = (await call("PUT", "/api/settings", { cards: parsed.body.cards })).body.cards;
    expect(saved).toHaveLength(before.length + 1);
    expect(saved.at(-1)).toMatchObject({ id: "tone", options: [{ id: "playful", description: "light topics" }] });
    const removed = await call("POST", "/api/cards/parse", { text: reply("cards", idOf(body.prompt), '<card id="tone" remove="true"/>') });
    expect(removed.body.cards).toHaveLength(before.length);
  });
});
