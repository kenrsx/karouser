import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import type { CardGroup, Config, Draft } from "../shared/schemas.ts";
import { type CarouselData, isStale, STAGE_LABELS, stageData, type StageData, type StageId, type ThreadData } from "../shared/stages.ts";
import { checkSlidesWithAi, generate, useAi } from "./ai.ts";
import { api, send } from "./api.ts";
import { CarouselForm, ThreadForm } from "./BuildForms.tsx";
import { BriefForm, ExpansionForm, ResearchForm } from "./forms.tsx";
import { allChanges, EMPTY_REVISION } from "./RevisePicker.tsx";
import { ErrorText, Notice, useCopy } from "./shared.tsx";

type ParseResult =
  | {
      ok: true;
      data: StageData[StageId];
      decisions: Record<string, string>;
      warnings: string[];
      notes: string;
      requestWarning?: string;
    }
  | { ok: false; errors: string[] };

type Props = { draft: Draft; stage: StageId; cards: CardGroup[]; limits: Config["limits"] };

/** What differs from the saved post, so a revised reply is easy to check. */
function changedParts(before: StageData["build"] | undefined, after: StageData["build"]): string[] {
  if (!before) return [];
  const parts: string[] = [];
  if ("parts" in before || "parts" in after) {
    const [a, b] = [(before as ThreadData).parts, (after as ThreadData).parts];
    if (a.length !== b.length) parts.push(`number of parts (${a.length} to ${b.length})`);
    b.forEach((part, i) => a[i] && a[i].text !== part.text && parts.push(`part ${i + 1}`));
    return parts;
  }
  if (before.slides.length !== after.slides.length) {
    parts.push(`number of slides (${before.slides.length} to ${after.slides.length})`);
  }
  after.slides.forEach((slide, i) => {
    const old = before.slides[i];
    if (!old) return;
    if (!("template" in old) || !("template" in slide)) {
      if (JSON.stringify(old) !== JSON.stringify(slide)) parts.push(`slide ${i + 1}`);
      return;
    }
    if (old.template !== slide.template) parts.push(`slide ${i + 1} template`);
    if (old.assetId !== slide.assetId) parts.push(`slide ${i + 1} image`);
    for (const name of new Set([...Object.keys(old.fields), ...Object.keys(slide.fields)])) {
      if (JSON.stringify(old.fields[name]) !== JSON.stringify(slide.fields[name])) parts.push(`slide ${i + 1} ${name}`);
    }
    if (JSON.stringify([old.colors, old.styles]) !== JSON.stringify([slide.colors, slide.styles])) parts.push(`slide ${i + 1} styles`);
  });
  if (before.caption !== after.caption) parts.push("caption");
  if (before.hashtags.join(" ") !== after.hashtags.join(" ")) parts.push("hashtags");
  return parts;
}

export function StagePanel({ draft, stage, cards, limits }: Props) {
  const queryClient = useQueryClient();
  const base = `/api/drafts/${draft.id}/stages/${stage}`;
  const thread = draft.format === "text";
  const accepted = stageData(draft, stage);

  // null means "no unsaved changes": the accepted data is shown.
  const [form, setForm] = useState<StageData[StageId] | null>(null);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [reply, setReply] = useState("");
  const [note, setNote] = useState("");
  const [revision, setRevision] = useState(EMPTY_REVISION);
  // Separate, so each "Copied" appears under the button that was pressed.
  const stagePromptCopy = useCopy();
  const revisionCopy = useCopy();
  const { copy, result: copied } = stagePromptCopy;

  const value = form ?? accepted;
  const decisions = Object.fromEntries(Object.entries({ ...draft.decisions, ...picked }).filter(([, v]) => v));
  // Undoing an edit by hand (add a slide, delete it again) leaves nothing to save.
  const edited = form !== null && JSON.stringify(form) !== JSON.stringify(accepted);
  const dirty = edited || Object.entries(picked).some(([group, option]) => (draft.decisions[group] ?? "") !== option);

  const prompt = useMutation({
    mutationFn: (body: { note?: string; changes?: ReturnType<typeof allChanges> }) =>
      send<{ prompt: string }>("POST", `${base}/prompt`, body),
    onSuccess: (r, body) => (body.changes ? revisionCopy : stagePromptCopy).copy(r.prompt),
  });
  const ai = useAi().data;
  const parse = useMutation({
    mutationFn: (text: string) => send<ParseResult>("POST", `${base}/parse`, { text }),
    onSuccess: (r) => {
      if (!r.ok) return;
      setForm(r.data);
      setPicked(r.decisions);
    },
  });
  const repair = useMutation({
    mutationFn: (errors: string[]) => send<{ prompt: string }>("POST", `${base}/repair`, { reply, errors }),
    onSuccess: (r) => copy(r.prompt),
  });
  // Fills the paste box for you; reading, previewing and accepting work as with a pasted reply.
  const ask = useMutation({
    mutationFn: (body: object) => generate(draft.id, stage, body),
    onSuccess: (text) => {
      setReply(text);
      parse.mutate(text);
    },
  });
  // Shows the AI's fix as a preview, like any other reply.
  const look = useMutation({
    mutationFn: () => checkSlidesWithAi(draft.id),
    onSuccess: ({ text }) => {
      if (!text) return;
      setReply(text);
      parse.mutate(text);
    },
  });
  const asking = (
    <>
      {ask.isPending && <p className="text-sm text-muted-foreground">Waiting for the AI. A full build can take a few minutes.</p>}
      <ErrorText error={ask.error ?? look.error} />
      {look.data && !look.data.text && <p className="text-sm text-muted-foreground">Nothing to fix: every slide fits.</p>}
    </>
  );
  const accept = useMutation({
    mutationFn: () =>
      send<Draft>("PUT", base, {
        data: value,
        decisions,
        baseUpdatedAt: draft.updatedAt,
        notes: parse.data?.ok ? parse.data.notes : undefined,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["post", draft.id] });
      await queryClient.invalidateQueries({ queryKey: ["posts"] });
      discard();
      setReply("");
      setRevision(EMPTY_REVISION);
      stagePromptCopy.clear();
      revisionCopy.clear();
    },
  });
  const discard = () => {
    setForm(null);
    setPicked({});
    parse.reset();
  };

  const findings = draft.research?.data.findings ?? [];
  const used = new Set(draft.brief?.data.outline.flatMap((p) => p.findingIds));
  const unchecked = findings.filter((f) => used.has(f.id) && !f.checked);
  const preview = parse.data?.ok ? parse.data : undefined;
  const aiNotes = preview ? preview.notes : draft.notes?.[stage];
  const changed = preview && stage === "build" ? changedParts(accepted as StageData["build"], value as StageData["build"]) : [];
  const exportStage = useMutation({
    mutationFn: async (kind: "markdown" | "xml") => {
      await copy((await api<{ markdown: string; xml: string }>(`${base}/export`))[kind]);
    },
  });
  const replyCard = () => (
    <Card>
      <CardContent className="flex flex-col gap-3">
        {preview ? (
          <details className="text-sm">
            <summary className="cursor-pointer underline">Show raw</summary>
            <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap">{reply}</pre>
          </details>
        ) : (
          <>
            <Field>
              <FieldLabel htmlFor={`reply-${stage}`}>Paste reply</FieldLabel>
              <Textarea
                id={`reply-${stage}`}
                className="max-h-64 min-h-32 font-mono"
                placeholder="Paste the whole reply from the chat here"
                value={reply}
                onChange={(e) => {
                  setReply(e.target.value);
                  parse.reset();
                }}
              />
            </Field>
            <Button variant="outline" className="self-start" disabled={!reply.trim() || parse.isPending} onClick={() => parse.mutate(reply)}>
              Read reply
            </Button>
          </>
        )}
        <ErrorText error={parse.error} />
        {parse.data && !parse.data.ok && (
          <>
            <ErrorText
              error={new Error(`This reply could not be used. Your pasted text is kept.\n${parse.data.errors.map((e) => `• ${e}`).join("\n")}`)}
            />
            <Button
              variant="secondary"
              className="self-start"
              onClick={() => parse.data && !parse.data.ok && repair.mutate(parse.data.errors)}
            >
              Copy repair prompt
            </Button>
            {ai && (
              <Button
                variant="secondary"
                className="self-start"
                disabled={ask.isPending}
                onClick={() => parse.data && !parse.data.ok && ask.mutate({ repair: { reply, errors: parse.data.errors } })}
              >
                Let the AI fix it
              </Button>
            )}
            <ErrorText error={repair.error} />
          </>
        )}
      </CardContent>
    </Card>
  );
  // A built post is revised in place: comment on it, copy, paste the reply.
  const built = stage === "build" && accepted !== undefined;
  const review =
    built && !dirty
      ? {
          revision: { value: revision, onChange: setRevision },
          action: (
            <>
              <Button
                className="self-start"
                disabled={prompt.isPending || allChanges(revision).length === 0}
                onClick={() => prompt.mutate({ changes: allChanges(revision) })}
              >
                {prompt.isPending && <Spinner data-icon="inline-start" />}
                Copy revision prompt
              </Button>
              {revisionCopy.result}
              {ai && (
                <Button
                  variant="secondary"
                  className="self-start"
                  disabled={ask.isPending || allChanges(revision).length === 0}
                  onClick={() => ask.mutate({ changes: allChanges(revision) })}
                >
                  {ask.isPending && <Spinner data-icon="inline-start" />}
                  Send revision to AI
                </Button>
              )}
              {asking}
              {replyCard()}
            </>
          ),
        }
      : {};

  return (
    <section className="flex flex-col gap-4">
      {isStale(draft, stage) && (
        <Notice title="Out of date">
          An earlier step changed. Review this and accept it again, or copy a new prompt. Nothing was deleted.
        </Notice>
      )}
      {stage === "research" && <Notice>Use an AI chat with web search switched on. Open each link before ticking "Checked".</Notice>}
      {stage === "build" && unchecked.length > 0 && (
        <Notice>Findings not checked yet: {unchecked.map((f) => f.id).join(", ")}. Check them in the Research step.</Notice>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button
          variant={built ? "outline" : "default"}
          size={built ? "sm" : "default"}
          disabled={prompt.isPending}
          onClick={() => prompt.mutate({})}
        >
          {prompt.isPending && !built && <Spinner data-icon="inline-start" />}
          {built ? "Copy full build prompt" : "Copy prompt"}
        </Button>
        {ai && (
          <Button
            variant="secondary"
            size={built ? "sm" : "default"}
            disabled={ask.isPending}
            onClick={() => ask.mutate(note.trim() ? { note } : {})}
          >
            {ask.isPending && <Spinner data-icon="inline-start" />}
            {built ? "Rebuild with AI" : "Generate with AI"}
          </Button>
        )}
        {ai && built && !thread && (
          <Button variant="outline" size="sm" disabled={dirty || look.isPending} onClick={() => look.mutate()}>
            {look.isPending && <Spinner data-icon="inline-start" />}
            Check slides with AI
          </Button>
        )}
        {accepted !== undefined && stage !== "build" && (
          <>
            <Input
              aria-label="Note for regenerating"
              className="max-w-sm"
              placeholder="What should change?"
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
            <Button variant="outline" disabled={!note.trim() || prompt.isPending} onClick={() => prompt.mutate({ note })}>
              Regenerate with a note
            </Button>
          </>
        )}
        {accepted !== undefined && (
          <>
            <Button size="sm" variant="ghost" onClick={() => exportStage.mutate("markdown")}>
              Copy as text
            </Button>
            <Button size="sm" variant="ghost" onClick={() => exportStage.mutate("xml")}>
              Export XML
            </Button>
          </>
        )}
      </div>
      <ErrorText error={prompt.error ?? exportStage.error} />
      {copied}
      {!review.action && asking}

      {!review.action && replyCard()}

      {preview && (
        <>
          <Notice>Preview of the reply. Nothing is saved until you press Accept.</Notice>
          {preview.requestWarning && <Notice>{preview.requestWarning}</Notice>}
          {preview.warnings.map((warning, i) => (
            <Notice key={i}>{warning}</Notice>
          ))}
          {changed.length > 0 && <Notice title="Changed">{changed.join(", ")}</Notice>}
        </>
      )}
      {aiNotes && <Notice title="Note from the AI">{aiNotes}</Notice>}

      {built && dirty && !preview && <Notice>Accept or discard your edits to comment and ask for a revision.</Notice>}
      {value !== undefined && (
        <>
          {stage === "expansion" && <ExpansionForm value={value as StageData["expansion"]} onChange={setForm} />}
          {stage === "research" && <ResearchForm value={value as StageData["research"]} onChange={setForm} />}
          {stage === "brief" && <BriefForm value={value as StageData["brief"]} onChange={setForm} findings={findings} />}
          {stage === "build" &&
            (thread ? (
              <ThreadForm value={value as ThreadData} onChange={setForm} draft={draft} limits={limits} {...review} />
            ) : (
              <CarouselForm value={value as CarouselData} onChange={setForm} draft={draft} limits={limits} {...review} />
            ))}

          {(stage === "expansion" || stage === "build") && (
            <div className="flex flex-wrap gap-3">
              {cards
                .filter((group) => group.options.length > 0 && (!group.archived || decisions[group.id]))
                .map((group) => (
                  <Label key={group.id}>
                    {group.name}
                    <NativeSelect
                      size="sm"
                      value={decisions[group.id] ?? ""}
                      onChange={(e) => setPicked({ ...picked, [group.id]: e.target.value })}
                    >
                      <NativeSelectOption value="">none</NativeSelectOption>
                      {group.options
                        .filter((option) => !option.archived || decisions[group.id] === option.id)
                        .map((option) => (
                          <NativeSelectOption key={option.id} value={option.id}>
                            {option.name}
                          </NativeSelectOption>
                        ))}
                    </NativeSelect>
                  </Label>
                ))}
            </div>
          )}

          <div className="flex items-center gap-3">
            <Button disabled={accept.isPending || (!dirty && !isStale(draft, stage))} onClick={() => accept.mutate()}>
              Accept {STAGE_LABELS[stage].toLowerCase()}
            </Button>
            {dirty && (
              <>
                <Button variant="outline" onClick={discard}>
                  Discard changes
                </Button>
                <span className="text-sm text-muted-foreground">Unsaved changes</span>
              </>
            )}
          </div>
          <ErrorText error={accept.error} />
        </>
      )}
    </section>
  );
}
