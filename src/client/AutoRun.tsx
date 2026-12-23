import { useQueryClient } from "@tanstack/react-query";
import { SparklesIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { Post } from "../shared/posts.ts";
import type { Draft } from "../shared/schemas.ts";
import { openRequests, STAGE_LABELS, type StageData, stageData, type StageId, STAGES } from "../shared/stages.ts";
import { canGenerate, checkSlidesWithAi, generate, generatePicture, useAi, useTools } from "./ai.ts";
import { api, send } from "./api.ts";
import { ErrorText, Notice } from "./shared.tsx";

type Parsed =
  | { ok: true; data: StageData[StageId]; decisions: Record<string, string>; notes: string; warnings: string[] }
  | { ok: false; errors: string[] };

/** One button: writes and accepts every step that is still missing, up to the built post. */
export function AutoRun({ post, onDone }: { post: Post; onDone: () => void }) {
  const { company = "" } = useParams();
  const ai = useAi().data;
  const tools = useTools().data;
  const queryClient = useQueryClient();
  const [running, setRunning] = useState<string>();
  const [error, setError] = useState<Error>();
  const [report, setReport] = useState<string[]>();
  const abort = useRef<AbortController>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const missing = STAGES.filter((stage) => stageData(post, stage) === undefined);

  /** Reads a reply and accepts it as this stage's result. */
  async function take(stage: StageId, reply: string, signal: AbortSignal): Promise<string[]> {
    const base = `/api/drafts/${post.id}/stages/${stage}`;
    const read = (text: string) => send<Parsed>("POST", `${base}/parse`, { text }, signal);
    let parsed = await read(reply);
    // One chance to put right a reply that cannot be read.
    if (!parsed.ok) parsed = await read(await generate(post.id, stage, { repair: { reply, errors: parsed.errors } }, signal));
    if (!parsed.ok) throw new Error(parsed.errors.join("\n"));
    const draft = await api<Draft>(`/api/drafts/${post.id}`, { signal });
    const decisions = Object.fromEntries(Object.entries({ ...draft.decisions, ...parsed.decisions }).filter(([, v]) => v));
    await send("PUT", base, { data: parsed.data, decisions, baseUpdatedAt: draft.updatedAt, notes: parsed.notes }, signal);
    return parsed.warnings.map((w) => `${STAGE_LABELS[stage]}: ${w}`);
  }

  /** Makes the pictures it can; anything else uses the fallback the brief gave. */
  async function pictures(signal: AbortSignal): Promise<string[]> {
    const warnings: string[] = [];
    const draft = await api<Post>(`/api/drafts/${post.id}`, { signal });
    let skipped = 0;
    for (const request of openRequests(draft)) {
      if (!tools?.image.enabled || !canGenerate(request.type)) {
        skipped++;
        continue;
      }
      setRunning(`Picture for slide ${request.slide}`);
      try {
        await generatePicture(post.id, request.id, signal);
      } catch (failure) {
        if (signal.aborted) throw failure;
        warnings.push((failure as Error).message);
        skipped++;
      }
    }
    if (skipped) {
      await api(`/api/drafts/${post.id}/requests/skip-all`, { method: "POST", signal });
      warnings.push(`${skipped} picture(s) the brief asked for were skipped. Add them under Assets and rebuild if you want them.`);
    }
    return warnings;
  }

  /** Lets the AI look at the slides and repair them, a limited number of times. */
  async function check(signal: AbortSignal): Promise<{ warnings: string[]; fixed: boolean }> {
    const warnings: string[] = [];
    let fixed = false;
    for (let round = 0; round < (tools?.check.rounds ?? 0); round++) {
      setRunning("Checking the slides");
      const result = await checkSlidesWithAi(post.id, signal);
      if (!result.text) return { warnings, fixed };
      try {
        const about = await take("build", result.text, signal);
        warnings.splice(0, warnings.length, ...about);
        fixed = true;
      } catch (failure) {
        if (signal.aborted) throw failure;
        // The built post is kept; only the fix is dropped.
        return { warnings: [...warnings, `The check's fix could not be used: ${(failure as Error).message}`], fixed };
      }
    }
    // What is still wrong after the last fix.
    const { problems } = await checkSlidesWithAi(post.id, signal, false);
    return { warnings: [...warnings, ...problems.map((p) => `Look over slide ${p.slide}: ${p.note}`)], fixed };
  }

  async function run() {
    abort.current = new AbortController();
    const { signal } = abort.current;
    setError(undefined);
    setReport(undefined);
    const warnings: string[] = [];
    try {
      for (const stage of missing) {
        if (stage === "build") warnings.push(...(await pictures(signal)));
        setRunning(STAGE_LABELS[stage]);
        const about = await take(stage, await generate(post.id, stage, {}, signal), signal);
        await queryClient.invalidateQueries({ queryKey: ["post", post.id] });
        if (stage === "build" && post.format !== "text" && tools?.check.enabled) {
          try {
            const checked = await check(signal);
            // A fix replaces the first build, so what was said about that build no longer applies.
            if (checked.fixed) about.length = 0;
            about.push(...checked.warnings);
          } catch (failure) {
            if (signal.aborted) throw failure;
            about.push(`The slides could not be checked: ${(failure as Error).message}`);
          }
        }
        warnings.push(...about);
      }
      setReport(warnings);
      onDone();
    } catch (failure) {
      if (!signal.aborted) setError(failure as Error);
    }
    setRunning(undefined);
    await queryClient.invalidateQueries({ queryKey: ["posts"] });
    await queryClient.invalidateQueries({ queryKey: ["post", post.id] });
  }

  if (ai === undefined || tools === undefined) return null;
  if (!ai) {
    return missing.length ? (
      <p className="text-sm text-muted-foreground">
        Want one button for all of this?{" "}
        <Link className="underline" to={`/c/${company}/settings?tab=automation`}>
          Add your own API key
        </Link>
        .
      </p>
    ) : null;
  }
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {(missing.length > 0 || running) && (
          <Button disabled={Boolean(running)} onClick={() => void run()}>
            {running ? <Spinner data-icon="inline-start" /> : <SparklesIcon data-icon="inline-start" />}
            {running ? `${running}…` : "Run everything with AI"}
          </Button>
        )}
        {running && (
          <Button variant="outline" onClick={() => abort.current?.abort()}>
            Stop
          </Button>
        )}
      </div>
      <ErrorText error={error} />
      {report && (
        <Notice title="Done. Check it before you post">
          {["Research findings are not verified: open each link under Research.", ...report].join("\n")}
        </Notice>
      )}
    </div>
  );
}
