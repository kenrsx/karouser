import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { api, send } from "./api.ts";
import { ErrorText, Notice, Pick } from "./shared.tsx";

type Prompt = { name: string; text: string; original: string; custom: boolean; placeholders: string[] };

const LABELS: Record<string, string> = {
  setup: "Setup interview",
  "setup-revise": "Setup revision",
  cards: "Decision cards",
  expansion: "Expansion",
  research: "Research",
  brief: "Brief",
  carousel: "Build: carousel",
  thread: "Build: text post",
  revise: "Revision (added to the build prompt)",
  repair: "Repair a broken reply",
  plan: "Content plan",
  report: "Report",
  suggest: "Suggestions",
};

function Editor({ prompt }: { prompt: Prompt }) {
  const queryClient = useQueryClient();
  const [edit, setEdit] = useState<string>();
  const save = useMutation({
    mutationFn: (text: string | null) => send<Prompt[]>("PUT", `/api/prompts/${prompt.name}`, { text }),
    onSuccess: (prompts) => {
      queryClient.setQueryData(["prompts"], prompts);
      setEdit(undefined);
    },
  });
  return (
    <>
      <p className="text-sm">
        Placeholders you can use: {prompt.placeholders.map((p) => `{{${p}}}`).join("  ")}. Keep the XML tag names: the app
        reads replies by them.
      </p>
      {prompt.custom && <Badge variant="secondary">customised</Badge>}
      <Textarea aria-label="Prompt text" className="max-h-[32rem] min-h-80 font-mono text-xs" value={edit ?? prompt.text} onChange={(e) => setEdit(e.target.value)} />
      <div className="flex gap-2">
        <Button disabled={edit === undefined || save.isPending} onClick={() => save.mutate(edit!)}>
          Save prompt
        </Button>
        <Button variant="outline" disabled={!prompt.custom} onClick={() => confirm("Go back to the built-in prompt? Your changes to this one are lost.") && save.mutate(null)}>
          Reset to built-in
        </Button>
      </div>
      <ErrorText error={save.error} />
    </>
  );
}

export function AdvancedSettings() {
  const prompts = useQuery({ queryKey: ["prompts"], queryFn: () => api<Prompt[]>("/api/prompts") });
  const [name, setName] = useState("carousel");
  const prompt = prompts.data?.find((p) => p.name === name);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Advanced: prompts</CardTitle>
        <CardDescription>Change what is copied into your AI chat. Each company keeps its own versions.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <Notice>You do not need this to use Karouser.</Notice>
        <Pick label="Prompt" value={name} onChange={setName} options={(prompts.data ?? []).map((p): [string, string] => [p.name, `${LABELS[p.name] ?? p.name}${p.custom ? " (customised)" : ""}`])} />
        {prompt && <Editor key={prompt.name} prompt={prompt} />}
        <ErrorText error={prompts.error} />
      </CardContent>
    </Card>
  );
}
