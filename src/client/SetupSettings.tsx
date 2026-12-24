import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import type { Setup } from "../server/settings.ts";
import { api, send } from "./api.ts";
import { ErrorText, Notice, TextField, useCopy } from "./shared.tsx";

const TEXTS = [
  ["company", "About your company"],
  ["guide", "Voice and visual guide"],
  ["copywriting", "Copywriting rules"],
  ["handle", "Handle"],
  ["language", "Content language"],
  ["headingFont", "Heading font"],
  ["bodyFont", "Body font"],
] as const;

/** Copy one prompt, answer the AI's questions there, paste the result back. With `revise`, the prompt carries what is saved now. */
export function SetupInterview({ revise = false }: { revise?: boolean }) {
  const queryClient = useQueryClient();
  const { copy, result } = useCopy();
  const [reply, setReply] = useState("");
  const [setup, setSetup] = useState<Setup>();
  const [comment, setComment] = useState("");
  const prompt = useMutation({
    mutationFn: () =>
      revise
        ? send<{ prompt: string }>("POST", "/api/setup/revise-prompt", { comment })
        : api<{ prompt: string }>("/api/setup/prompt", { method: "POST" }),
    onSuccess: (r) => copy(r.prompt),
  });
  const parse = useMutation({
    mutationFn: () => send<{ setup: Setup; notes: string; warnings: string[] }>("POST", "/api/setup/parse", { text: reply }),
    onSuccess: (r) => setSetup(r.setup),
  });
  const apply = useMutation({
    mutationFn: () => send<{ warnings: string[] }>("POST", "/api/setup/apply", setup),
    onSuccess: async () => {
      setSetup(undefined);
      setReply("");
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{revise ? "Revise your setup" : "Set up with an AI interview"}</CardTitle>
        <CardDescription>
          {revise
            ? "For changes to what is saved now. 1. Write what should change. 2. Copy the prompt, which includes your current details, into any AI chat. 3. Paste its final reply here."
            : "1. Copy the prompt and paste it into any AI chat. 2. Answer its questions. 3. When you are happy, paste its final reply here."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {revise && (
          <TextField label="What should change?" rows={4} value={comment} onChange={setComment} placeholder="For example: we now sell to cafés too, and the voice should be less formal." />
        )}
        <Button className="self-start" onClick={() => prompt.mutate()}>
          {revise ? "Copy revision prompt" : "Copy setup prompt"}
        </Button>
        {result}
        <Textarea aria-label={revise ? "Paste the revision reply" : "Paste the setup reply"} placeholder="Paste the final reply here" className="max-h-48 min-h-24 font-mono" value={reply} onChange={(e) => setReply(e.target.value)} />
        <Button variant="outline" className="self-start" disabled={!reply.trim()} onClick={() => parse.mutate()}>
          Read reply
        </Button>
        {parse.data?.warnings.map((w) => <Notice key={w}>{w}</Notice>)}
        {parse.data?.notes && <Notice title="Note from the AI">{parse.data.notes}</Notice>}
        {setup && (
          <>
            <Notice>Check and edit. Nothing is saved until you press Save setup. Empty fields keep what you have.</Notice>
            {TEXTS.map(([key, label]) => (
              <TextField
                key={key}
                label={label}
                rows={key === "company" || key === "guide" || key === "copywriting" ? 6 : 1}
                value={setup[key]}
                placeholder="Left as it is"
                onChange={(v) => setSetup({ ...setup, [key]: v })}
              />
            ))}
            <div className="flex flex-wrap gap-2 text-sm">
              {setup.colors.map((c) => (
                <span key={c.name} className="flex items-center gap-1 rounded-md border px-2 py-1">
                  <span className="size-4 rounded" style={{ background: c.hex }} />
                  {c.name} {c.role}
                </span>
              ))}
            </div>
            {setup.pillars.length > 0 && <p className="text-sm">Content pillars: {setup.pillars.map((p) => p.name).join(", ")}</p>}
            <Button className="self-start" disabled={apply.isPending} onClick={() => apply.mutate()}>
              Save setup
            </Button>
          </>
        )}
        {apply.data && <Notice>Saved. {apply.data.warnings.join(" ")}</Notice>}
        <ErrorText error={prompt.error ?? parse.error ?? apply.error} />
      </CardContent>
    </Card>
  );
}
