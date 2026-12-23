import { useMutation } from "@tanstack/react-query";
import { DownloadIcon } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { localDay } from "../shared/dates.ts";
import { formatRate, rateOf } from "../shared/insights.ts";
import type { Post } from "../shared/posts.ts";
import { type Channel, type Publication, PLATFORM_LABELS } from "../shared/schemas.ts";
import { type CarouselData, isThread } from "../shared/stages.ts";
import { api, companyUrl, send } from "./api.ts";
import { useChannels, useRefreshPosts, useSettings } from "./hooks.ts";
import { InstagramPreview } from "./InstagramPreview.tsx";
import { SlidePreviews } from "./previews.tsx";
import { ErrorText, Notice, Pick, TextField, useCopy } from "./shared.tsx";

// <input type="datetime-local"> wants local time without a zone.
const toLocal = (iso?: string) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${localDay(d)}T${d.toTimeString().slice(0, 5)}`;
};
const toIso = (local: string) => (local ? new Date(local).toISOString() : undefined);

function PublicationCard(props: { publication: Publication; channel?: Channel; save: (p: Publication | null) => void }) {
  const { publication, channel, save } = props;
  const config = useSettings().data?.config;
  const [edit, setEdit] = useState<Publication>();
  const [asOf, setAsOf] = useState(localDay());
  const [values, setValues] = useState<Record<string, string>>({});
  const value = edit ?? publication;
  const set = (patch: Partial<Publication>) => setEdit({ ...value, ...patch });
  const addNumbers = () => {
    const entered = Object.fromEntries(Object.entries(values).flatMap(([k, v]) => (v.trim() === "" ? [] : [[k, Number(v)]])));
    const existing = value.snapshots.find((s) => s.asOf === asOf);
    const snapshots = [...value.snapshots.filter((s) => s.asOf !== asOf), { asOf, values: { ...existing?.values, ...entered } }];
    save({ ...value, snapshots: snapshots.sort((a, b) => a.asOf.localeCompare(b.asOf)) });
    setValues({});
    setEdit(undefined);
  };
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>{channel ? `${PLATFORM_LABELS[channel.platform]} @${channel.username}` : publication.channelId}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-3">
          <label className="flex flex-col gap-1 text-sm">
            Planned for
            <Input type="datetime-local" value={toLocal(value.scheduledAt)} onChange={(e) => set({ scheduledAt: toIso(e.target.value) })} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            Posted at
            <Input type="datetime-local" value={toLocal(value.postedAt)} onChange={(e) => set({ postedAt: toIso(e.target.value) })} />
          </label>
        </div>
        <TextField label="Link to the post" rows={1} value={value.url ?? ""} onChange={(url) => set({ url: url || undefined })} />
        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={!edit} onClick={() => (save(value), setEdit(undefined))}>
            Save
          </Button>
          {!value.postedAt && (
            <Button size="sm" variant="secondary" onClick={() => (save({ ...value, postedAt: new Date().toISOString() }), setEdit(undefined))}>
              Posted now
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={() => confirm("Remove this publication and its numbers?") && save(null)}>
            Remove
          </Button>
        </div>
        {channel && (
          <>
            <ul className="text-sm">
              {publication.snapshots.map((s) => {
                const rate = config && rateOf(channel.platform, config.insights.metric, s.values);
                return (
                  <li key={s.asOf}>
                    <strong>{s.asOf}</strong> {Object.entries(s.values).map(([k, v]) => `${k} ${v}`).join(", ")}
                    {rate !== undefined && config && ` → ${formatRate(config.insights.metric, rate)}`}
                  </li>
                );
              })}
            </ul>
            <details>
              <summary className="cursor-pointer text-sm">Add numbers</summary>
              <div className="flex flex-wrap gap-2 pt-2">
                <label className="flex flex-col gap-1 text-sm">
                  As of
                  <Input type="date" value={asOf} onChange={(e) => setAsOf(e.target.value)} />
                </label>
                {channel.metrics.map((metric) => (
                  <label key={metric} className="flex w-28 flex-col gap-1 text-sm">
                    {metric}
                    <Input type="number" min={0} value={values[metric] ?? ""} onChange={(e) => setValues({ ...values, [metric]: e.target.value })} />
                  </label>
                ))}
                <Button className="self-end" disabled={!asOf || !Object.values(values).some(Boolean)} onClick={addNumbers}>
                  Save numbers
                </Button>
              </div>
            </details>
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Publishing({ post }: { post: Post }) {
  const { company = "" } = useParams();
  const refresh = useRefreshPosts();
  const channels = useChannels().data ?? [];
  const { copy, result } = useCopy();
  const save = useMutation({
    mutationFn: (publications: Publication[]) => send("PUT", `/api/drafts/${post.id}/publications`, publications),
    onSuccess: () => refresh(),
  });
  const data = useMutation({
    mutationFn: async (summary: boolean) =>
      copy((await api<{ text: string }>(`/api/drafts/${post.id}/postdata${summary ? "?summary=1" : ""}`)).text),
  });
  const usable = channels.filter((c) => !post.platform || c.platform === post.platform);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Publishing</CardTitle>
        <CardDescription>Post it yourself, then record where and when, and the numbers later.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {channels.length === 0 && (
          <Notice>
            <Link to={`/c/${company}/settings?tab=accounts`}>Add an account</Link> to record where this was posted.
          </Notice>
        )}
        {post.publications.map((publication) => (
          <PublicationCard
            key={publication.id}
            publication={publication}
            channel={channels.find((c) => c.id === publication.channelId)}
            save={(next) => save.mutate(post.publications.flatMap((p) => (p.id === publication.id ? (next ? [next] : []) : [p])))}
          />
        ))}
        {usable.length > 0 && (
          <Pick
            label="Add a publication on"
            value=""
            options={[["", "Choose account"], ...usable.map((c): [string, string] => [c.id, `${PLATFORM_LABELS[c.platform]} @${c.username}`])]}
            onChange={(channelId) =>
              channelId &&
              save.mutate([...post.publications, { id: `pub-${Date.now().toString(36)}`, channelId, snapshots: [] }])
            }
          />
        )}
        <div className="flex gap-2">
          <Button size="sm" variant="outline" onClick={() => data.mutate(false)}>
            Copy post data
          </Button>
          <Button size="sm" variant="outline" onClick={() => data.mutate(true)}>
            Copy summary
          </Button>
        </div>
        {result}
        <ErrorText error={save.error ?? data.error} />
      </CardContent>
    </Card>
  );
}

export function ExportStep({ post }: { post: Post }) {
  const refresh = useRefreshPosts();
  const { copy, result } = useCopy();
  const render = useMutation({
    mutationFn: () => api<{ files: string[] }>(`/api/drafts/${post.id}/render`, { method: "POST" }),
    onSuccess: () => refresh(),
  });
  const status = useMutation({
    mutationFn: (next: "draft" | "done") => send("PUT", `/api/drafts/${post.id}/status`, { status: next }),
    onSuccess: () => refresh(),
  });
  const thread = isThread(post);
  const built = thread ? post.parts.length > 0 : post.slides.length > 0;
  const used = new Set(post.brief?.data.outline.flatMap((p) => p.findingIds));
  const unchecked = post.research?.data.findings.filter((f) => used.has(f.id) && !f.checked) ?? [];
  const caption = [post.caption, post.hashtags.map((t) => `#${t}`).join(" ")].filter(Boolean).join("\n\n");
  return (
    <section className="flex flex-col gap-4">
      {!built && <Notice>Accept the build step to export. You can already record publishing below.</Notice>}
      {built && (
        <>
          {post.slidesStale && <Notice>This is out of date: an earlier step changed.</Notice>}
          {unchecked.length > 0 && <Notice>Findings not checked yet: {unchecked.map((f) => f.id).join(", ")}.</Notice>}
          {thread ? (
            <ol className="flex flex-col gap-2">
              {post.parts.map((part, i) => (
                <li key={part.id} className="flex items-start gap-2 rounded-lg border p-3">
                  <p className="flex-1 text-sm whitespace-pre-line">{part.text}</p>
                  <Button size="sm" variant="outline" onClick={() => void copy(part.text)}>
                    Copy part {i + 1}
                  </Button>
                </li>
              ))}
            </ol>
          ) : (
            <>
              {post.platform === "x" || post.platform === "threads" ? (
                <>
                  <SlidePreviews draft={post} slides={post.slides as CarouselData["slides"]} />
                  <p className="whitespace-pre-line">{caption}</p>
                </>
              ) : (
                <InstagramPreview draft={post} slides={post.slides as CarouselData["slides"]} caption={post.caption} hashtags={post.hashtags} />
              )}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button disabled={render.isPending} onClick={() => render.mutate()}>
              {render.isPending && <Spinner data-icon="inline-start" />}
              {thread ? "Export text" : "Render PNGs"}
            </Button>
            {post.renderedAt && (
              <a href={companyUrl(`/api/drafts/${post.id}/zip`)} download className={buttonVariants({ variant: "secondary" })}>
                <DownloadIcon data-icon="inline-start" />
                Download ZIP
              </a>
            )}
            {!thread && (
              <Button variant="outline" onClick={() => void copy(caption)}>
                Copy caption
              </Button>
            )}
            {post.renderedAt &&
              (post.status === "done" ? (
                <Button variant="outline" onClick={() => status.mutate("draft")}>
                  Back to draft
                </Button>
              ) : (
                <Button variant="outline" onClick={() => status.mutate("done")}>
                  Mark done
                </Button>
              ))}
          </div>
          {result}
          <ErrorText error={render.error ?? status.error} />
        </>
      )}
      <Publishing post={post} />
    </section>
  );
}
