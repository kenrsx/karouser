import Anthropic from "@anthropic-ai/sdk";
import { chmod, rm } from "node:fs/promises";
import { z } from "zod";
import { inside, readJson, writeJson } from "./files.ts";
import type { Tool } from "./tools.ts";

/** Bring your own key: optional, and the only part of the app that talks to an AI. */
export const PROVIDERS = {
  anthropic: { baseUrl: "https://api.anthropic.com", model: "claude-opus-5-6" },
  openai: { baseUrl: "https://api.openai.com/v1", model: "" },
} as const;

const settingsSchema = z.object({
  provider: z.enum(["anthropic", "openai"]),
  baseUrl: z.url({ protocol: /^https?$/ }),
  model: z.string().trim().min(1, "Type the model's name").max(200),
});
const storedSchema = settingsSchema.extend({ apiKey: z.string() });
export const aiPatch = settingsSchema.extend({ apiKey: z.string().trim().max(500).optional() });

type Stored = z.infer<typeof storedSchema>;

export class AiError extends Error {}

// One file for all companies, in the workspace (which git ignores).
const file = (workspace: string) => inside(workspace, "ai.json");

async function stored(workspace: string): Promise<Stored | undefined> {
  return readJson(file(workspace), storedSchema).catch((error) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
}

/** What the browser may know: everything but the key. */
export async function readAi(workspace: string) {
  const current = await stored(workspace);
  if (!current) return null;
  const { apiKey, ...rest } = current;
  return { ...rest, hasKey: apiKey !== "" };
}

const isLoopback = (url: URL) => ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);

export async function saveAi(workspace: string, patch: z.infer<typeof aiPatch>) {
  const current = await stored(workspace);
  const url = new URL(patch.baseUrl);
  // A saved key is only ever sent to the address it was saved with.
  const sameAddress = current?.provider === patch.provider && new URL(current.baseUrl).origin === url.origin;
  const apiKey = patch.apiKey || (sameAddress ? current.apiKey : "");
  if (patch.provider === "anthropic" && !apiKey) throw new AiError("Enter your API key");
  if (apiKey && url.protocol === "http:" && !isLoopback(url)) {
    throw new AiError("Use https, so your key is not sent unencrypted (http is fine for localhost)");
  }
  await writeJson(file(workspace), { ...patch, baseUrl: patch.baseUrl.replace(/\/+$/, ""), apiKey });
  await chmod(file(workspace), 0o600);
  return readAi(workspace);
}

export const removeAi = (workspace: string) => rm(file(workspace), { force: true });

const MAX_TOKENS = 64_000;
/** Models that can hand a declined request to another model on Anthropic's own API. */
const WITH_FALLBACK = /^claude-(opus-5-6|opus-5-5|opus-5|sonnet-5-6|sonnet-5-5|fable-5-1|fable-5-2)$/;
/** After this many turns the model must answer with what it has. */
const TOOL_TURNS = 8;

export type Image = { type: "image/jpeg" | "image/png"; data: string };
export type Ask = {
  /** Claude's own web search, run by Anthropic. */
  claudeSearch?: boolean;
  tools?: Tool[];
  images?: Image[];
  signal?: AbortSignal;
};

async function runTool(tools: Tool[], name: string, input: unknown): Promise<{ text: string; failed: boolean }> {
  const tool = tools.find((t) => t.name === name);
  if (!tool) return { text: `There is no tool called ${name}`, failed: true };
  try {
    return { text: await tool.run((input ?? {}) as Record<string, unknown>), failed: false };
  } catch (error) {
    return { text: `It did not work: ${(error as Error).message}`, failed: true };
  }
}

async function askClaude(ai: Stored, prompt: string, { claudeSearch, tools = [], images = [], signal }: Ask): Promise<string> {
  // authToken: null stops a token from the environment going to a custom address.
  const client = new Anthropic({ apiKey: ai.apiKey, authToken: null, baseURL: ai.baseUrl });
  const fallback = WITH_FALLBACK.test(ai.model) && new URL(ai.baseUrl).hostname === "api.anthropic.com";
  const declared: Anthropic.Beta.BetaToolUnion[] = [
    ...tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema as Anthropic.Beta.BetaTool.InputSchema })),
    ...(claudeSearch ? [{ type: "web_search_20260318" as const, name: "web_search" as const, max_uses: 8 }] : []),
  ];
  const messages: Anthropic.Beta.BetaMessageParam[] = [
    {
      role: "user",
      content: [
        ...images.map((i) => ({ type: "image" as const, source: { type: "base64" as const, media_type: i.type, data: i.data } })),
        { type: "text" as const, text: prompt },
      ],
    },
  ];
  let text = "";
  for (let turn = 0; turn <= TOOL_TURNS + 2; turn++) {
    const message = await client.beta.messages
      .stream(
        {
          model: ai.model,
          max_tokens: MAX_TOKENS,
          messages,
          ...(declared.length ? { tools: declared } : {}),
          ...(tools.length && turn >= TOOL_TURNS ? { tool_choice: { type: "none" as const } } : {}),
          ...(fallback ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
        },
        { signal },
      )
      .finalMessage();
    text += message.content.map((block) => (block.type === "text" ? block.text : "")).join("");
    if (message.stop_reason === "refusal") throw new AiError("The model declined this request");
    if (message.stop_reason === "max_tokens") throw new AiError("The reply was cut off: it reached the output limit");
    if (message.stop_reason !== "tool_use" && message.stop_reason !== "pause_turn") return text;
    messages.push({ role: "assistant", content: message.content });
    // A paused turn is simply sent back; asked-for tools are run and their results added.
    const calls = message.content.filter((block) => block.type === "tool_use");
    if (calls.length) {
      const results = await Promise.all(
        calls.map(async (call) => {
          const result = await runTool(tools, call.name, call.input);
          return { type: "tool_result" as const, tool_use_id: call.id, content: result.text, is_error: result.failed };
        }),
      );
      messages.push({ role: "user", content: results });
    }
  }
  throw new AiError("The model kept working without finishing");
}

// Some services attach their own data to a call (Gemini: a signature) and reject the follow-up without it.
type Call = { id: string; type: "function"; function: { name: string; arguments: string }; extra_content?: unknown };
type Part = { content?: string | null; tool_calls?: (Partial<Call> & { index?: number })[] };
type Chunk = { choices?: { delta?: Part; message?: Part; finish_reason?: string | null }[]; error?: { message?: string } };

/** One streamed Chat Completions turn. */
async function complete(ai: Stored, body: object, signal?: AbortSignal): Promise<{ text: string; calls: Call[] }> {
  const response = await fetch(`${ai.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(ai.apiKey ? { Authorization: `Bearer ${ai.apiKey}` } : {}) },
    body: JSON.stringify({ model: ai.model, stream: true, ...body }),
    redirect: "error",
    signal,
  });
  if (!response.ok) {
    throw new AiError(`The AI service answered ${response.status}: ${(await response.text()).slice(0, 500)}`);
  }
  let text = "";
  let cut = false;
  const calls: Call[] = [];
  const take = (chunk: Chunk) => {
    if (chunk.error) throw new AiError(chunk.error.message ?? "The AI service reported an error");
    const choice = chunk.choices?.[0];
    const part = choice?.delta ?? choice?.message;
    text += part?.content ?? "";
    // A tool call arrives in pieces that share an index.
    part?.tool_calls?.forEach((piece, i) => {
      const call = (calls[piece.index ?? i] ??= { id: "", type: "function", function: { name: "", arguments: "" } });
      call.id ||= piece.id ?? `call_${piece.index ?? i}`;
      if (piece.extra_content) call.extra_content = piece.extra_content;
      call.function.name += piece.function?.name ?? "";
      call.function.arguments += piece.function?.arguments ?? "";
    });
    cut ||= choice?.finish_reason === "length";
  };
  if (response.headers.get("content-type")?.includes("application/json")) {
    take((await response.json()) as Chunk);
  } else {
    const decoder = new TextDecoder();
    let buffer = "";
    const line = (value: string) => {
      const data = value.startsWith("data:") ? value.slice(5).trim() : "";
      if (data && data !== "[DONE]") take(JSON.parse(data));
    };
    for await (const chunk of response.body!) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop()!;
      lines.forEach(line);
    }
    line(buffer);
  }
  if (cut) throw new AiError("The reply was cut off: it reached the model's output limit");
  return { text, calls: calls.filter(Boolean) };
}

/** Chat Completions, as spoken by OpenAI, OpenRouter, Groq, Ollama, LM Studio and many others. */
async function askCompatible(ai: Stored, prompt: string, { tools = [], images = [], signal }: Ask): Promise<string> {
  const content = images.length
    ? [{ type: "text", text: prompt }, ...images.map((i) => ({ type: "image_url", image_url: { url: `data:${i.type};base64,${i.data}` } }))]
    : prompt;
  const messages: object[] = [{ role: "user", content }];
  const declared = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema } }));
  let text = "";
  for (let turn = 0; turn <= TOOL_TURNS; turn++) {
    const extra = declared.length ? { tools: declared, ...(turn === TOOL_TURNS ? { tool_choice: "none" } : {}) } : {};
    const reply = await complete(ai, { messages, ...extra }, signal);
    text += reply.text;
    if (!reply.calls.length || !declared.length) return text;
    messages.push({ role: "assistant", content: reply.text || null, tool_calls: reply.calls });
    for (const call of reply.calls) {
      let input: unknown = {};
      try {
        input = JSON.parse(call.function.arguments || "{}");
      } catch {
        // The tool answers that it got nothing.
      }
      messages.push({ role: "tool", tool_call_id: call.id, content: (await runTool(tools, call.function.name, input)).text });
    }
  }
  return text;
}

export async function askAi(workspace: string, prompt: string, options: Ask = {}): Promise<string> {
  const ai = await stored(workspace);
  if (!ai) throw new AiError("Set up your API key first, under Settings, Automation");
  try {
    const text =
      ai.provider === "anthropic" ? await askClaude(ai, prompt, options) : await askCompatible(ai, prompt, options);
    if (!text.trim()) throw new AiError("The AI sent an empty reply");
    return text;
  } catch (error) {
    if (error instanceof AiError) throw error;
    // Services sometimes quote the key back in their error message.
    const reason = error instanceof Error ? error.message : String(error);
    throw new AiError(`Could not get a reply: ${(ai.apiKey ? reason.replaceAll(ai.apiKey, "[key]") : reason).slice(0, 500)}`);
  }
}
