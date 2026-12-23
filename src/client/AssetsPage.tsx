import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import type { Asset } from "../shared/schemas.ts";
import { api, companyUrl, send } from "./api.ts";
import { useAssets } from "./hooks.ts";
import { ErrorText, Notice, TextField } from "./shared.tsx";

const splitTags = (tags: string) => tags.split(",").map((t) => t.trim()).filter(Boolean);
const HINT = "Say what is in the picture and when to use it. The AI never sees the file, only these words.";

function Upload() {
  const queryClient = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File>();
  const [description, setDescription] = useState("");
  const [tags, setTags] = useState("");
  const upload = useMutation({
    mutationFn: () => {
      const body = new FormData();
      body.set("file", file!);
      body.set("description", description);
      body.set("tags", tags);
      return api<Asset>("/api/assets", { method: "POST", body });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["assets"] });
      setFile(undefined);
      setDescription("");
      setTags("");
      if (input.current) input.current.value = "";
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Add an asset</CardTitle>
        <CardDescription>Product photos, team pictures, screenshots: anything slides may reuse. PNG, JPEG or WebP, up to 10 MB.</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="asset-file">Image file</FieldLabel>
            <Input
              id="asset-file"
              ref={input}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/svg+xml"
              onChange={(e) => setFile(e.target.files?.[0])}
            />
          </Field>
          <TextField label="Description (required)" value={description} onChange={setDescription} description={HINT} max={500} />
          <TextField label="Tags (separated by commas)" rows={1} value={tags} onChange={setTags} />
          <Button className="self-start" disabled={!file || !description.trim() || upload.isPending} onClick={() => upload.mutate()}>
            Upload
          </Button>
          <ErrorText error={upload.error} />
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

function AssetCard({ asset }: { asset: Asset }) {
  const queryClient = useQueryClient();
  const [edit, setEdit] = useState<{ description: string; tags: string } | null>(null);
  const value = edit ?? { description: asset.description, tags: asset.tags.join(", ") };
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["assets"] });
  const save = useMutation({
    mutationFn: (archived: boolean) =>
      send<Asset>("PUT", `/api/assets/${asset.id}`, { description: value.description, tags: splitTags(value.tags), archived }),
    onSuccess: async () => {
      await refresh();
      setEdit(null);
    },
  });
  const remove = useMutation({
    mutationFn: () => api(`/api/assets/${asset.id}`, { method: "DELETE" }),
    onSuccess: refresh,
  });
  return (
    <Card size="sm">
      <CardContent>
        <FieldGroup>
          <img src={companyUrl(`/asset-files/${asset.id}`)} alt={asset.description} className="h-40 w-full rounded-md bg-muted object-contain" />
          <div className="flex gap-2">
            <Badge variant="outline">{asset.id}</Badge>
            <Badge variant="outline">
              {asset.width}x{asset.height}
            </Badge>
            {asset.archived && <Badge variant="secondary">archived</Badge>}
          </div>
          <TextField label="Description" value={value.description} onChange={(description) => setEdit({ ...value, description })} />
          <TextField label="Tags" rows={1} value={value.tags} onChange={(tags) => setEdit({ ...value, tags })} />
          <div className="flex gap-2">
            <Button size="sm" disabled={!edit || !value.description.trim()} onClick={() => save.mutate(Boolean(asset.archived))}>
              Save
            </Button>
            {asset.archived ? (
              <Button size="sm" variant="outline" onClick={() => save.mutate(false)}>
                Restore
              </Button>
            ) : (
              <Button
                size="sm"
                variant="destructive"
                onClick={() => confirm(`Delete ${asset.id}? If a carousel uses it, it is archived instead.`) && remove.mutate()}
              >
                Delete
              </Button>
            )}
          </div>
          <ErrorText error={save.error ?? remove.error} />
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

export function AssetsPage() {
  const assets = useAssets();
  return (
    <main className="flex flex-col gap-4">
      <Upload />
      <ErrorText error={assets.error} />
      {assets.data?.length === 0 && <Notice>No assets yet. Carousels work with text alone, so this is optional.</Notice>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {assets.data?.map((asset) => (
          <AssetCard key={asset.id} asset={asset} />
        ))}
      </div>
    </main>
  );
}
