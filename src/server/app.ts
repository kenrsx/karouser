import { Hono } from "hono";
import { z } from "zod";
import { sizeSchema } from "../shared/schemas.ts";
import { NotFoundError, draftDir, listDrafts, readDraft } from "./drafts.ts";
import { InvalidFileError } from "./files.ts";
import { readFont } from "./fonts.ts";
import { renderDraft } from "./render.ts";
import { createSampleDraft } from "./sample.ts";
import { SLIDE_CSP, SlideError, slidePage } from "./slide-page.tsx";
import { readBrand, readConfig } from "./workspace.ts";

export function createApp(root: string) {
  const app = new Hono();

  app.onError((error, c) => {
    if (error instanceof NotFoundError) return c.json({ error: error.message }, 404);
    if (error instanceof SlideError || error instanceof InvalidFileError || error instanceof z.ZodError) {
      return c.json({ error: error.message }, 422);
    }
    console.error(error);
    return c.json({ error: error.message }, 500);
  });

  app.get("/api/drafts", async (c) => c.json(await listDrafts(root)));

  app.get("/api/drafts/:id", async (c) => {
    const id = c.req.param("id");
    return c.json({ draft: await readDraft(root, id), folder: draftDir(root, id) });
  });

  app.post("/api/sample", async (c) => {
    const size = sizeSchema.optional().parse(c.req.query("size"));
    return c.json(await createSampleDraft(root, size ?? (await readConfig(root)).defaultSize), 201);
  });

  app.post("/api/drafts/:id/render", async (c) =>
    c.json(await renderDraft(root, c.req.param("id"), (request) => app.fetch(request))),
  );

  app.get("/render/:id/:slide", async (c) => {
    const draft = await readDraft(root, c.req.param("id"));
    const html = await slidePage(draft, Number(c.req.param("slide")), await readBrand(root));
    c.header("Content-Security-Policy", SLIDE_CSP);
    c.header("Cache-Control", "no-store");
    return c.html(html);
  });

  app.get("/fonts/:name", async (c) => {
    const font = await readFont(c.req.param("name"));
    return font ? c.body(font, 200, { "Content-Type": "font/woff2" }) : c.notFound();
  });

  return app;
}
