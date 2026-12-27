import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { Readable } from "node:stream";
import { type Context, Hono } from "hono";
import { stream } from "hono/streaming";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import {
  accountSchema,
  describeIssues,
  draftShape,
  formatSchema,
  platformSchema,
  publicationsSchema,
  reportSchema,
  sizeSchema,
  viewsSchema,
} from "../shared/schemas.ts";
import { carouselSchema, stageSchema } from "../shared/stages.ts";
import { AiError, aiPatch, askAi, readAi, removeAi, saveAi } from "./ai.ts";
import { BackupError, backupFile, exportCompany, importCompany, inspectBackup, listBackups, withUpload } from "./backup.ts";
import { addAsset, readAssetFile, readAssets, removeAsset, updateAsset } from "./assets.ts";
import { companyDir, createCompany, listCompanies, migrateWorkspace, needsMigration, suggestName, updateCompany } from "./companies.ts";
import { addDraftImage, answerRequest, readDraftImage, removeDraftImage } from "./draft-images.ts";
import { createDraft, draftDir, duplicateDraft, NotFoundError, readDraft, restoreDraft, trashDraft } from "./drafts.ts";
import { ConflictError } from "./errors.ts";
import { DEFAULT_WORKSPACE, exportFolder, type FolderAction, inspectFolder, listFolders, type Location, readyExportFolder, setExportFolder } from "./location.ts";
import { stageMarkdown } from "./exports.ts";
import { InvalidFileError } from "./files.ts";
import { addFontFile, addGoogleFont, readBundledFont } from "./fonts.ts";
import { editHtml, editTargets } from "./html-slide.ts";
import { MAX_UPLOAD_BYTES, UploadError } from "./images.ts";
import {
  acceptStage,
  createPrompt,
  createRepairPrompt,
  latestRequestId,
  log,
  newRequestId,
  OTHER_PROMPT,
  previewReply,
  repurpose,
  setStatus,
  updateDetails,
} from "./pipeline.ts";
import { listPrompts, PROMPT_NAMES, PromptError, savePrompt } from "./prompts.ts";
import * as publishing from "./publishing.ts";
import { renderDraft } from "./render.ts";
import { toXml } from "./replies.ts";
import { createSampleDraft } from "./sample.ts";
import {
  applySetup,
  cardsPrompt,
  parseCards,
  parseSetup,
  readBrandFile,
  readSettings,
  revisePrompt,
  saveLogo,
  saveSettings,
  settingsPatch,
  setupPrompt,
  setupSchema,
} from "./settings.ts";
import { inspectSlides } from "./render.ts";
import { readSkills, saveSkills, skillsSchema } from "./skills.ts";
import { generateImage, loadTools, readTools, researchTools, saveTools, ToolError, toolPatch } from "./tools.ts";
import { slideCsp, SlideError, slidePage } from "./slide-page.tsx";
import { readBrand, readConfig, initWorkspace } from "./workspace.ts";
import { ReplyError } from "./xml.ts";
import { draftZip } from "./zip.ts";
import { stageData } from "../shared/stages.ts";

const text = z.string().max(500_000);
const title = z.string().trim().min(1, "Required").max(200);
const newPost = z.object({
  title,
  idea: text.default(""),
  size: sizeSchema.optional(),
  language: z.string().trim().max(60).optional(),
  format: formatSchema.optional(),
  platform: platformSchema.optional(),
  scheduledFor: z.iso.date().optional(),
});
const details = z.object({
  title: title.optional(),
  idea: text.optional(),
  language: z.string().trim().min(1).max(60).optional(),
  format: formatSchema.nullable().optional(),
  platform: platformSchema.nullable().optional(),
  size: sizeSchema.optional(),
  scheduledFor: z.iso.date().nullable().optional(),
  decisions: draftShape.decisions.optional(),
  baseUpdatedAt: z.string().optional(),
});
const acceptBody = z.object({
  data: z.unknown(),
  decisions: draftShape.decisions,
  baseUpdatedAt: z.string(),
  notes: z.string().max(5000).optional(),
});
const promptBody = z.object({
  note: text.optional(),
  changes: z
    .array(
      z.object({
        slide: z.number().int().positive().optional(),
        element: z.string().max(80).optional(),
        part: z.number().int().positive().optional(),
        note: z.string().trim().min(1).max(2000),
      }),
    )
    .max(100)
    .optional(),
});
const assetDetails = z.object({
  description: z.string().trim().min(1, "Describe the image: the AI only sees this description").max(500),
  tags: z.array(z.string().trim().min(1).max(40)).max(20),
  archived: z.boolean().optional(),
});
const pasted = z.object({ text });

const limit = bodyLimit({
  maxSize: MAX_UPLOAD_BYTES + 100_000,
  onError: (c) => c.json({ error: "The file is larger than 10 MB" }, 413),
});

async function upload(c: Context) {
  const form = await c.req.parseBody();
  if (!(form.file instanceof File)) throw new UploadError("Choose a file");
  return { form, bytes: new Uint8Array(await form.file.arrayBuffer()) };
}

const file = (c: Context, { bytes, type }: { bytes: Uint8Array<ArrayBuffer>; type: string }) =>
  c.body(bytes, 200, {
    "Content-Type": type,
    "X-Content-Type-Options": "nosniff",
    // An SVG opened on its own must never run anything.
    ...(type === "image/svg+xml" ? { "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox" } : {}),
    // An SVG opened on its own must not run anything.
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
  });

function handleError(error: Error, c: Context) {
  if (error instanceof UploadError || error instanceof PromptError || error instanceof AiError || error instanceof ToolError || error instanceof BackupError) return c.json({ error: error.message }, 422);
  if (error instanceof ConflictError) return c.json({ error: error.message }, 409);
  if (error instanceof ReplyError) return c.json({ error: error.message, errors: error.errors }, 422);
  if (error instanceof SyntaxError) return c.json({ error: "The request is not valid JSON" }, 400);
  if (error instanceof NotFoundError) return c.json({ error: error.message }, 404);
  if (error instanceof z.ZodError) return c.json({ error: describeIssues(error) }, 422);
  if (error instanceof SlideError || error instanceof InvalidFileError) return c.json({ error: error.message }, 422);
  console.error(error);
  return c.json({ error: error.message }, 500);
}

/** Sends spaces while the model writes, so no browser gives up, then the JSON result. */
function slowJson(c: Context, work: (signal: AbortSignal) => Promise<object>) {
  c.header("Content-Type", "application/json");
  return stream(c, async (out) => {
    const abort = new AbortController();
    out.onAbort(() => abort.abort());
    const beat = setInterval(() => void out.write(" "), 10_000);
    const result = await work(abort.signal).catch((error: Error) => ({ error: error.message }));
    clearInterval(beat);
    await out.write(JSON.stringify(result));
  });
}

/** Everything that belongs to one company. `root` is its folder; `base` is its address prefix. */
export function createApp(root: string, base = "", workspace = root) {
  const app = new Hono();
  app.onError(handleError);
  const id = (c: Context) => c.req.param("id")!;
  const json = async <T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> => schema.parse(await c.req.json());
  const render = (draftId: string) => renderDraft(root, draftId, (request) => app.fetch(request), base);

  // ---- settings ----
  app.get("/api/settings", async (c) => c.json(await readSettings(root)));
  app.put("/api/settings", async (c) => {
    await saveSettings(root, await json(c, settingsPatch));
    return c.json(await readSettings(root));
  });
  app.post("/api/logo", limit, async (c) => c.json(await saveLogo(root, (await upload(c)).bytes)));
  app.delete("/api/logo", async (c) => c.json(await saveLogo(root, null)));
  app.post("/api/fonts/google", async (c) => c.json(await addGoogleFont(root, (await json(c, z.object({ family: z.string() }))).family)));
  app.post("/api/fonts/upload", limit, async (c) => {
    const { form, bytes } = await upload(c);
    return c.json(await addFontFile(root, String(form.family ?? ""), bytes));
  });
  app.get("/brand-files/:name", async (c) => file(c, await readBrandFile(root, c.req.param("name"))));

  app.post("/api/setup/prompt", async (c) => {
    const requestId = newRequestId();
    const prompt = await setupPrompt(root, requestId);
    await log(root, `setup-prompt-${requestId}.md`, prompt);
    return c.json({ prompt });
  });
  app.post("/api/setup/parse", async (c) => {
    const body = await json(c, pasted);
    await log(root, "setup-reply.txt", body.text);
    const result = parseSetup(body.text);
    // The interview and the revision answer in the same format, so either prompt may be the one.
    const expected = (await Promise.all(["setup", "setup-revise"].map((s) => latestRequestId(root, s)))).filter(Boolean);
    return c.json({ ...result, warnings: expected.length && !expected.includes(result.requestId) ? [OTHER_PROMPT] : [] });
  });
  app.post("/api/setup/apply", async (c) => c.json(await applySetup(root, await json(c, setupSchema))));

  const commented = z.object({ comment: text });
  for (const [url, name, build] of [
    ["/api/setup/revise-prompt", "setup-revise", revisePrompt],
    ["/api/cards/prompt", "cards", cardsPrompt],
  ] as const) {
    app.post(url, async (c) => {
      const { comment } = await json(c, commented);
      const requestId = newRequestId();
      const prompt = await build(root, requestId, comment);
      await log(root, `${name}-prompt-${requestId}.md`, prompt);
      return c.json({ prompt });
    });
  }
  app.post("/api/cards/parse", async (c) => {
    const body = await json(c, pasted);
    await log(root, "cards-reply.txt", body.text);
    const result = await parseCards(root, body.text);
    const expected = await latestRequestId(root, "cards");
    return c.json({ ...result, warnings: expected && result.requestId !== expected ? [OTHER_PROMPT] : [] });
  });

  app.get("/api/prompts", async (c) => c.json(await listPrompts(root)));
  app.put("/api/prompts/:name", async (c) => {
    const body = await json(c, z.object({ text: text.nullable() }));
    await savePrompt(root, z.enum(PROMPT_NAMES).parse(c.req.param("name")), body.text);
    return c.json(await listPrompts(root));
  });

  // ---- assets ----
  app.get("/api/assets", async (c) => c.json(await readAssets(root)));
  app.post("/api/assets", limit, async (c) => {
    const { form, bytes } = await upload(c);
    const input = assetDetails.parse({
      description: form.description ?? "",
      tags: String(form.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean),
    });
    return c.json(await addAsset(root, bytes, input), 201);
  });
  app.put("/api/assets/:id", async (c) => c.json(await updateAsset(root, id(c), await json(c, assetDetails))));
  app.delete("/api/assets/:id", async (c) => c.json(await removeAsset(root, id(c))));
  app.get("/asset-files/:id", async (c) => file(c, await readAssetFile(root, id(c))));

  // ---- posts ----
  app.get("/api/posts", async (c) => c.json(await publishing.listPosts(root)));
  app.get("/api/drafts/:id", async (c) => c.json(await publishing.readPost(root, id(c))));
  app.post("/api/drafts", async (c) => {
    const body = await json(c, newPost);
    const config = await readConfig(root);
    const draft = await createDraft(root, {
      ...body,
      platform: body.format === "carousel" ? "instagram" : body.platform,
      size: body.size ?? config.defaultSize,
      language: body.language || config.language,
    });
    return c.json(draft, 201);
  });
  app.post("/api/sample", async (c) => c.json(await createSampleDraft(root, (await readConfig(root)).defaultSize), 201));
  app.put("/api/drafts/:id", async (c) => {
    const { baseUpdatedAt, ...patch } = await json(c, details);
    return c.json(await updateDetails(root, id(c), patch, baseUpdatedAt));
  });
  app.delete("/api/drafts/:id", async (c) => {
    await trashDraft(root, id(c));
    return c.json({ ok: true });
  });
  app.post("/api/drafts/:id/restore", async (c) => {
    await restoreDraft(root, id(c));
    return c.json({ ok: true });
  });
  app.post("/api/drafts/:id/duplicate", async (c) => c.json(await duplicateDraft(root, id(c)), 201));
  app.post("/api/drafts/:id/repurpose", async (c) => {
    const { platform } = await json(c, z.object({ platform: platformSchema }));
    return c.json(await repurpose(root, id(c), platform), 201);
  });
  app.put("/api/drafts/:id/status", async (c) => {
    const { status } = await json(c, z.object({ status: z.enum(["draft", "done"]) }));
    return c.json(await setStatus(root, id(c), status));
  });

  // ---- stages ----
  app.post("/api/drafts/:id/stages/:stage/prompt", async (c) => {
    const { note, changes } = await json(c, promptBody);
    const stage = stageSchema.parse(c.req.param("stage"));
    return c.json({ prompt: await createPrompt(root, id(c), stage, { note: note?.trim(), changes }) });
  });
  // The same prompt as the one to copy, sent with the user's own key. Reading and accepting stay as they are.
  app.post("/api/drafts/:id/stages/:stage/generate", async (c) => {
    const { note, changes, repair } = await json(
      c,
      promptBody.extend({ repair: z.object({ reply: text, errors: z.array(text) }).optional() }),
    );
    const stage = stageSchema.parse(c.req.param("stage"));
    const prompt = repair
      ? await createRepairPrompt(root, id(c), stage, repair.reply, repair.errors)
      : await createPrompt(root, id(c), stage, { note: note?.trim(), changes });
    return slowJson(c, async (signal) => {
      if (stage !== "research") return { text: await askAi(workspace, prompt, { signal }) };
      const config = await loadTools(workspace);
      const tools = researchTools(config, prompt, signal);
      const told = tools.length
        ? `${prompt}\n\nYou have the tools ${tools.map((t) => t.name).join(" and ")}. Use them, and give as sources only pages that they returned.`
        : prompt;
      return { text: await askAi(workspace, told, { tools, claudeSearch: config.search.service === "claude", signal }) };
    });
  });
  // Looks at the built slides and, if something is off (or screenshots are on), asks for fixes.
  app.post("/api/drafts/:id/check", async (c) => {
    const { fix } = await json(c, z.object({ fix: z.boolean().default(true) }));
    const { check } = await loadTools(workspace);
    const { problems, shots } = await inspectSlides(root, id(c), (request) => app.fetch(request), base, fix && check.screenshots);
    if (!fix || (!problems.length && !shots.length)) return c.json({ problems, text: null });
    const changes = [
      ...problems,
      ...(shots.length
        ? [{ note: "The attached pictures are the slides in order. Fix only what is visibly wrong: overlapping or clipped text, weak contrast, a picture that cannot be seen, broken or lopsided layout. Keep every slide that looks right." }]
        : []),
    ];
    const prompt = await createPrompt(root, id(c), "build", { changes });
    const images = shots.map((data) => ({ type: "image/jpeg" as const, data }));
    return slowJson(c, async (signal) => ({ problems, text: await askAi(workspace, prompt, { images, signal }) }));
  });
  app.post("/api/drafts/:id/requests/:request/generate", async (c) => {
    const draft = await readDraft(root, id(c));
    const request = draft.brief?.data.assetRequests.find((r) => r.id === c.req.param("request"));
    if (!request) throw new NotFoundError("No such asset request");
    // A logo, photo or screenshot has to be the real thing.
    if (request.type !== "generate" && request.type !== "stock") throw new ConflictError("This one needs your own picture");
    return slowJson(c, async (signal) => {
      const made = await generateImage(workspace, request.prompt || request.what, request.ratio, signal);
      return addDraftImage(root, draft.id, made.bytes, { description: request.what.slice(0, 500), source: `Generated by ${made.model}`, requestId: request.id });
    });
  });
  app.get("/api/skills", async (c) => c.json(await readSkills(root)));
  app.put("/api/skills", async (c) => c.json(await saveSkills(root, await json(c, skillsSchema))));
  app.post("/api/drafts/:id/stages/:stage/repair", async (c) => {
    const body = await json(c, z.object({ reply: text, errors: z.array(text) }));
    const stage = stageSchema.parse(c.req.param("stage"));
    return c.json({ prompt: await createRepairPrompt(root, id(c), stage, body.reply, body.errors) });
  });
  app.post("/api/drafts/:id/stages/:stage/parse", async (c) => {
    const body = await json(c, pasted);
    return c.json(await previewReply(root, id(c), stageSchema.parse(c.req.param("stage")), body.text));
  });
  app.put("/api/drafts/:id/stages/:stage", async (c) => {
    const body = await json(c, acceptBody);
    return c.json(await acceptStage(root, id(c), stageSchema.parse(c.req.param("stage")), body));
  });
  app.get("/api/drafts/:id/stages/:stage/export", async (c) => {
    const stage = stageSchema.parse(c.req.param("stage"));
    const draft = await readDraft(root, id(c));
    const data = stageData(draft, stage);
    if (!data) throw new ConflictError("Accept this step first");
    return c.json({ markdown: stageMarkdown(draft, stage), xml: toXml(stage, data, draft.decisions) });
  });

  // ---- asset requests and pictures of one post ----
  const requestAnswer = z.object({ status: z.enum(["open", "skipped", "fulfilled"]), assetId: z.string().optional() });
  app.put("/api/drafts/:id/requests/:request", async (c) =>
    c.json(await answerRequest(root, id(c), c.req.param("request"), await json(c, requestAnswer))),
  );
  app.post("/api/drafts/:id/requests/skip-all", async (c) => c.json(await answerRequest(root, id(c), null, { status: "skipped" })));
  app.post("/api/drafts/:id/images", limit, async (c) => {
    const { form, bytes } = await upload(c);
    const input = z
      .object({
        description: z.string().trim().min(1, "Describe the image: the AI only sees this description").max(500),
        source: z.string().max(500),
        requestId: z.string().optional(),
        replace: z.string().optional(),
      })
      .parse({ description: form.description ?? "", source: form.source ?? "", requestId: form.requestId || undefined, replace: form.replace || undefined });
    const image = await addDraftImage(root, id(c), bytes, input);
    if (form.library === "true") await addAsset(root, bytes, { description: input.description, tags: [] });
    return c.json(image, 201);
  });
  app.delete("/api/drafts/:id/images/:image", async (c) => {
    await removeDraftImage(root, id(c), c.req.param("image"));
    return c.json({ ok: true });
  });
  app.get("/draft-files/:id/:image", async (c) => file(c, await readDraftImage(root, id(c), c.req.param("image"))));

  // ---- preview and export ----
  // Draws slides that are not saved yet, with the same renderer as the export.
  app.post("/api/drafts/:id/preview", async (c) => {
    const draft = await readDraft(root, id(c));
    const { slides } = await json(c, carouselSchema.pick({ slides: true }));
    const unsaved = { ...draft, slides: slides as typeof draft.slides };
    const brand = await readBrand(root);
    // Where the browser reached the app, as it wrote it; normalised so it is safe to quote.
    const origin = new URL(c.req.header("origin") ?? c.req.url).origin;
    const pages = await Promise.all(
      unsaved.slides.map((slide, i) =>
        slidePage(unsaved, i + 1, brand, base, origin).then(
          (html) => ({ html, targets: "html" in slide ? editTargets(slide.html) : undefined }),
          (error) => {
            if (!(error instanceof SlideError)) throw error;
            return { error: error.message };
          },
        ),
      ),
    );
    return c.json({ pages });
  });
  app.post("/api/html-edit", async (c) => {
    const body = await json(c, z.object({ html: text, name: z.string().max(80), value: text }));
    return c.json({ html: editHtml(body.html, body.name, body.value) });
  });
  app.get("/render/:id/:slide", async (c) => {
    const draft = await readDraft(root, id(c));
    const html = await slidePage(draft, Number(c.req.param("slide")), await readBrand(root), base);
    c.header("Content-Security-Policy", slideCsp());
    c.header("Cache-Control", "no-store");
    return c.html(html);
  });
  app.post("/api/drafts/:id/render", async (c) => c.json(await render(id(c))));
  app.get("/api/drafts/:id/zip", async (c) => {
    const { name, bytes } = await draftZip(root, id(c));
    return c.body(bytes, 200, { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${name}"` });
  });
  app.get("/fonts/:name", async (c) => {
    const font = await readBundledFont(c.req.param("name"));
    return font ? c.body(font, 200, { "Content-Type": "font/woff2" }) : c.notFound();
  });

  // ---- accounts, publishing and numbers ----
  app.get("/api/channels", async (c) => c.json(await publishing.readChannels(root)));
  app.post("/api/channels", async (c) => c.json(await publishing.saveChannel(root, await json(c, publishing.channelInput))));
  app.delete("/api/channels/:id", async (c) => {
    await publishing.removeChannel(root, id(c));
    return c.json({ ok: true });
  });
  app.post("/api/channels/:id/avatar", limit, async (c) => c.json(await publishing.saveAvatar(root, id(c), (await upload(c)).bytes)));
  app.get("/avatars/:id", async (c) => file(c, await publishing.readAvatar(root, id(c))));
  app.get("/api/channels/:id/account", async (c) => c.json(await publishing.readAccount(root, id(c))));
  app.put("/api/channels/:id/account", async (c) => c.json(await publishing.saveAccount(root, id(c), await json(c, accountSchema))));
  app.put("/api/drafts/:id/publications", async (c) =>
    c.json(await publishing.savePublications(root, id(c), await json(c, publicationsSchema))),
  );
  app.post("/api/snapshots", async (c) => {
    await publishing.addSnapshots(root, await json(c, publishing.snapshotEntries));
    return c.json({ ok: true });
  });
  app.get("/api/drafts/:id/postdata", async (c) =>
    c.json({
      text: await publishing.postData(root, id(c), {
        summary: c.req.query("summary") === "1",
        asOf: z.iso.date().optional().parse(c.req.query("asOf")),
      }),
    }),
  );
  app.get("/api/calendar.ics", async (c) =>
    c.body(await publishing.calendarIcs(root), 200, {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": 'attachment; filename="karouser.ics"',
    }),
  );
  app.get("/api/views", async (c) => c.json(await publishing.readViews(root)));
  app.put("/api/views", async (c) => c.json(await publishing.saveViews(root, await json(c, viewsSchema))));

  // ---- content plan ----
  app.get("/api/plans", async (c) => c.json(await publishing.listPlans(root)));
  app.post("/api/plans", async (c) => c.json(await publishing.createPlan(root, await json(c, publishing.planSetup)), 201));
  app.put("/api/plans/:id", async (c) => c.json(await publishing.savePlan(root, id(c), await json(c, publishing.planPatch))));
  app.post("/api/plans/:id/prompt", async (c) => c.json({ prompt: await publishing.planPrompt(root, id(c)) }));
  app.post("/api/plans/:id/parse", async (c) => c.json(await publishing.parsePlan(root, id(c), (await json(c, pasted)).text)));
  app.post("/api/plans/:id/approve", async (c) => c.json(await publishing.approvePlan(root, id(c))));

  // ---- reports ----
  app.get("/api/reports", async (c) => {
    const reports = await publishing.listReports(root);
    return c.json(await Promise.all(reports.map(async (r) => ({ ...r, badRefs: await publishing.badRefs(root, r) }))));
  });
  app.post("/api/reports", async (c) => c.json(await publishing.createReport(root, await json(c, publishing.reportSetup)), 201));
  app.delete("/api/reports/:id", async (c) => {
    await publishing.removeReport(root, id(c));
    return c.json({ ok: true });
  });
  app.post("/api/reports/:id/prompt", async (c) => c.json({ prompt: await publishing.reportPrompt(root, id(c)) }));
  app.post("/api/reports/:id/parse", async (c) => c.json(await publishing.parseReport(root, id(c), (await json(c, pasted)).text)));
  app.put("/api/reports/:id", async (c) => c.json(await publishing.saveReport(root, id(c), await json(c, reportSchema))));
  app.post("/api/reports/:id/suggest/prompt", async (c) => c.json({ prompt: await publishing.suggestPrompt(root, id(c)) }));
  app.post("/api/reports/:id/suggest/parse", async (c) =>
    c.json(await publishing.parseSuggestions(root, id(c), (await json(c, pasted)).text)),
  );
  app.put("/api/reports/:id/suggestions/:suggestion", async (c) =>
    c.json(await publishing.answerSuggestion(root, id(c), c.req.param("suggestion"), await json(c, publishing.suggestionAnswer))),
  );

  return app;
}

const COMPANY_DATA = /^\/(api|render|fonts|asset-files|brand-files|draft-files|avatars)\//;

/** The whole workspace: companies, and each company's app under /c/<id>. */
export function createWorkspaceApp(
  workspace: string,
  location?: Location & { change: (path: string, action: FolderAction) => Promise<string> },
) {
  const app = new Hono();
  app.onError(handleError);
  const companies = new Map<string, Promise<ReturnType<typeof createApp>>>();
  const companyName = z.object({ name: z.string().trim().min(1, "Required").max(80) });

  app.get("/api/companies", async (c) => {
    if (await needsMigration(workspace)) {
      return c.json({ companies: [], problems: [], migration: { suggestion: await suggestName(workspace) } });
    }
    const { companies, problems } = await listCompanies(workspace);
    if (location?.missing) problems.unshift(`Your folder ${location.missing} is not there, so the default workspace is shown. Connect it and restart Karouser.`);
    return c.json({ companies, problems });
  });
  app.post("/api/companies", async (c) => {
    const body = companyName.extend({ copyCardsFrom: z.string().optional() }).parse(await c.req.json());
    if (await needsMigration(workspace)) throw new ConflictError("Migrate the existing data first");
    return c.json(await createCompany(workspace, body.name, body.copyCardsFrom), 201);
  });
  app.put("/api/companies/:id", async (c) => {
    const body = companyName.partial().extend({ archived: z.boolean().optional() }).parse(await c.req.json());
    return c.json(await updateCompany(workspace, c.req.param("id"), body));
  });

  // ---- backup: one SQLite file per company, kept in <workspace>/backups ----
  const importMode = (c: Context) => z.enum(["new", "copy", "replace"]).default("new").parse(c.req.query("mode"));
  const restore = async (c: Context, file: string) => {
    if (await needsMigration(workspace)) throw new ConflictError("Migrate the existing data first");
    return c.json(await importCompany(workspace, file, importMode(c)), 201);
  };
  const exports = () => exportFolder(workspace, location?.exportPointer);
  app.post("/api/companies/:id/backups", async (c) =>
    c.json(await exportCompany(workspace, c.req.param("id"), await readyExportFolder(await exports())), 201),
  );
  app.get("/api/backups", async (c) => c.json(await listBackups((await exports()).path)));
  app.get("/api/backups/:name", async (c) => {
    const name = c.req.param("name");
    const file = await backupFile((await exports()).path, name);
    return c.body(Readable.toWeb(createReadStream(file)) as ReadableStream, 200, {
      "Content-Type": "application/vnd.sqlite3",
      "Content-Length": String((await stat(file)).size),
      "Content-Disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
    });
  });
  app.post("/api/backups/:name/inspect", async (c) => c.json(await inspectBackup(workspace, await backupFile((await exports()).path, c.req.param("name")))));
  app.post("/api/backups/:name/import", async (c) => restore(c, await backupFile((await exports()).path, c.req.param("name"))));
  // A file from elsewhere is the whole request body, so a large one is never held in memory.
  app.post("/api/backup/inspect", async (c) => c.json(await withUpload(c.req.raw.body, (file) => inspectBackup(workspace, file))));
  app.post("/api/backup/import", (c) => withUpload(c.req.raw.body, (file) => restore(c, file)));

  // ---- the workspace folder and the export folder ----
  if (location) {
    const chosen = z.string().min(1).max(4000);
    app.get("/api/workspace", (c) => c.json({ path: workspace, default: DEFAULT_WORKSPACE, locked: location.locked, missing: location.missing }));
    app.get("/api/folders", async (c) => c.json(await listFolders(c.req.query("path") || homedir())));
    const unlocked = () => {
      if (location.locked) throw new ConflictError("KAROUSER_WORKSPACE sets the folder. Remove it to choose one here.");
    };
    app.post("/api/workspace/inspect", async (c) => {
      unlocked();
      const body = z.object({ path: chosen }).parse(await c.req.json());
      return c.json(await inspectFolder(workspace, body.path, (await exports()).path));
    });
    app.put("/api/workspace", async (c) => {
      unlocked();
      const body = z.object({ path: chosen, action: z.enum(["copy", "open", "replace"]) }).parse(await c.req.json());
      return c.json({ path: await location.change(body.path, body.action) });
    });
    app.get("/api/export-folder", async (c) => c.json(await exports()));
    app.put("/api/export-folder", async (c) => {
      const body = z.object({ path: chosen.nullable() }).parse(await c.req.json());
      return c.json(await setExportFolder(workspace, location.exportPointer, body.path));
    });
  }
  app.get("/api/ai", async (c) => c.json(await readAi(workspace)));
  app.put("/api/ai", async (c) => c.json(await saveAi(workspace, aiPatch.parse(await c.req.json()))));
  app.delete("/api/ai", async (c) => {
    await removeAi(workspace);
    return c.json(null);
  });
  app.get("/api/tools", async (c) => c.json(await readTools(workspace)));
  app.put("/api/tools", async (c) => c.json(await saveTools(workspace, toolPatch.parse(await c.req.json()))));
  app.post("/api/ai/test", (c) =>
    slowJson(c, async (signal) => ({ text: (await askAi(workspace, "Reply with the single word: ready", { signal })).slice(0, 200) })),
  );
  app.post("/api/migrate", async (c) => c.json(await migrateWorkspace(workspace, companyName.parse(await c.req.json()).name)));

  app.all("/c/:company/*", async (c, next) => {
    const company = c.req.param("company");
    // Anything else under /c/<company> is a page of the web app, served further down.
    if (!COMPANY_DATA.test(c.req.path.slice(`/c/${company}`.length))) return next();
    const root = companyDir(workspace, company);
    let inner = companies.get(company);
    if (!inner) {
      if (!(await listCompanies(workspace)).companies.some((x) => x.id === company)) {
        throw new NotFoundError("No such company");
      }
      inner = initWorkspace(root).then(() => createApp(root, `/c/${company}`, workspace));
      companies.set(company, inner);
    }
    const url = new URL(c.req.url);
    url.pathname = url.pathname.slice(`/c/${company}`.length);
    return (await inner).fetch(new Request(url, c.req.raw));
  });

  return app;
}
