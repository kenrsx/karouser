import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import type { CardGroup } from "../shared/schemas.ts";
import { send } from "./api.ts";
import { ErrorText, Notice, TextField, useCopy } from "./shared.tsx";

type Parsed = { cards: CardGroup[]; changes: string[]; notes: string; warnings: string[] };

/** Fills or edits the decision cards through an AI chat, apart from the setup interview. */
export function CardsAssistant() {
  const queryClient = useQueryClient();
  const { copy, result } = useCopy();
  const [comment, setComment] = useState("");
  const [reply, setReply] = useState("");
  const prompt = useMutation({
    mutationFn: () => send<{ prompt: string }>("POST", "/api/cards/prompt", { comment }),
    onSuccess: (r) => copy(r.prompt),
  });
  const parse = useMutation({ mutationFn: () => send<Parsed>("POST", "/api/cards/parse", { text: reply }) });
  const apply = useMutation({
    mutationFn: (cards: CardGroup[]) => send("PUT", "/api/settings", { cards }),
    onSuccess: async () => {
      parse.reset();
      setReply("");
      await queryClient.invalidateQueries({ queryKey: ["settings"] });
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Fill or edit the cards with an AI</CardTitle>
        <CardDescription>
          1. Write what you want, or leave it empty to be asked. 2. Copy the prompt, which includes your current cards, into
          any AI chat. 3. Paste its final reply here.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <TextField label="What do you want?" rows={3} value={comment} onChange={setComment} placeholder="For example: add a card for the tone of each post." />
        <Button className="self-start" onClick={() => prompt.mutate()}>
          Copy cards prompt
        </Button>
        {result}
        <Textarea
          aria-label="Paste the cards reply"
          placeholder="Paste the final reply here"
          className="max-h-48 min-h-24 font-mono"
          value={reply}
          onChange={(e) => {
            setReply(e.target.value);
            parse.reset();
            apply.reset();
          }}
        />
        <Button variant="outline" className="self-start" disabled={!reply.trim()} onClick={() => parse.mutate()}>
          Read reply
        </Button>
        {parse.data?.warnings.map((w) => <Notice key={w}>{w}</Notice>)}
        {parse.data?.notes && <Notice title="Note from the AI">{parse.data.notes}</Notice>}
        {parse.data && parse.data.changes.length === 0 && <Notice>The reply changes nothing.</Notice>}
        {parse.data && parse.data.changes.length > 0 && (
          <>
            <ul className="list-disc pl-5 text-sm">
              {parse.data.changes.map((change, i) => (
                <li key={i}>{change}</li>
              ))}
            </ul>
            <p className="text-sm text-muted-foreground">Nothing is saved yet. Anything a post already uses is archived, not removed.</p>
            <Button className="self-start" disabled={apply.isPending} onClick={() => apply.mutate(parse.data.cards)}>
              Save these changes
            </Button>
          </>
        )}
        {apply.isSuccess && <Notice>Saved.</Notice>}
        <ErrorText error={prompt.error ?? parse.error ?? apply.error} />
      </CardContent>
    </Card>
  );
}
