import { mkdtemp, readFile, rm } from "node:fs/promises";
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

  it("reports the app's own errors", async () => {
    const result = await call("get_post", { company: "nope", post: "nope" });
    expect(result).toMatchObject({ error: true, text: expect.stringContaining("No such company") });
  });
});
