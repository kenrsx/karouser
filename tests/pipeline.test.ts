import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/server/app.ts";
import { createDraft, readDraft } from "../src/server/drafts.ts";
import { fill } from "../src/server/prompts.ts";
import { initWorkspace } from "../src/server/workspace.ts";
import { STAGES, type StageId } from "../src/shared/stages.ts";

let root: string;
let app: ReturnType<typeof createApp>;
beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "karouser-"));
  await initWorkspace(root);
  app = createApp(root);
});
afterAll(() => rm(root, { recursive: true, force: true }));

async function call(method: string, url: string, body?: unknown) {
  const response = await app.request(url, { method, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: response.status, body: (await response.json()) as any };
}

const sample = (stage: StageId) => readFile(new URL(`../examples/replies/${stage}.txt`, import.meta.url), "utf8");
const newDraft = () => createDraft(root, { title: "Hook", idea: "Hook mistakes", size: "1080x1350", language: "Indonesian" });

/** Copy prompt, paste the sample reply with its request id, accept the preview. */
async function runStage(id: string, stage: StageId) {
  const base = `/api/drafts/${id}/stages/${stage}`;
  const { body } = await call("POST", `${base}/prompt`, {});
  const requestId = /request_id="(r-[0-9a-f]+)"/.exec(body.prompt)![1]!;
  const parsed = (await call("POST", `${base}/parse`, { text: (await sample(stage)).replace("r-sample", requestId) })).body;
  expect(parsed).toMatchObject({ ok: true });
  expect(parsed.requestWarning).toBeUndefined();
  const draft = await readDraft(root, id);
  const accepted = await call("PUT", base, {
    data: parsed.data,
    decisions: { ...draft.decisions, ...parsed.decisions },
    baseUpdatedAt: draft.updatedAt,
  });
  expect(accepted.status).toBe(200);
  return body.prompt as string;
}

describe("the four stages", () => {
  it("goes from idea to PNGs with sample replies", async () => {
    const { id } = await newDraft();
    const prompts: string[] = [];
    for (const stage of STAGES) prompts.push(await runStage(id, stage));
    for (const prompt of prompts) expect(prompt).not.toMatch(/\{\{\w+\}\}/);
    expect(prompts[1]).toContain("Berapa lama orang menilai");
    expect(prompts[2]).toContain("Contoh temuan tanpa sumber");
    // Stage 4 gets only the findings the brief refers to.
    expect(prompts[3]).toContain("memutuskan dalam hitungan detik");
    expect(prompts[3]).not.toContain("Contoh temuan tanpa sumber");

    expect((await call("POST", `/api/drafts/${id}/render`)).body.files).toHaveLength(3);
    const draft = await readDraft(root, id);
    expect(draft).toMatchObject({ status: "draft", decisions: { hook: "question", cta: "save" } });
    expect(await readFile(path.join(root, "drafts", id, "decisions.md"), "utf8")).toContain("Call to action: Save");
  });

  it("does not allow skipping a stage", async () => {
    const { id } = await newDraft();
    expect((await call("POST", `/api/drafts/${id}/stages/brief/prompt`, {})).status).toBe(409);
  });

  it("marks later stages out of date and keeps their content", async () => {
    const { id } = await newDraft();
    for (const stage of STAGES) await runStage(id, stage);

    // Ticking "checked" leaves later stages alone.
    let draft = await readDraft(root, id);
    const findings = draft.research!.data.findings.map((f) => ({ ...f, checked: true }));
    const accept = (stage: StageId, data: unknown) =>
      call("PUT", `/api/drafts/${id}/stages/${stage}`, { data, decisions: draft.decisions, baseUpdatedAt: draft.updatedAt });
    await accept("research", { ...draft.research!.data, findings });
    draft = await readDraft(root, id);
    expect([draft.brief!.stale, draft.slidesStale]).toEqual([false, false]);

    await accept("expansion", { ...draft.expansion!.data, angle: "A new angle" });
    draft = await readDraft(root, id);
    expect([draft.expansion!.stale, draft.research!.stale, draft.brief!.stale, draft.slidesStale]).toEqual([
      false,
      true,
      true,
      true,
    ]);
    expect(draft.slides).toHaveLength(3);

    await call("PUT", `/api/drafts/${id}`, { title: "Hook", idea: "Changed", language: "Indonesian", baseUpdatedAt: draft.updatedAt });
    expect((await readDraft(root, id)).expansion!.stale).toBe(true);
  });

  it("refuses to save over a draft that changed meanwhile", async () => {
    const { id } = await newDraft();
    const result = await call("PUT", `/api/drafts/${id}`, {
      title: "x",
      idea: "y",
      language: "English",
      baseUpdatedAt: "2000-01-01T00:00:00.000Z",
    });
    expect(result.status).toBe(409);
  });

  it("explains a rejected accept in plain words and drops blank hashtags", async () => {
    const { id } = await newDraft();
    for (const stage of STAGES) await runStage(id, stage);
    let draft = await readDraft(root, id);
    const accept = (stage: StageId, data: unknown) =>
      call("PUT", `/api/drafts/${id}/stages/${stage}`, { data, decisions: draft.decisions, baseUpdatedAt: draft.updatedAt });

    const rejected = await accept("expansion", { ...draft.expansion!.data, angle: "" });
    expect(rejected).toEqual({ status: 422, body: { error: "angle: Required" } });

    const { slides, caption } = draft;
    await accept("build", { slides, caption, hashtags: ["a", "", "b", ""] });
    draft = await readDraft(root, id);
    expect(draft.hashtags).toEqual(["a", "b"]);
  });

  it("keeps a broken reply, changes nothing and builds a repair prompt", async () => {
    const { id } = await newDraft();
    const base = `/api/drafts/${id}/stages/expansion`;
    await call("POST", `${base}/prompt`, {});
    const before = await readDraft(root, id);
    const broken = `<karouser kind="expansion"><angle>x</angel></karouser>`;
    const { body } = await call("POST", `${base}/parse`, { text: broken });
    expect(body.ok).toBe(false);
    expect(await readDraft(root, id)).toEqual(before);

    const repair = (await call("POST", `${base}/repair`, { reply: broken, errors: body.errors })).body.prompt;
    expect(repair).toContain(broken);
    expect(repair).toContain(body.errors[0]);
    expect(repair).toContain("Hook mistakes");

    const log = path.join(root, "drafts", id, "log");
    const replies = (await readdir(log)).filter((name) => name.endsWith("reply.txt"));
    expect(await readFile(path.join(log, replies[0]!), "utf8")).toBe(broken);
  });

  it("warns about a reply to another prompt", async () => {
    const { id } = await newDraft();
    const base = `/api/drafts/${id}/stages/expansion`;
    await call("POST", `${base}/prompt`, {});
    const { body } = await call("POST", `${base}/parse`, { text: await sample("expansion") });
    expect(body.requestWarning).toMatch(/another prompt/);
  });
});

it("does not expand placeholders typed by the user", () => {
  expect(fill("{{a}}", { a: "{{b}}" })).toBe("{{b}}");
});
