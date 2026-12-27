import { readFile } from "node:fs/promises";
import path from "node:path";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";
import { formatSchema, platformSchema, sizeSchema } from "../shared/schemas.ts";
import { stageSchema } from "../shared/stages.ts";
import { createWorkspaceApp } from "./app.ts";
import { companyDir } from "./companies.ts";

const INSTRUCTIONS = `Karouser plans, drafts and builds Instagram carousels and X/Threads text posts. You are the writer: Karouser hands you a prompt, you answer it, and Karouser checks and saves your answer.

A post goes through the steps expansion, research, brief, build, in that order. For each: call get_prompt, follow the prompt exactly, then pass your whole answer (including the xml code block) to submit_reply. If it returns errors, fix them and submit again. For research, only cite pages you really opened.
Before build, every asset request of the brief needs a picture (add_image) or has to be skipped (skip_asset_requests).
render_post writes the finished PNGs or text. Nothing is ever published.
Show the user what you wrote, and ask before replacing a step that was already accepted.`;

type Json = Record<string, any>;

type App = ReturnType<typeof createWorkspaceApp>;

export function createMcpServer(app: App, workspace: string, version: string): McpServer {
  const server = new McpServer({ name: "karouser", version }, { instructions: INSTRUCTIONS });

  // The same routes as the web app, so every rule and check is the same.
  async function call(method: string, url: string, body?: unknown): Promise<any> {
    const form = body instanceof FormData;
    const response = await app.request(url, {
      method,
      body: body === undefined ? undefined : form ? body : JSON.stringify(body),
      headers: body === undefined || form ? {} : { "Content-Type": "application/json" },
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
    return { files: files.map((file: string) => path.join(companyDir(workspace, a.company), file)) };
  });

  return server;
}

/** Over stdio, for AI apps that start the server themselves. */
export function serveMcp(workspace: string, version: string) {
  const app = createWorkspaceApp(workspace);
  return serveStdio(() => createMcpServer(app, workspace, version));
}

/** Over HTTP, at /mcp of the running app. The caller checks Host and Origin. */
export const mcpHandler = (app: App, workspace: string, version: string) =>
  createMcpHandler(() => createMcpServer(app, workspace, version));
