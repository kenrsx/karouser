import { mkdtemp, rm, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { askAi, readAi, removeAi, saveAi } from "../src/server/ai.ts";
import { createWorkspaceApp } from "../src/server/app.ts";

let root: string;
let server: Server;
let url: string;
const seen: { path: string; key: string; body: any }[] = [];

const events = (list: [string, object][]) => list.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join("");

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "karouser-ai-"));
  server = createServer(async (request: IncomingMessage, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    seen.push({ path: request.url!, key: String(request.headers["x-api-key"] ?? request.headers.authorization), body });
    if (body.model === "broken") {
      response.writeHead(401, { "content-type": "application/json" });
      return response.end(JSON.stringify({ error: { type: "authentication_error", message: "bad key secret-key" } }));
    }
    response.writeHead(200, { "content-type": "text/event-stream" });
    if (request.url === "/v1/chat/completions") {
      const part = (content: string, finish_reason: string | null = null) =>
        `data: ${JSON.stringify({ choices: [{ delta: { content }, finish_reason }] })}\n\n`;
      return response.end(part("Hel") + part("lo", body.model === "short" ? "length" : "stop") + "data: [DONE]\n\n");
    }
    const message = { id: "m", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } };
    response.end(
      events([
        ["message_start", { type: "message_start", message }],
        ["content_block_start", { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } }],
        ["content_block_delta", { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "From Claude" } }],
        ["content_block_stop", { type: "content_block_stop", index: 0 }],
        ["message_delta", { type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 2 } }],
        ["message_stop", { type: "message_stop" }],
      ]),
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

const base = { model: "test-model" };

it("streams from an OpenAI-compatible service and reports a cut-off reply", async () => {
  await saveAi(root, { ...base, provider: "openai", baseUrl: `${url}/v1/`, apiKey: "secret-key" });
  expect(await askAi(root, "hi")).toBe("Hello");
  expect(seen.at(-1)).toMatchObject({ key: "Bearer secret-key", body: { model: "test-model", stream: true } });
  await saveAi(root, { ...base, provider: "openai", baseUrl: `${url}/v1`, model: "short" });
  await expect(askAi(root, "hi")).rejects.toThrow(/cut off/);
});

it("streams from Claude, adding web search only when asked and allowed", async () => {
  await saveAi(root, { ...base, provider: "anthropic", baseUrl: url, apiKey: "secret-key" });
  expect(await askAi(root, "hi", { claudeSearch: true })).toBe("From Claude");
  expect(seen.at(-1)).toMatchObject({ path: "/v1/messages", key: "Bearer secret-key" });
  expect(seen.at(-1)!.body.tools[0].name).toBe("web_search");
  await askAi(root, "hi");
  expect(seen.at(-1)!.body.tools).toBeUndefined();
});

it("never shows the key, and forgets it when the address changes", async () => {
  await saveAi(root, { ...base, provider: "anthropic", baseUrl: url, apiKey: "secret-key" });
  expect(await readAi(root)).toMatchObject({ hasKey: true });
  expect(JSON.stringify(await readAi(root))).not.toContain("secret");
  expect((await stat(path.join(root, "ai.json"))).mode & 0o777).toBe(0o600);
  await saveAi(root, { ...base, provider: "anthropic", baseUrl: url, model: "broken" });
  const failure = await askAi(root, "hi").catch((e: Error) => e.message);
  expect(failure).toContain("[key]");
  expect(failure).not.toContain("secret-key");
  await expect(saveAi(root, { ...base, provider: "anthropic", baseUrl: "https://elsewhere.test" })).rejects.toThrow(/key/);
  await expect(saveAi(root, { ...base, provider: "openai", baseUrl: "http://elsewhere.test/v1", apiKey: "k" })).rejects.toThrow(/https/);
  await removeAi(root);
  expect(await readAi(root)).toBeNull();
  await expect(askAi(root, "hi")).rejects.toThrow(/Set up/);
});

it("serves the settings from the workspace without the key", async () => {
  const app = createWorkspaceApp(root);
  const put = await app.request("/api/ai", { method: "PUT", body: JSON.stringify({ ...base, provider: "openai", baseUrl: `${url}/v1`, apiKey: "secret-key" }) });
  expect(await put.text()).not.toContain("secret");
  const test = await app.request("/api/ai/test", { method: "POST" });
  expect(await test.json()).toEqual({ text: "Hello" });
});
