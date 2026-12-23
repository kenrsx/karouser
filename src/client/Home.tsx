import { useMutation } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { localDay } from "../shared/dates.ts";
import { isFilterKey, matches, SORTS, sortPosts } from "../shared/filters.ts";
import { formatRate, measurements, rateOf } from "../shared/insights.ts";
import { attention, currentStage, firstLine, plannedDays, type Post, postedDays } from "../shared/posts.ts";
import { type Channel, dimensions, type Draft, PLATFORM_LABELS, PLATFORMS } from "../shared/schemas.ts";
import { cn } from "@/lib/utils";
import { api, companyUrl, send } from "./api.ts";
import { useChannels, usePosts, useRefreshPosts, useSettings } from "./hooks.ts";
import { PostContext, PostDots } from "./PostMenu.tsx";
import { ErrorText, Notice, Pick, TextField } from "./shared.tsx";

const ATTENTION = {
  requests: "asset requests open",
  numbers: "numbers missing",
  research: "research unchecked",
  stale: "out of date",
  overflow: "too long",
};

const FILTERS: [string, string, [string, string][]][] = [
  ["planned", "Planned", [["today", "Today"], ["week", "This week"], ["next-week", "Next week"], ["month", "This month"], ["overdue", "Overdue"], ["none", "No date"], ["custom", "Custom range"]]],
  ["posted", "Posted on", [["week", "This week"], ["month", "This month"], ["custom", "Custom range"], ["none", "Never"]]],
  ["progress", "Progress", [["title", "Title only"], ["not-done", "Not done"], ["idea", "Idea"], ["draft", "Draft"], ["done", "Done"]]],
  ["stage", "Step", [["expansion", "Expansion"], ["research", "Research"], ["brief", "Brief"], ["assets", "Assets"], ["build", "Build"], ["export", "Export"]]],
  ["posting", "Posting", [["not-posted", "Not posted"], ["planned", "Planned, not posted"], ["posted", "Posted"]]],
  ["platform", "Platform", [...PLATFORMS.map((p): [string, string] => [p, PLATFORM_LABELS[p]]), ["none", "Not set"]]],
  ["format", "Format", [["carousel", "Carousel"], ["text", "Text"], ["none", "Not set"]]],
  ["attention", "Needs attention", Object.entries(ATTENTION)],
];

export function QuickAdd() {
  const { company = "" } = useParams();
  const navigate = useNavigate();
  const refresh = useRefreshPosts();
  const config = useSettings().data?.config;
  const [title, setTitle] = useState("");
  const [idea, setIdea] = useState("");
  const create = useMutation({
    mutationFn: (_open: boolean) => send<Draft>("POST", "/api/drafts", { title, idea }),
    onSuccess: async (draft, open) => {
      await refresh();
      setTitle("");
      setIdea("");
      if (open) navigate(`/c/${company}/drafts/${draft.id}`);
    },
  });
  const ready = title.trim() && config && !create.isPending;
  return (
    <Card>
      <CardContent className="flex flex-col gap-3">
        <TextField label="New post title" rows={1} value={title} onChange={setTitle} placeholder="A title is enough to start" />
        <TextField label="Idea (optional)" rows={2} value={idea} onChange={setIdea} />
        <div className="flex gap-2">
          <Button disabled={!ready} onClick={() => create.mutate(true)}>
            Create and open
          </Button>
          <Button variant="outline" disabled={!ready} onClick={() => create.mutate(false)}>
            Add to the list
          </Button>
        </div>
        <ErrorText error={create.error} />
      </CardContent>
    </Card>
  );
}

function Views({ params, setParams }: { params: URLSearchParams; setParams: (p: URLSearchParams) => void }) {
  const [name, setName] = useState("");
  const [views, setViews] = useState<{ id: string; name: string; query: string }[]>();
  const load = useMutation({ mutationFn: () => api<NonNullable<typeof views>>("/api/views"), onSuccess: setViews });
  const save = useMutation({
    mutationFn: (next: NonNullable<typeof views>) => send<NonNullable<typeof views>>("PUT", "/api/views", next),
    onSuccess: (saved) => {
      setViews(saved);
      setName("");
    },
  });
  if (views === undefined && load.isIdle) load.mutate();
  return (
    <div className="flex flex-wrap items-center gap-2">
      {views?.map((view) => (
        <span key={view.id} className="flex items-center">
          <Button size="sm" variant="outline" onClick={() => setParams(new URLSearchParams(view.query))}>
            {view.name}
          </Button>
          <Button size="sm" variant="ghost" aria-label={`Remove view ${view.name}`} onClick={() => save.mutate(views.filter((v) => v.id !== view.id))}>
            ×
          </Button>
        </span>
      ))}
      {params.size > 0 && (
        <>
          <Input aria-label="View name" placeholder="Name this view" className="w-40" value={name} onChange={(e) => setName(e.target.value)} />
          <Button size="sm" disabled={!name.trim() || !views} onClick={() => save.mutate([...views!, { id: `v-${Date.now()}`, name, query: params.toString() }])}>
            Save view
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setParams(new URLSearchParams())}>
            Clear filters
          </Button>
        </>
      )}
    </div>
  );
}

/** The first slide, drawn by the renderer and scaled to the width of the tile. */
function Thumbnail({ post }: { post: Post }) {
  const [scale, setScale] = useState(0);
  const { width, height } = dimensions(post.size);
  const measure = useCallback(
    (tile: HTMLDivElement | null) => {
      if (!tile) return;
      const observer = new ResizeObserver(() => setScale(Math.max(tile.clientWidth / width, tile.clientHeight / height)));
      observer.observe(tile);
      return () => observer.disconnect();
    },
    [width, height],
  );
  return (
    <div ref={measure} className="size-full">
      <iframe
        title={post.title}
        src={companyUrl(`/render/${post.id}/1`)}
        sandbox="allow-same-origin"
        tabIndex={-1}
        className="pointer-events-none absolute left-1/2 origin-top border-0"
        style={{ width, height, transform: `translateX(-50%) scale(${scale})` }}
      />
    </div>
  );
}

/** How the account looks: an Instagram grid, or a timeline of text posts. A preview, not a copy of the app. */
function Feed({ channel, posts }: { channel: Channel; posts: Post[] }) {
  const { company = "" } = useParams();
  const [clean, setClean] = useState(false);
  const config = useSettings().data?.config.insights;
  const grid = channel.platform === "instagram";
  // The clean preview leaves out what would never be visible: badges and drafts without a date.
  const shown = sortPosts(posts, "created").filter((p) => !clean || postedDays(p).length || plannedDays(p).length);

  const numbers = (post: Post) => {
    const snapshot = post.publications.find((p) => p.channelId === channel.id)?.snapshots.at(-1);
    if (!snapshot || !config) return null;
    const rate = rateOf(channel.platform, config.metric, snapshot.values);
    return (
      <p className="text-xs text-muted-foreground">
        {Object.entries(snapshot.values).slice(0, 3).map(([k, v]) => `${k} ${v}`).join(" · ")}
        {rate !== undefined && ` · ${formatRate(config.metric, rate)}`}
      </p>
    );
  };
  const badge = (post: Post) =>
    !clean && (
      <span className="flex flex-wrap gap-1">
        {!postedDays(post).length && <Badge variant="secondary">{plannedDays(post)[0] ?? post.status}</Badge>}
        {!post.platform && !post.publications.length && <Badge variant="outline">no platform</Badge>}
      </span>
    );

  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-center gap-3">
        {channel.avatar ? (
          <img src={companyUrl(`/avatars/${channel.id}`)} alt="" className="size-14 rounded-full object-cover" />
        ) : (
          <span className="size-14 rounded-full bg-muted" />
        )}
        <div className="flex-1">
          <p className="font-medium">@{channel.username || channel.id}</p>
          <p className="text-sm text-muted-foreground">
            {[channel.name, `${PLATFORM_LABELS[channel.platform]} preview`].filter(Boolean).join(" · ")}
          </p>
          <p className="text-sm whitespace-pre-line">{channel.description}</p>
        </div>
        <Button size="sm" variant="outline" aria-pressed={clean} onClick={() => setClean(!clean)}>
          {clean ? "Show drafts and badges" : "Clean preview"}
        </Button>
      </div>
      <ul className={grid ? "grid max-w-xl grid-cols-3 gap-1" : cn("flex max-w-xl flex-col rounded-lg border", channel.platform === "x" ? "divide-y" : "gap-2 p-2")}>
        {shown.map((post) => (
          <li key={post.id}>
            <PostContext post={post} className="block">
              <Link to={`/c/${company}/drafts/${post.id}${postedDays(post).length ? "?step=export" : ""}`} className="block" title={post.title}>
                {grid ? (
                  <>
                    <div className="relative aspect-[3/4] overflow-hidden bg-muted">
                      {post.slides.length > 0 ? <Thumbnail post={post} /> : <p className="p-2 text-sm">{firstLine(post)}</p>}
                      <span className="absolute top-1 left-1">{badge(post)}</span>
                    </div>
                    {numbers(post)}
                  </>
                ) : (
                  <div className={cn("flex flex-col gap-2 p-3", channel.platform === "threads" && "rounded-lg bg-muted/50")}>
                    {(post.parts.length ? post.parts.slice(0, 2) : [{ id: "t", text: firstLine(post) }]).map((part, i) => (
                      <p key={part.id} className={cn("whitespace-pre-line", post.parts.length > 1 && "border-l-2 pl-3", i > 0 && "text-sm")}>
                        {part.text}
                      </p>
                    ))}
                    {post.parts.length > 2 && <p className="text-sm underline">Show {post.parts.length - 2} more</p>}
                    {badge(post)}
                    {numbers(post)}
                  </div>
                )}
              </Link>
            </PostContext>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Posts() {
  const { company = "" } = useParams();
  const navigate = useNavigate();
  const refresh = useRefreshPosts();
  const settings = useSettings();
  const channels = useChannels().data ?? [];
  const query = usePosts();
  const [params, setParams] = useSearchParams();
  const [selected, setSelected] = useState<string[]>([]);
  const [date, setDate] = useState("");
  const [adding, setAdding] = useState(false);

  const set = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const chosen = (key: string) => (params.get(key) ?? "").split(",").filter(Boolean);
  // Several choices in one filter are kept together and combine with OR.
  const toggle = (key: string, value: string) => {
    const old = chosen(key);
    set(key, (old.includes(value) ? old.filter((v) => v !== value) : [...old, value]).join(","));
  };

  const addSample = useMutation({
    mutationFn: () => api<Draft>("/api/sample", { method: "POST" }),
    onSuccess: async (draft) => {
      await refresh();
      navigate(`/c/${company}/drafts/${draft.id}?step=export`);
    },
  });
  const bulk = useMutation({
    mutationFn: async (task: (id: string) => Promise<unknown>) => {
      const failed: string[] = [];
      for (const id of selected) await task(id).catch((e) => failed.push(`${id}: ${e.message}`));
      if (failed.length) throw new Error(failed.join("\n"));
    },
    onSettled: async () => {
      setSelected([]);
      await refresh();
    },
  });

  if (!settings.data || !query.data) return <ErrorText error={query.error ?? settings.error} />;
  const { posts, problems } = query.data;
  const { config, cards } = settings.data;
  const context = { today: localDay(), limits: config.limits, channels: new Map(channels.map((c) => [c.id, c.platform])) };
  const filters = new URLSearchParams([...params].filter(([k]) => isFilterKey(k)));
  const channel = channels.find((c) => c.id === params.get("feed"));
  const metrics = new Map(
    channels.flatMap((c) => measurements(posts, c, config.insights).map((m): [string, number] => [m.post.id, m.value])),
  );
  const shown = sortPosts(
    posts.filter((p) => matches(p, filters, context)),
    params.get("sort") ?? "created",
    (p) => metrics.get(p.id),
  );
  const picked = selected.filter((id) => shown.some((p) => p.id === id));

  return (
    <main className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold">Posts</h1>
        <Button aria-expanded={adding} onClick={() => setAdding(!adding)}>
          New post
        </Button>
      </div>
      {adding && <QuickAdd />}
      <ErrorText error={addSample.error ?? bulk.error} />
      {problems.map((problem) => (
        <Notice key={problem}>{problem}</Notice>
      ))}

      {channels.length > 0 && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={channel ? "outline" : "default"} onClick={() => set("feed", "")}>
            List
          </Button>
          {channels.map((c) => (
            <Button key={c.id} size="sm" variant={channel?.id === c.id ? "default" : "outline"} onClick={() => set("feed", c.id)}>
              {PLATFORM_LABELS[c.platform]} @{c.username}
            </Button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        <Input aria-label="Search" placeholder="Search" className="w-48" value={params.get("q") ?? ""} onChange={(e) => set("q", e.target.value)} />
        <NativeSelect aria-label="Sort by" value={params.get("sort") ?? "created"} onChange={(e) => set("sort", e.target.value)}>
          {Object.entries(SORTS).map(([key, label]) => (
            <NativeSelectOption key={key} value={key}>
              Sort: {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </div>
      {(() => {
        const definitions = [
          ...FILTERS,
          ...(channels.length ? [["account", "Account", channels.map((c): [string, string] => [c.id, `@${c.username}`])] as (typeof FILTERS)[number]] : []),
          ...cards
            .filter((g) => g.options.length && !g.archived)
            .map((g): (typeof FILTERS)[number] => [`card.${g.id}`, `Card: ${g.name}`, [...g.options.map((o): [string, string] => [o.id, o.name]), ["none", "Not set"]]]),
        ];
        const chips = definitions.flatMap(([key, label, options]) =>
          chosen(key).map((value) => ({ key, value, text: `${label}: ${options.find(([v]) => v === value)?.[1] ?? value}` })),
        );
        return (
          <>
            <details>
              <summary className="cursor-pointer text-sm">Filters</summary>
              <div className="mt-2 flex flex-wrap gap-3">
                {definitions.map(([key, label, options]) => (
                  <Pick
                    key={key}
                    label={label}
                    value=""
                    onChange={(v) => v && toggle(key, v)}
                    options={[["", "Add"], ...options.filter(([v]) => !chosen(key).includes(v))]}
                  />
                ))}
              </div>
            </details>
            {chips.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                {chips.map((chip) => (
                  <Button key={chip.key + chip.value} size="xs" variant="secondary" aria-label={`Remove filter ${chip.text}`} onClick={() => toggle(chip.key, chip.value)}>
                    {chip.text} ×
                  </Button>
                ))}
                <span className="text-muted-foreground">
                  {shown.length} of {posts.length}
                </span>
              </div>
            )}
          </>
        );
      })()}
      <div className="flex flex-wrap gap-3">
          {(["planned", "posted"] as const)
            .filter((k) => params.get(k) === "custom")
            .flatMap((k) =>
              (["From", "To"] as const).map((end) => (
                <label key={k + end} className="flex flex-col gap-1 text-sm">
                  {k} {end.toLowerCase()}
                  <Input type="date" value={params.get(k + end) ?? ""} onChange={(e) => set(k + end, e.target.value)} />
                </label>
              )),
            )}
      </div>
      <Views params={params} setParams={setParams} />

      {picked.length > 0 && (
        <Card size="sm">
          <CardContent className="flex flex-wrap items-center gap-2">
            <span className="text-sm">{picked.length} selected</span>
            <Input aria-label="Planned date for selected" type="date" className="w-40" value={date} onChange={(e) => setDate(e.target.value)} />
            <Button size="sm" variant="outline" disabled={!date} onClick={() => confirm(`Move ${picked.length} post(s) to ${date}?`) && bulk.mutate((id) => send("PUT", `/api/drafts/${id}`, { scheduledFor: date }))}>
              Set date
            </Button>
            <Button size="sm" variant="outline" onClick={() => confirm(`Mark ${picked.length} post(s) done?`) && bulk.mutate((id) => send("PUT", `/api/drafts/${id}/status`, { status: "done" }))}>
              Mark done
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={() => confirm(`Delete ${picked.length} post(s)? They move to the trash folder.`) && bulk.mutate((id) => api(`/api/drafts/${id}`, { method: "DELETE" }))}
            >
              Delete
            </Button>
          </CardContent>
        </Card>
      )}

      {posts.length === 0 && (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>No posts yet</EmptyTitle>
            <EmptyDescription>Start with a content plan: it gives you dates and ideas, and each one becomes a post.</EmptyDescription>
          </EmptyHeader>
          <div className="flex flex-wrap justify-center gap-2">
            <Link to={`/c/${company}/plan`} className={buttonVariants()}>
              Build your content plan
            </Link>
            <Button variant="outline" disabled={addSample.isPending} onClick={() => addSample.mutate()}>
              Add a sample post
            </Button>
          </div>
        </Empty>
      )}
      {posts.length > 0 && shown.length === 0 && <Notice>Nothing matches these filters.</Notice>}

      {channel ? (
        <Feed channel={channel} posts={shown.filter((p) => !p.platform || p.platform === channel.platform || p.publications.some((x) => x.channelId === channel.id))} />
      ) : (
        <ul className="flex flex-col divide-y">
          {shown.map((post) => (
            <li key={post.id} className="flex items-center gap-2">
              <Checkbox
                aria-label={`Select ${post.title}`}
                checked={picked.includes(post.id)}
                onCheckedChange={(on) => setSelected(on ? [...picked, post.id] : picked.filter((id) => id !== post.id))}
              />
              <PostContext post={post} className="min-w-0 flex-1">
                <Link to={`/c/${company}/drafts/${post.id}`} className="flex flex-wrap justify-between gap-2 py-3 hover:underline">
                  <span className="truncate">{post.title}</span>
                  <span className="flex flex-wrap gap-1">
                    {attention(post, config.limits).map((a) => (
                      <Badge key={a} variant="destructive">
                        {ATTENTION[a]}
                      </Badge>
                    ))}
                    {(plannedDays(post)[0] || postedDays(post)[0]) && (
                      <Badge variant="outline">{postedDays(post)[0] ? `posted ${postedDays(post)[0]}` : plannedDays(post)[0]}</Badge>
                    )}
                    {post.platform && <Badge variant="outline">{PLATFORM_LABELS[post.platform]}</Badge>}
                    <Badge variant="secondary">{post.status === "done" ? "done" : currentStage(post)}</Badge>
                  </span>
                </Link>
              </PostContext>
              <PostDots post={post} />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
