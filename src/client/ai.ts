import { useQuery } from "@tanstack/react-query";
import type { StageId } from "../shared/stages.ts";
import { root, send } from "./api.ts";

export type Ai = { provider: "anthropic" | "openai"; baseUrl: string; model: string; hasKey: boolean };
export type Tools = {
  search: { service: "off" | "claude" | "tavily" | "brave" | "searxng"; baseUrl: string; readPages: boolean; hasKey: boolean };
  image: { enabled: boolean; baseUrl: string; model: string; size: string; hasKey: boolean };
  check: { enabled: boolean; screenshots: boolean; rounds: number };
};

/** null when no key is set up: the app then only copies and pastes. */
export const useAi = () => useQuery({ queryKey: ["ai"], queryFn: () => root<Ai | null>("/api/ai") });
export const useTools = () => useQuery({ queryKey: ["tools"], queryFn: () => root<Tools>("/api/tools") });

export const generate = (draftId: string, stage: StageId, body: object, signal?: AbortSignal) =>
  send<{ text: string }>("POST", `/api/drafts/${draftId}/stages/${stage}/generate`, body, signal).then((r) => r.text);

/** Looks at the built slides; `text` is the AI's fix, or null if nothing was fixed. With `fix` off it only looks. */
export const checkSlidesWithAi = (draftId: string, signal?: AbortSignal, fix = true) =>
  send<{ problems: { slide: number; note: string }[]; text: string | null }>("POST", `/api/drafts/${draftId}/check`, { fix }, signal);

export const generatePicture = (draftId: string, requestId: string, signal?: AbortSignal) =>
  send<unknown>("POST", `/api/drafts/${draftId}/requests/${requestId}/generate`, {}, signal);

export const canGenerate = (type: string) => type === "generate" || type === "stock";
