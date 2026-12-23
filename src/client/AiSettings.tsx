import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { type Ai, useAi } from "./ai.ts";
import { root } from "./api.ts";
import { ErrorText, Pick, TextField } from "./shared.tsx";

const DEFAULTS = {
  anthropic: { baseUrl: "https://api.anthropic.com", model: "claude-opus-5-6" },
  openai: { baseUrl: "https://api.openai.com/v1", model: "" },
};

function Form({ saved }: { saved: Ai | null }) {
  const queryClient = useQueryClient();
  const [value, setValue] = useState<Omit<Ai, "hasKey">>(saved ?? { provider: "anthropic", ...DEFAULTS.anthropic });
  const [apiKey, setApiKey] = useState("");
  const set = (patch: Partial<typeof value>) => {
    setValue({ ...value, ...patch });
    save.reset();
    test.reset();
  };
  const save = useMutation({
    mutationFn: () => {
      const { provider, baseUrl, model } = value;
      return root<Ai>("/api/ai", "PUT", { provider, baseUrl, model, apiKey });
    },
    onSuccess: (ai) => {
      queryClient.setQueryData(["ai"], ai);
      setApiKey("");
    },
  });
  const test = useMutation({ mutationFn: () => root<{ text: string }>("/api/ai/test", "POST", {}) });
  const forget = useMutation({
    mutationFn: () => root<null>("/api/ai", "DELETE"),
    onSuccess: () => queryClient.setQueryData(["ai"], null),
  });
  return (
    <FieldGroup>
      <Pick
        label="Service"
        value={value.provider}
        options={[["anthropic", "Claude (Anthropic)"], ["openai", "OpenAI-compatible (OpenAI, OpenRouter, Groq, Ollama…)"]]}
        onChange={(provider) => set({ provider: provider as Ai["provider"], ...DEFAULTS[provider as Ai["provider"]] })}
      />
      <TextField label="Base URL" rows={1} value={value.baseUrl} onChange={(baseUrl) => set({ baseUrl })} />
      <TextField label="Model" rows={1} value={value.model} onChange={(model) => set({ model })} placeholder="The model's exact name" />
      <Field>
        <FieldLabel htmlFor="api-key">API key</FieldLabel>
        <Input
          id="api-key"
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => {
            setApiKey(e.target.value);
            save.reset();
          }}
          placeholder={saved?.hasKey ? "A key is saved. Type a new one to replace it." : ""}
        />
        <FieldDescription>
          Kept in workspace/ai.json on this computer, shared by all companies, and only sent to the Base URL above. Using it
          costs money on your account.
        </FieldDescription>
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          Save
        </Button>
        <Button variant="outline" disabled={!saved || test.isPending} onClick={() => test.mutate()}>
          {test.isPending && <Spinner data-icon="inline-start" />}
          Test
        </Button>
        {saved && (
          <Button variant="ghost" onClick={() => confirm("Remove the saved key?") && forget.mutate()}>
            Remove key
          </Button>
        )}
        {save.isSuccess && <span className="text-sm text-muted-foreground">Saved</span>}
        {test.data && <span className="text-sm text-muted-foreground">It answered: {test.data.text}</span>}
      </div>
      <ErrorText error={save.error ?? test.error ?? forget.error} />
    </FieldGroup>
  );
}

export function AiSettings() {
  const ai = useAi();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Text model, with your own key</CardTitle>
        <CardDescription>
          Optional. With a key, each post gets a "Run everything with AI" button. Without one, you copy and paste as before.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {ai.isPending ? <Spinner /> : <Form saved={ai.data ?? null} />}
        <ErrorText error={ai.error} />
      </CardContent>
    </Card>
  );
}
