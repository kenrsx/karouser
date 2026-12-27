import { readFile } from "node:fs/promises";
import path from "node:path";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { formatSchema, platformSchema, sizeSchema } from "../shared/schemas.ts";
import { stageSchema } from "../shared/stages.ts";
import { createWorkspaceApp } from "./app.ts";
import { companyDir } from "./companies.ts";
import { exportFolder, type FolderAction, locate, useFolder } from "./location.ts";

const INSTRUCTIONS = `Karouser plans, drafts and builds Instagram carousels and X/Threads text posts. You are the writer: Karouser hands you a prompt, you answer it, and Karouser checks and saves your answer.

A post goes through the steps expansion, research, brief, build, in that order. For each: call get_prompt, follow the prompt exactly, then pass your whole answer (including the xml code block) to submit_reply. If it returns errors, fix them and submit again. For research, only cite pages you really opened.
Before build, every asset request of the brief needs a picture (add_image) or has to be skipped (skip_asset_requests).
render_post writes the finished PNGs or text. Nothing is ever published.
back_up_company saves a company as one file in the export folder. Offer it before replacing or changing a lot of work. Restore with mode replace, or change the workspace or export folder, only when the user asked for it.
Show the user what you wrote, and ask before replacing a step that was already accepted.`;

type Json = Record<string, any>;

type App = ReturnType<typeof createWorkspaceApp>;

/** The app and its folder, which can change while the server runs. */
type Current = () => Promise<{ app: App; root: string }>;

export function createMcpServer(current: Current, version: string): McpServer {
  const server = new McpServer({ name: "karouser", version }, { instructions: INSTRUCTIONS });

  // The same routes as the web app, so every rule and check is the same.
  async function call(method: string, url: string, body?: unknown): Promise<any> {
    const raw = body instanceof FormData || body instanceof Uint8Array;
    const { app } = await current();
    const response = await app.request(url, {
      method,
      body: body === undefined ? undefined : raw ? (body as FormData | Uint8Array<ArrayBuffer>) : JSON.stringify(body),
      headers: body === undefined || raw ? {} : { "Content-Type": "application/json" },
    });
    const data = (await response.json()) as Json;
    if (!response.ok) throw new Error([data.error, ...(data.errors ?? [])].join("\n"));
    return data;
  }

  const company = z.string().describe("Company id, from list_companies");
  const post = z.string().describe("Post id, from list_posts or create_post");
  const stage = stageSchema.describe("Step of the post");
  const at = (id: string, rest: string) => `/c/${encodeURIComponent(id)}/api/${rest}`;
  const draft = (c: string, p: string, rest = "") => at(c, `drafts/${encodeURIComponent(p)}${rest}`);

  function tool<S extends z.ZodRawShape>(
    name: string,
    description: string,
    shape: S,
    run: (args: z.output<z.ZodObject<S>>) => Promise<unknown>,
  ) {
    server.registerTool(name, { description, inputSchema: z.object(shape) }, async (args: unknown) => {
      const result = await run(args as z.output<z.ZodObject<S>>);
      return { content: [{ type: "text" as const, text: typeof result === "string" ? result : JSON.stringify(result, null, 2) }] };
    });
  }

  tool("list_companies", "List the companies (brands) in Karouser.", {}, () => call("GET", "/api/companies"));
  tool("create_company", "Create a company. Set it up afterwards with get_setup_prompt.", { name: z.string() }, ({ name }) =>
    call("POST", "/api/companies", { name }),
  );
  tool(
    "get_setup_prompt",
    "The interview that fills in a company's description, voice and brand. Ask the user its questions, then pass the final answer to submit_setup.",
    { company },
    async (a) => (await call("POST", at(a.company, "setup/prompt"))).prompt,
  );
  tool("submit_setup", "Save your final answer to the setup prompt.", { company, reply: z.string() }, async (a) => {
    const { setup, warnings } = await call("POST", at(a.company, "setup/parse"), { text: a.reply });
    const applied = await call("POST", at(a.company, "setup/apply"), setup);
    return { saved: true, warnings: [...warnings, ...applied.warnings] };
  });

  tool("list_posts", "List a company's posts with their status.", { company }, async (a) => {
    const { posts, problems } = await call("GET", at(a.company, "posts"));
    return {
      posts: posts.map((p: Json) => ({
        id: p.id,
        title: p.title,
        status: p.status,
        format: p.format,
        platform: p.platform,
        scheduledFor: p.scheduledFor,
        updatedAt: p.updatedAt,
      })),
      problems,
    };
  });
  tool("get_post", "Everything about one post: its steps, slides or text, and caption.", { company, post }, (a) =>
    call("GET", draft(a.company, a.post)),
  );
  tool(
    "create_post",
    "Create a post from a title and an idea.",
    {
      company,
      title: z.string(),
      idea: z.string().optional(),
      format: formatSchema.optional().describe("carousel (Instagram) or text (X/Threads)"),
      platform: platformSchema.optional(),
      size: sizeSchema.optional(),
      language: z.string().optional(),
      scheduledFor: z.string().optional().describe("YYYY-MM-DD"),
    },
    ({ company: c, ...body }) => call("POST", at(c, "drafts"), body),
  );

  tool(
    "get_prompt",
    "The prompt for one step of a post. Answer it, then call submit_reply.",
    { company, post, stage, note: z.string().optional().describe("What to change, when revising an accepted step") },
    async (a) => (await call("POST", draft(a.company, a.post, `/stages/${a.stage}/prompt`), { note: a.note })).prompt,
  );
  tool(
    "submit_reply",
    "Check your answer to get_prompt and save it. With accept false it is only checked and previewed.",
    { company, post, stage, reply: z.string().describe("Your whole answer, with the xml code block"), accept: z.boolean().default(true) },
    async (a) => {
      const url = draft(a.company, a.post, `/stages/${a.stage}`);
      const parsed = await call("POST", `${url}/parse`, { text: a.reply });
      if (!parsed.ok) throw new Error(`The reply was not accepted:\n${parsed.errors.join("\n")}`);
      // A reply to an older prompt is never saved without a look.
      if (!a.accept || parsed.requestWarning) return { saved: false, ...parsed };
      const current = await call("GET", draft(a.company, a.post));
      await call("PUT", url, {
        data: parsed.data,
        decisions: { ...current.decisions, ...parsed.decisions },
        baseUpdatedAt: current.updatedAt,
        notes: parsed.notes,
      });
      return { saved: true, warnings: parsed.warnings, notes: parsed.notes };
    },
  );

  tool("list_assets", "The company's picture library.", { company }, (a) => call("GET", at(a.company, "assets")));
  tool(
    "add_image",
    "Add a picture file from this computer to a post, optionally answering one of the brief's asset requests.",
    {
      company,
      post,
      path: z.string().describe("Absolute path of a PNG, JPEG, WebP or SVG file"),
      description: z.string(),
      request: z.string().optional().describe("Asset request id, such as req1"),
    },
    async (a) => {
      if (!path.isAbsolute(a.path)) throw new Error("Give an absolute path");
      const form = new FormData();
      form.set("file", new File([await readFile(a.path)], path.basename(a.path)));
      form.set("description", a.description);
      form.set("source", "Added through MCP");
      if (a.request) form.set("requestId", a.request);
      return call("POST", draft(a.company, a.post, "/images"), form);
    },
  );
  tool("skip_asset_requests", "Skip every open asset request, so the post can be built without them.", { company, post }, async (a) => {
    await call("POST", draft(a.company, a.post, "/requests/skip-all"));
    return "Skipped";
  });

  tool("render_post", "Write the built post as PNGs (carousel) or text files. Returns their paths.", { company, post }, async (a) => {
    const { files } = await call("POST", draft(a.company, a.post, "/render"));
    const { root } = await current();
    return { files: files.map((file: string) => path.join(companyDir(root, a.company), file)) };
  });

  // ---- backups ----
  const mode = z.enum(["new", "copy", "replace"]).describe("new: the company is not here yet. copy: add it beside the one here. replace: the one here is moved to replaced/");
  const source = {
    name: z.string().optional().describe("A file name from list_backups"),
    path: z.string().optional().describe("Or the absolute path of a backup file elsewhere"),
  };
  /** Inspects or imports a backup from the export folder or from anywhere on this computer. */
  async function backup(a: { name?: string; path?: string }, action: string) {
    if (Boolean(a.name) === Boolean(a.path)) throw new Error("Give either name or path");
    if (a.name) return call("POST", `/api/backups/${encodeURIComponent(a.name)}/${action}`);
    if (!path.isAbsolute(a.path!)) throw new Error("Give an absolute path");
    return call("POST", `/api/backup/${action}`, new Uint8Array(await readFile(a.path!)));
  }
  tool("back_up_company", "Save a company as one SQLite file in the export folder. Returns its path. API keys are not in it.", { company }, async (a) => {
    const made = await call("POST", `/api/companies/${encodeURIComponent(a.company)}/backups`);
    const folder = await call("GET", "/api/export-folder");
    return { ...made, path: path.join(folder.path, made.name) };
  });
  tool("list_backups", "The backups in the export folder, newest first.", {}, async () => ({
    folder: (await call("GET", "/api/export-folder")).path,
    backups: await call("GET", "/api/backups"),
  }));
  tool("inspect_backup", "What a backup holds and whether that company is already here. Changes nothing.", source, (a) => backup(a, "inspect"));
  tool("restore_backup", "Restore a company from a backup. Inspect it first.", { ...source, mode }, (a) => backup(a, `import?mode=${a.mode}`));

  // ---- folders ----
  const folder = z.string().describe("Full path of a folder on this computer");
  tool("get_folders", "Where the workspace is, and where backups are written.", {}, async () => ({
    workspace: await call("GET", "/api/workspace"),
    exportFolder: await call("GET", "/api/export-folder"),
  }));
  tool("set_export_folder", "Choose where backups are written. null goes back to <workspace>/backups. No file is moved or deleted.", { path: folder.nullable() }, (a) =>
    call("PUT", "/api/export-folder", a),
  );
  tool("check_workspace_folder", "Whether a folder is empty, holds Karouser data or holds other files. Changes nothing.", { path: folder }, (a) =>
    call("POST", "/api/workspace/inspect", a),
  );
  tool(
    "set_workspace_folder",
    "Move to another workspace folder. copy puts the current data in an empty folder; open uses the Karouser data already there; neither deletes anything. With force true, a folder that has files is PERMANENTLY EMPTIED and gets the current data instead. Call check_workspace_folder first, and use force only after the user has seen what is in the folder and asked for it to be deleted.",
    {
      path: folder,
      action: z.enum(["copy", "open"]).default("copy"),
      force: z.boolean().default(false).describe("Delete everything in the folder first. Cannot be undone."),
    },
    ({ path: chosen, action, force }) => call("PUT", "/api/workspace", { path: chosen, action: force ? "replace" : action }),
  );

  return server;
}

/** Over stdio, for AI apps that start the server themselves. */
export function serveMcp(version: string) {
  let served: { app: App; root: string } | undefined;
  // Looked up on every call, so a folder chosen here or in the web app is followed.
  const current: Current = async () => {
    const location = await locate();
    const { root } = location;
    if (served?.root !== root) {
      const change = async (input: string, action: FolderAction) =>
        useFolder(root, input, location, action, (await exportFolder(root, location.exportPointer)).path);
      served = { root, app: createWorkspaceApp(root, { ...location, change }) };
    }
    return served;
  };
  return serveStdio(() => createMcpServer(current, version));
}

/** Over HTTP, at /mcp of the running app. The caller checks Host and Origin. */
export const mcpHandler = (app: App, root: string, version: string) =>
  createMcpHandler(() => createMcpServer(async () => ({ app, root }), version));
