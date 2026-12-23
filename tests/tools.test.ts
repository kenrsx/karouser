import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { askAi, saveAi } from "../src/server/ai.ts";
import { addSkills, DEFAULT_SKILLS } from "../src/server/skills.ts";
import { DEFAULT_TOOLS, generateImage, readTools, researchTools, saveTools } from "../src/server/tools.ts";
import { fetchPublic, isPrivate } from "../src/server/web.ts";

let root: string;
let server: Server;
let url: string;
const bodies: any[] = [];
const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

beforeAll(async () => {
  root = await mkdtemp(path.join(tmpdir(), "karouser-tools-"));
  server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : {};
    bodies.push(body);
    if (request.url !== "/v1/messages") response.writeHead(200, { "content-type": "application/json" });
    if (request.url!.startsWith("/search")) {
      return response.end(JSON.stringify({ results: [{ title: "Found", url: "https://example.com/a", content: "Extract" }] }));
    }
    if (request.url === "/v1/images/generations") return response.end(JSON.stringify({ data: [{ b64_json: PIXEL }] }));
    if (request.url === "/v1/chat/completions") {
      const asked = body.messages.some((m: any) => m.role === "tool");
      const message = asked
        ? { content: "Answer" }
        : { tool_calls: [{ index: 0, id: "c1", extra_content: { google: { thought_signature: "sig" } }, function: { name: "web_search", arguments: '{"query":"cats"}' } }] };
      return response.end(JSON.stringify({ choices: [{ message, finish_reason: "stop" }] }));
    }
    // Claude: first a tool call, then the answer.
    response.writeHead(200, { "content-type": "text/event-stream" });
    const answered = JSON.stringify(body.messages).includes("tool_result");
    const events: [string, object][] = [
      ["message_start", { message: { id: "m", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } }],
      ["content_block_start", { index: 0, content_block: answered ? { type: "text", text: "" } : { type: "tool_use", id: "t1", name: "web_search", input: {} } }],
      ["content_block_delta", { index: 0, delta: answered ? { type: "text_delta", text: "Answer" } : { type: "input_json_delta", partial_json: '{"query":"cats"}' } }],
      ["content_block_stop", { index: 0 }],
      ["message_delta", { delta: { stop_reason: answered ? "end_turn" : "tool_use" }, usage: { output_tokens: 2 } }],
      ["message_stop", {}],
    ];
    response.end(events.map(([type, data]) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`).join(""));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.close();
  await rm(root, { recursive: true, force: true });
});

it("never opens an address on this computer or its network", async () => {
  for (const address of ["127.0.0.1", "10.1.2.3", "192.168.0.1", "169.254.169.254", "::1", "fd00::1", "::ffff:127.0.0.1"]) {
    expect(isPrivate(address), address).toBe(true);
  }
  expect(isPrivate("93.184.216.34")).toBe(false);
  for (const address of [url, `http://localhost:${new URL(url).port}/`, "http://[::1]/", "file:///etc/passwd"]) {
    await expect(Promise.resolve().then(() => fetchPublic(address))).rejects.toThrow();
  }
});

const searching = () => ({ ...DEFAULT_TOOLS, search: { service: "tavily" as const, baseUrl: url, readPages: true, apiKey: "search-key" } });

it("reads only pages that a search returned or the prompt named", async () => {
  const [search, read] = researchTools(searching(), "Look at https://named.test/x", undefined, async (u) => `read ${u}`);
  expect(await read!.run({ url: "https://evil.test/?secret=1" })).toMatch(/Only pages/);
  expect(await read!.run({ url: "https://named.test/x" })).toBe("read https://named.test/x");
  expect(await search!.run({ query: "cats" })).toContain("Found\nhttps://example.com/a");
  expect(await read!.run({ url: "https://example.com/a" })).toBe("read https://example.com/a");
});

it("runs the model's tool calls, on both kinds of service", async () => {
  for (const [provider, baseUrl] of [["openai", `${url}/v1`], ["anthropic", url]] as const) {
    await saveAi(root, { provider, baseUrl, model: "m", apiKey: "k" });
    const queries: unknown[] = [];
    const [search] = researchTools(searching(), "");
    const spy = { ...search!, run: async (input: Record<string, unknown>) => (queries.push(input.query), "Result") };
    expect(await askAi(root, "hi", { tools: [spy] }), provider).toBe("Answer");
    expect(queries, provider).toEqual(["cats"]);
    expect(JSON.stringify(bodies.at(-1)!.messages), provider).toContain("Result");
    if (provider === "openai") expect(JSON.stringify(bodies.at(-1)!.messages)).toContain('"thought_signature":"sig"');
  }
});

it("keeps image settings and their key apart from the browser", async () => {
  const image = { enabled: true, baseUrl: `${url}/v1`, model: "painter", size: "", apiKey: "image-key" };
  await saveTools(root, { ...DEFAULT_TOOLS, image });
  expect(JSON.stringify(await readTools(root))).not.toContain("image-key");
  const made = await generateImage(root, "a cat", "4:5");
  expect(Buffer.from(made.bytes).toString("base64")).toBe(PIXEL);
  expect(bodies.at(-1)).toMatchObject({ model: "painter", size: "1024x1536" });
  // A new address does not inherit the old key.
  const moved = await saveTools(root, { ...DEFAULT_TOOLS, image: { ...image, baseUrl: "https://other.test/v1", apiKey: "" } });
  expect(moved.image.hasKey).toBe(false);
  await expect(saveTools(root, { ...DEFAULT_TOOLS, search: { service: "tavily", baseUrl: "", readPages: true, apiKey: "" } })).rejects.toThrow(/key/);
});

it("adds only the enabled skills for the step, before the output format", () => {
  const prompt = addSkills("Task\n\n## Output\nXML", DEFAULT_SKILLS, "carousel");
  expect(prompt).toMatch(/## Skills to apply\n### Carousel design[\s\S]*### Captions[\s\S]*\n## Output\nXML$/);
  expect(prompt).not.toContain("### Hooks");
  expect(addSkills("Task", DEFAULT_SKILLS.map((s) => ({ ...s, enabled: false })), "carousel")).toBe("Task");
});
