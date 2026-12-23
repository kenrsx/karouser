import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { type Tools, useAi, useTools } from "./ai.ts";
import { root } from "./api.ts";
import { ErrorText, Pick, TextField } from "./shared.tsx";

const SEARCH_URLS = { off: "", claude: "", tavily: "https://api.tavily.com", brave: "https://api.search.brave.com" };

function KeyField(props: { id: string; label: string; saved: boolean; value: string; onChange: (v: string) => void }) {
  return (
    <Field>
      <FieldLabel htmlFor={props.id}>{props.label}</FieldLabel>
      <Input
        id={props.id}
        type="password"
        autoComplete="off"
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        placeholder={props.saved ? "A key is saved. Type a new one to replace it." : ""}
      />
    </Field>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <Label>
      <Checkbox checked={checked} onCheckedChange={onChange} />
      {label}
    </Label>
  );
}

function Form({ saved }: { saved: Tools }) {
  const queryClient = useQueryClient();
  const provider = useAi().data?.provider;
  const [value, setValue] = useState(saved);
  const [keys, setKeys] = useState({ search: "", image: "" });
  const save = useMutation({
    mutationFn: () => {
      const { search, image, check } = value;
      return root<Tools>("/api/tools", "PUT", {
        search: { service: search.service, baseUrl: search.baseUrl, readPages: search.readPages, apiKey: keys.search },
        image: { enabled: image.enabled, baseUrl: image.baseUrl, model: image.model, size: image.size, apiKey: keys.image },
        check,
      });
    },
    onSuccess: (tools) => {
      queryClient.setQueryData(["tools"], tools);
      setValue(tools);
      setKeys({ search: "", image: "" });
    },
  });
  const change = (next: Tools) => {
    setValue(next);
    save.reset();
  };
  const { search, image, check } = value;
  const setSearch = (patch: Partial<Tools["search"]>) => change({ ...value, search: { ...search, ...patch } });
  const setImage = (patch: Partial<Tools["image"]>) => change({ ...value, image: { ...image, ...patch } });
  const setCheck = (patch: Partial<Tools["check"]>) => change({ ...value, check: { ...check, ...patch } });
  const external = search.service !== "off" && search.service !== "claude";

  return (
    <FieldGroup>
      <h3 className="font-medium">Web search for research</h3>
      <Pick
        label="Search with"
        value={search.service}
        options={[["claude", "Claude's own search (Claude only)"], ["tavily", "Tavily (simplest, free key)"], ["brave", "Brave Search"], ["off", "No search"]]}
        onChange={(service) => setSearch({ service: service as Tools["search"]["service"], baseUrl: SEARCH_URLS[service as keyof typeof SEARCH_URLS] })}
      />
      {search.service === "claude" && provider === "openai" && (
        <p className="text-sm text-destructive">
          Your text model is not Claude, so research runs without any search. Pick Tavily or Brave.
        </p>
      )}
      {external && (
        <>
          <TextField label="Search address" rows={1} value={search.baseUrl} onChange={(baseUrl) => setSearch({ baseUrl })} />
          <KeyField id="search-key" label="Search API key" saved={search.hasKey} value={keys.search} onChange={(v) => { setKeys({ ...keys, search: v }); save.reset(); }} />
          <Toggle label="Let the AI open the pages it finds" checked={search.readPages} onChange={(readPages) => setSearch({ readPages })} />
          <p className="text-sm text-muted-foreground">The model must support tools. Search words are sent to this service.</p>
        </>
      )}

      <h3 className="font-medium">Image generation</h3>
      <Toggle label="Make the pictures the brief asks for" checked={image.enabled} onChange={(enabled) => setImage({ enabled })} />
      {image.enabled && (
        <>
          <p className="text-sm text-muted-foreground">
            Its own service and key, separate from the text model. It must offer an OpenAI-style images endpoint. Logos,
            screenshots and photos of real things are never generated.
          </p>
          <TextField label="Image base URL" rows={1} value={image.baseUrl} onChange={(baseUrl) => setImage({ baseUrl })} />
          <TextField label="Image model" rows={1} value={image.model} onChange={(model) => setImage({ model })} placeholder="The model's exact name" />
          <KeyField id="image-key" label="Image API key" saved={image.hasKey} value={keys.image} onChange={(v) => { setKeys({ ...keys, image: v }); save.reset(); }} />
          <TextField label="Picture size (leave empty to follow the brief)" rows={1} value={image.size} onChange={(size) => setImage({ size })} placeholder="1024x1536" />
        </>
      )}

      <h3 className="font-medium">Self-check of slides</h3>
      <Toggle label="After building, have the AI fix slides that don't fit or are unreadable" checked={check.enabled} onChange={(enabled) => setCheck({ enabled })} />
      {check.enabled && (
        <>
          <Toggle label="Also send pictures of the slides (needs a model that can see images, costs more)" checked={check.screenshots} onChange={(screenshots) => setCheck({ screenshots })} />
          <Pick label="Rounds at most" value={String(check.rounds)} options={[["1", "1"], ["2", "2"], ["3", "3"]]} onChange={(v) => setCheck({ rounds: Number(v) })} />
        </>
      )}

      <div className="flex items-center gap-2">
        <Button disabled={save.isPending} onClick={() => save.mutate()}>
          Save tools
        </Button>
        {save.isSuccess && <span className="text-sm text-muted-foreground">Saved</span>}
      </div>
      <ErrorText error={save.error} />
    </FieldGroup>
  );
}

export function ToolSettings() {
  const tools = useTools();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Tools</CardTitle>
        <CardDescription>What the AI may do during a run with your key. Kept in workspace/tools.json.</CardDescription>
      </CardHeader>
      <CardContent>
        {tools.data ? <Form saved={tools.data} /> : <Spinner />}
        <ErrorText error={tools.error} />
      </CardContent>
    </Card>
  );
}
