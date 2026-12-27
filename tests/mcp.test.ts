import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startServer } from "../src/server/server.ts";

const project = fileURLToPath(new URL("..", import.meta.url));

describe("the MCP server", () => {
  let workspace: string;
  const client = new Client({ name: "test", version: "1" });

  beforeAll(async () => {
    workspace = await mkdtemp(path.join(os.tmpdir(), "karouser-mcp-"));
    // Started from another folder, the way an AI app would.
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [path.join(project, "bin/karouser.mjs"), "mcp"],
        cwd: workspace,
        env: { ...(process.env as Record<string, string>), KAROUSER_WORKSPACE: workspace },
      }),
    );
  }, 30_000);
  afterAll(async () => {
    await client.close();
    await rm(workspace, { recursive: true, force: true });
  });

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const [block] = result.content as { type: string; text: string }[];
    return { error: Boolean(result.isError), text: block!.text };
  };

  it("takes a post from idea to an accepted step", async () => {
    expect((await client.listTools()).tools.map((t) => t.name)).toContain("submit_reply");
    const company = JSON.parse((await call("create_company", { name: "Acme" })).text).id;
    const post = JSON.parse((await call("create_post", { company, title: "Sleep", format: "carousel" })).text).id;

    const prompt = (await call("get_prompt", { company, post, stage: "expansion" })).text;
    const requestId = /request_id="(r-[0-9a-f]+)"/.exec(prompt)![1]!;
    const example = await readFile(path.join(project, "examples/replies/expansion.txt"), "utf8");
    const reply = example.replace(/request_id="[^"]*"/, `request_id="${requestId}"`);

    const bad = await call("submit_reply", { company, post, stage: "expansion", reply: "no xml here" });
    expect(bad.error).toBe(true);

    const saved = await call("submit_reply", { company, post, stage: "expansion", reply });
    expect(JSON.parse(saved.text)).toMatchObject({ saved: true });
    expect(JSON.parse((await call("get_post", { company, post })).text).expansion.data.angle).toBeTruthy();
  });

  it("is also served at /mcp of the running app", async () => {
    const server = await startServer({ root: workspace, port: 0 });
    const http = new Client({ name: "test-http", version: "1" });
    try {
      await http.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`)));
      const result = await http.callTool({ name: "list_companies", arguments: {} });
      expect((result.content as { text: string }[])[0]!.text).toContain("Acme");

      const other = await fetch(`${server.url}/mcp`, { method: "POST", headers: { Origin: "https://example.com" } });
      expect(other.status).toBe(403);
    } finally {
      await http.close();
      await server.close();
    }
  });

  it("backs up, restores and changes folders over /mcp, emptying one only with force", async () => {
    const parent = await mkdtemp(path.join(os.tmpdir(), "karouser-mcp-folders-"));
    const root = path.join(parent, "workspace");
    const location = { root, pointer: path.join(parent, "pointer"), exportPointer: path.join(parent, "export"), locked: false };
    const server = await startServer({ root, port: 0, location });
    const http = new Client({ name: "test-folders", version: "1" });
    const run = async (name: string, args: Record<string, unknown> = {}) => {
      const result = await http.callTool({ name, arguments: args });
      const [block] = result.content as { text: string }[];
      return { error: Boolean(result.isError), text: block!.text };
    };
    const data = async (name: string, args?: Record<string, unknown>) => JSON.parse((await run(name, args)).text);
    try {
      await http.connect(new StreamableHTTPClientTransport(new URL(`${server.url}/mcp`)));
      await data("create_company", { name: "Kopi" });
      await data("set_export_folder", { path: path.join(parent, "exports") });
      const made = await data("back_up_company", { company: "kopi" });
      expect((await data("list_backups")).backups[0].name).toBe(made.name);
      expect((await data("inspect_backup", { path: made.path })).exists).toBe(true);
      expect((await data("restore_backup", { name: made.name, mode: "copy" })).company.id).toBe("kopi-imported");

      const full = path.join(parent, "full");
      await mkdir(full);
      await writeFile(path.join(full, "notes.txt"), "keep");
      expect((await run("set_workspace_folder", { path: full, action: "replace" })).error).toBe(true);
      expect((await run("set_workspace_folder", { path: full, action: "copy" })).error).toBe(true);
      expect(await readdir(full)).toEqual(["notes.txt"]);
      // Force never gets past the folders that are refused outright.
      expect((await run("set_workspace_folder", { path: parent, force: true })).error).toBe(true);

      const next = path.join(parent, "next");
      await data("set_workspace_folder", { path: next, action: "copy" });
      expect((await data("get_folders")).workspace.path).toContain("next");
      expect((await data("list_companies")).companies).toHaveLength(2);
      await data("set_workspace_folder", { path: full, force: true });
      expect((await readdir(full)).sort()).toEqual(["companies"]);
    } finally {
      await http.close();
      await server.close();
      await rm(parent, { recursive: true, force: true });
    }
  });

  it("reports the app's own errors", async () => {
    const result = await call("get_post", { company: "nope", post: "nope" });
    expect(result).toMatchObject({ error: true, text: expect.stringContaining("No such company") });
  });
});
