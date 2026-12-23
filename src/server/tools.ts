import { chmod } from "node:fs/promises";
import { z } from "zod";
import { inside, readJson, writeJson } from "./files.ts";
import { fetchPublic, readPage } from "./web.ts";

/** Something the AI may call during a run. */
export type Tool = { name: string; description: string; schema: object; run: (input: Record<string, unknown>) => Promise<string> };

export class ToolError extends Error {}

const url = z.url({ protocol: /^https?$/ }).or(z.literal(""));
const key = z.string().trim().max(500);

export const SEARCH_SERVICES = {
  off: "",
  claude: "",
  tavily: "https://api.tavily.com",
  brave: "https://api.search.brave.com",
} as const;

const settings = z.object({
  search: z.object({
    service: z.enum(["off", "claude", "tavily", "brave"]),
    baseUrl: url,
    readPages: z.boolean(),
    apiKey: key.default(""),
  }),
  image: z.object({ enabled: z.boolean(), baseUrl: url, model: z.string().trim().max(200), size: z.string().trim().max(20), apiKey: key.default("") }),
  check: z.object({ enabled: z.boolean(), screenshots: z.boolean(), rounds: z.number().int().min(1).max(3) }),
});
export type ToolSettings = z.output<typeof settings>;
export const toolPatch = settings;

export const DEFAULT_TOOLS: ToolSettings = {
  search: { service: "claude", baseUrl: "", readPages: true, apiKey: "" },
  image: { enabled: false, baseUrl: "https://api.openai.com/v1", model: "", size: "", apiKey: "" },
  check: { enabled: true, screenshots: false, rounds: 1 },
};

const file = (workspace: string) => inside(workspace, "tools.json");

export async function loadTools(workspace: string): Promise<ToolSettings> {
  return readJson(file(workspace), settings).catch((error) => {
    if (error.code === "ENOENT") return DEFAULT_TOOLS;
    throw error;
  });
}

/** What the browser may know: whether a key exists, never the key. */
export async function readTools(workspace: string) {
  const { search, image, check } = await loadTools(workspace);
  const hide = <T extends { apiKey: string }>({ apiKey, ...rest }: T) => ({ ...rest, hasKey: apiKey !== "" });
  return { search: hide(search), image: hide(image), check };
}

const originOf = (address: string) => (address ? new URL(address).origin : "");
const isLoopback = (address: string) => ["localhost", "127.0.0.1", "[::1]"].includes(new URL(address).hostname);

/** An empty key keeps the saved one, but only for the address it was saved with. */
function keptKey(next: { apiKey: string; baseUrl: string }, old: { apiKey: string; baseUrl: string }, sameService = true): string {
  const apiKey = next.apiKey || (sameService && originOf(next.baseUrl) === originOf(old.baseUrl) ? old.apiKey : "");
  if (apiKey && next.baseUrl.startsWith("http:") && !isLoopback(next.baseUrl)) {
    throw new ToolError("Use https, so your key is not sent unencrypted (http is fine for localhost)");
  }
  return apiKey;
}

export async function saveTools(workspace: string, next: ToolSettings) {
  const old = await loadTools(workspace);
  const { service } = next.search;
  const searchUrl = (next.search.baseUrl || SEARCH_SERVICES[service]).replace(/\/+$/, "");
  const search = { ...next.search, baseUrl: searchUrl };
  search.apiKey = keptKey(search, old.search, old.search.service === service);
  if ((service === "tavily" || service === "brave") && !search.apiKey) throw new ToolError("Enter the search service's API key");
  const image = { ...next.image, baseUrl: next.image.baseUrl.replace(/\/+$/, "") };
  image.apiKey = keptKey(image, old.image);
  if (image.enabled && !(image.baseUrl && image.model)) throw new ToolError("Image generation needs a base URL and a model");
  await writeJson(file(workspace), { search, image, check: next.check });
  await chmod(file(workspace), 0o600);
  return readTools(workspace);
}

type Hit = { title: string; url: string; text: string };

async function search({ search: config }: ToolSettings, query: string, signal?: AbortSignal): Promise<Hit[]> {
  const { service, baseUrl, apiKey } = config;
  const request: [string, RequestInit] =
    service === "tavily"
      ? [`${baseUrl}/search`, { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` }, body: JSON.stringify({ query, max_results: 6 }) }]
      : [`${baseUrl}/res/v1/web/search?count=6&q=${encodeURIComponent(query)}`, { headers: { Accept: "application/json", "X-Subscription-Token": apiKey } }];
  const response = await fetch(request[0], { ...request[1], redirect: "error", signal });
  if (!response.ok) throw new Error(`The search service answered ${response.status}`);
  type Result = { title?: string; url?: string; content?: string; description?: string };
  const body = (await response.json()) as { results?: Result[]; web?: { results?: Result[] } };
  return (body.web?.results ?? body.results ?? [])
    .slice(0, 6)
    .map((r) => ({ title: r.title ?? "", url: r.url ?? "", text: (r.content ?? r.description ?? "").slice(0, 500) }));
}

/**
 * Tools for the research step. Pages can only be opened if a search found them or the prompt
 * already named them, so text on one page cannot send the model (and your details) somewhere else.
 */
export function researchTools(config: ToolSettings, prompt: string, signal?: AbortSignal, read = readPage): Tool[] {
  const { service, readPages } = config.search;
  if (service === "off" || service === "claude") return [];
  const allowed = new Set([...prompt.matchAll(/https?:\/\/[^\s"'<>)\]]+/g)].map((m) => m[0]));
  const tools: Tool[] = [
    {
      name: "web_search",
      description: "Search the web. Returns titles, addresses and short extracts.",
      schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      run: async (input) => {
        const hits = await search(config, String(input.query ?? ""), signal);
        hits.forEach((hit) => allowed.add(hit.url));
        return hits.map((h) => `${h.title}\n${h.url}\n${h.text}`).join("\n\n") || "No results.";
      },
    },
  ];
  if (readPages) {
    tools.push({
      name: "read_page",
      description: "Read the text of one page that web_search returned.",
      schema: { type: "object", properties: { url: { type: "string" } }, required: ["url"] },
      run: async (input) => {
        const address = String(input.url ?? "");
        if (!allowed.has(address)) return "Only pages returned by web_search can be read.";
        return read(address);
      },
    });
  }
  return tools;
}

const sizeFor = (ratio: string) => {
  const [w, h] = ratio.split(":").map(Number);
  return !w || !h || w === h ? "1024x1024" : w < h ? "1024x1536" : "1536x1024";
};

/** One picture from an OpenAI-style images endpoint, with its own address, key and model. */
export async function generateImage(workspace: string, prompt: string, ratio: string, signal?: AbortSignal): Promise<{ bytes: Uint8Array; model: string }> {
  const { image } = await loadTools(workspace);
  if (!image.enabled) throw new ToolError("Switch image generation on under Settings, Automation");
  try {
    const response = await fetch(`${image.baseUrl}/images/generations`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(image.apiKey ? { Authorization: `Bearer ${image.apiKey}` } : {}) },
      body: JSON.stringify({
        model: image.model,
        prompt,
        n: 1,
        size: image.size || sizeFor(ratio),
        // Google's endpoint needs to be asked for the bytes; OpenAI's newer models refuse the field.
        ...(new URL(image.baseUrl).hostname === "generativelanguage.googleapis.com" ? { response_format: "b64_json" } : {}),
      }),
      redirect: "error",
      signal,
    });
    if (!response.ok) throw new Error(`the image service answered ${response.status}: ${(await response.text()).slice(0, 400)}`);
    const made = ((await response.json()) as { data?: { b64_json?: string; url?: string }[] }).data?.[0];
    if (made?.b64_json) return { bytes: new Uint8Array(Buffer.from(made.b64_json, "base64")), model: image.model };
    if (!made?.url) throw new Error("the reply held no picture");
    // A local service may link to itself; anything else must be a public address.
    const own = new URL(made.url).origin === new URL(image.baseUrl).origin;
    const bytes = own ? Buffer.from(await (await fetch(made.url, { signal })).arrayBuffer()) : (await fetchPublic(made.url)).bytes;
    return { bytes: new Uint8Array(bytes), model: image.model };
  } catch (error) {
    const reason = (error as Error).message;
    throw new ToolError(`Could not make the picture: ${image.apiKey ? reason.replaceAll(image.apiKey, "[key]") : reason}`);
  }
}
