import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Spinner } from "@/components/ui/spinner";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Post } from "../shared/posts.ts";
import type { AssetRequest } from "../shared/schemas.ts";
import { openRequests } from "../shared/stages.ts";
import { canGenerate, generatePicture, useTools } from "./ai.ts";
import { api, companyUrl, send, upload } from "./api.ts";
import { useAssets, useRefreshPosts } from "./hooks.ts";
import { ErrorText, Notice, Pick, TextField, useCopy } from "./shared.tsx";

function ImageUpload(props: { post: Post; requestId?: string; replace?: string; description: string; label: string }) {
  const { post, requestId, replace } = props;
  const refresh = useRefreshPosts();
  const [file, setFile] = useState<File>();
  const [description, setDescription] = useState(props.description);
  const [source, setSource] = useState("");
  const [library, setLibrary] = useState(false);
  const save = useMutation({
    mutationFn: () =>
      upload(`/api/drafts/${post.id}/images`, {
        file: file!,
        description,
        source,
        library: String(library),
        ...(requestId ? { requestId } : {}),
        ...(replace ? { replace } : {}),
      }),
    onSuccess: async () => {
      setFile(undefined);
      await refresh();
    },
  });
  return (
    <div className="flex flex-col gap-2">
      <Input type="file" aria-label={`${props.label}: choose a file`} accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => setFile(e.target.files?.[0])} />
      {file && (
        <>
          <TextField label="Description (the AI only sees this)" value={description} onChange={setDescription} max={500} />
          <TextField label="Source or licence (optional)" rows={1} value={source} onChange={setSource} />
          <Label>
            <Checkbox checked={library} onCheckedChange={setLibrary} />
            Also save to the asset library
          </Label>
          <Button className="self-start" disabled={!description.trim() || save.isPending} onClick={() => save.mutate()}>
            {props.label}
          </Button>
        </>
      )}
      <ErrorText error={save.error} />
    </div>
  );
}

function Request({ post, request }: { post: Post; request: AssetRequest }) {
  const refresh = useRefreshPosts();
  const assets = useAssets().data ?? [];
  const { copy, result } = useCopy();
  const state = post.requestState[request.id];
  const images = useTools().data?.image.enabled;
  const make = useMutation({ mutationFn: () => generatePicture(post.id, request.id), onSuccess: () => refresh() });
  const answer = useMutation({
    mutationFn: (body: { status: string; assetId?: string }) => send("PUT", `/api/drafts/${post.id}/requests/${request.id}`, body),
    onSuccess: () => refresh(),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex flex-wrap items-center gap-2">
          Slide {request.slide} <Badge variant="outline">{request.type}</Badge>
          {request.ratio && <Badge variant="outline">{request.ratio}</Badge>}
          <Badge variant={state ? "secondary" : "destructive"}>{state ? state.status : "open"}</Badge>
        </CardTitle>
        <CardDescription>{request.why}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <p className="text-sm">{request.what}</p>
        <p className="text-sm text-muted-foreground">Without it: {request.fallback}</p>
        {request.type === "generate" && request.prompt && (
          <Button variant="outline" className="self-start" onClick={() => void copy(request.prompt)}>
            Copy image prompt
          </Button>
        )}
        {request.type === "stock" && <Notice>Check the licence before using a stock picture, and note the source.</Notice>}
        {result}
        {state ? (
          <Button variant="ghost" className="self-start" onClick={() => answer.mutate({ status: "open" })}>
            Change this answer
          </Button>
        ) : (
          <>
            {images && canGenerate(request.type) && (
              <Button className="self-start" disabled={make.isPending} onClick={() => make.mutate()}>
                {make.isPending && <Spinner data-icon="inline-start" />}
                Generate this picture
              </Button>
            )}
            <ImageUpload post={post} requestId={request.id} description={request.what} label="Upload" />
            <div className="flex flex-wrap items-end gap-2">
              <Pick
                label="Or pick from the library"
                value=""
                options={[["", "Choose"], ...assets.filter((a) => !a.archived).map((a): [string, string] => [a.id, `${a.id}: ${a.description.slice(0, 50)}`])]}
                onChange={(assetId) => assetId && answer.mutate({ status: "fulfilled", assetId })}
              />
              <Button variant="outline" onClick={() => answer.mutate({ status: "skipped" })}>
                Skip, use the fallback
              </Button>
            </div>
          </>
        )}
        <ErrorText error={answer.error ?? make.error} />
      </CardContent>
    </Card>
  );
}

export function AssetStep({ post }: { post: Post }) {
  const refresh = useRefreshPosts();
  const requests = post.brief?.data.assetRequests ?? [];
  const skipAll = useMutation({
    mutationFn: () => api(`/api/drafts/${post.id}/requests/skip-all`, { method: "POST" }),
    onSuccess: () => refresh(),
  });
  const remove = useMutation({
    mutationFn: (image: string) => api(`/api/drafts/${post.id}/images/${image}`, { method: "DELETE" }),
    onSuccess: () => refresh(),
  });
  return (
    <section className="flex flex-col gap-4">
      {requests.length === 0 && <Notice>The brief asked for no pictures. You can still add your own below.</Notice>}
      {openRequests(post).length > 1 && (
        <Button variant="outline" className="self-start" onClick={() => skipAll.mutate()}>
          Skip all assets
        </Button>
      )}
      {requests.map((request) => (
        <Request key={request.id} post={post} request={request} />
      ))}
      <Card>
        <CardHeader>
          <CardTitle>Images of this post</CardTitle>
          <CardDescription>Only this post uses them.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-4 sm:grid-cols-3">
            {post.images.map((image) => (
              <div key={image.id} className="flex flex-col gap-2">
                <img src={`${companyUrl(`/draft-files/${post.id}/${image.id}`)}?v=${post.updatedAt}`} alt={image.description} className="h-32 rounded-md bg-muted object-contain" />
                <p className="text-sm">
                  {image.id}: {image.description}
                </p>
                <ImageUpload post={post} replace={image.id} description={image.description} label="Replace" />
                <Button size="sm" variant="ghost" onClick={() => confirm(`Remove ${image.id}?`) && remove.mutate(image.id)}>
                  Remove
                </Button>
              </div>
            ))}
          </div>
          <ImageUpload key={post.images.length} post={post} description="" label="Add image" />
          <ErrorText error={skipAll.error ?? remove.error} />
        </CardContent>
      </Card>
    </section>
  );
}
