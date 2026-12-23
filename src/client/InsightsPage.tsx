import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { addDays, daysBetween, localDay } from "../shared/dates.ts";
import { cardResults, formatRate, measurements, metricLabel, snapshotAsOf } from "../shared/insights.ts";
import type { Post } from "../shared/posts.ts";
import { type AccountSnapshot, type Channel, type Config, PLATFORM_LABELS, type Report } from "../shared/schemas.ts";
import { api, send } from "./api.ts";
import { useChannels, usePosts, useRefreshPosts, useSettings } from "./hooks.ts";
import { ErrorText, Notice, Pick, TextField, useCopy } from "./shared.tsx";

const RANKS = { "not-enough": "not enough data", leading: "leading", winner: "winner", ranked: "" };

function DateInput({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      {label}
      <Input type="date" value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />
    </label>
  );
}

/** One row per post, one column per number; a block copied from a spreadsheet can be pasted. */
function FastEntry({ posts, channel, asOf }: { posts: Post[]; channel: Channel; asOf: string }) {
  const refresh = useRefreshPosts();
  const rows = posts.flatMap((post) =>
    post.publications
      .filter((p) => p.channelId === channel.id && p.postedAt && localDay(p.postedAt) <= asOf)
      .map((publication) => ({ post, publication })),
  );
  const [cells, setCells] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: () =>
      send(
        "POST",
        "/api/snapshots",
        rows.flatMap(({ post, publication }) => {
          const values = Object.fromEntries(
            channel.metrics.flatMap((m) => {
              const raw = cells[`${publication.id}/${post.id}/${m}`]?.trim();
              return raw ? [[m, Number(raw)]] : [];
            }),
          );
          return Object.keys(values).length ? [{ draftId: post.id, publicationId: publication.id, asOf, values }] : [];
        }),
      ),
    onSuccess: async () => {
      setCells({});
      await refresh();
    },
  });
  const paste = (row: number, column: number, text: string) => {
    if (!/[\t\n]/.test(text)) return false;
    const next = { ...cells };
    text.replace(/\r/g, "").replace(/\n$/, "").split("\n").forEach((line, y) => {
      const target = rows[row + y];
      if (!target) return;
      line.split("\t").forEach((value, x) => {
        const metric = channel.metrics[column + x];
        if (metric) next[`${target.publication.id}/${target.post.id}/${metric}`] = value.replace(/[^\d.]/g, "");
      });
    });
    setCells(next);
    return true;
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Enter numbers as of {asOf}</CardTitle>
        <CardDescription>Blank means not recorded. You can paste a block of cells from a spreadsheet.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {rows.length === 0 && <Notice>No posts published to this account by that date.</Notice>}
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead>
              <tr>
                <th className="text-left">Post</th>
                {channel.metrics.map((m) => (
                  <th key={m} className="px-1 text-left">
                    {m}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map(({ post, publication }, y) => (
                <tr key={post.id + publication.id}>
                  <td className="max-w-48 truncate pr-2">
                    {post.title}
                    <span className="block text-xs text-muted-foreground">
                      day {daysBetween(localDay(publication.postedAt!), asOf)}
                    </span>
                  </td>
                  {channel.metrics.map((m, x) => {
                    const key = `${publication.id}/${post.id}/${m}`;
                    return (
                      <td key={m} className="p-0.5">
                        <Input
                          aria-label={`${post.title} ${m}`}
                          inputMode="numeric"
                          className="w-24"
                          placeholder={String(snapshotAsOf(publication, asOf)?.values[m] ?? "")}
                          value={cells[key] ?? ""}
                          onChange={(e) => setCells({ ...cells, [key]: e.target.value.replace(/[^\d.]/g, "") })}
                          onPaste={(e) => paste(y, x, e.clipboardData.getData("text")) && e.preventDefault()}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <Button className="self-start" disabled={!Object.values(cells).some(Boolean)} onClick={() => save.mutate()}>
          Save numbers
        </Button>
        <ErrorText error={save.error} />
      </CardContent>
    </Card>
  );
}

function Account({ channel }: { channel: Channel }) {
  const queryClient = useQueryClient();
  const key = ["account", channel.id];
  const account = useQuery({ queryKey: key, queryFn: () => api<AccountSnapshot[]>(`/api/channels/${channel.id}/account`) });
  const [form, setForm] = useState({ asOf: localDay(), followers: "", reach: "", profileVisits: "", note: "" });
  const save = useMutation({
    mutationFn: (rows: AccountSnapshot[]) => send("PUT", `/api/channels/${channel.id}/account`, rows),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
  const rows = account.data ?? [];
  const num = (v: string) => (v === "" ? undefined : Number(v));
  return (
    <Card>
      <CardHeader>
        <CardTitle>Account numbers</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <ul className="text-sm">
          {rows.map((row) => (
            <li key={row.asOf} className="flex items-center gap-2">
              <span>
                <strong>{row.asOf}</strong> followers {row.followers}
                {row.reach !== undefined && `, reach ${row.reach}`}
                {row.profileVisits !== undefined && `, profile visits ${row.profileVisits}`}
                {row.note && ` (${row.note})`}
              </span>
              <Button size="xs" variant="ghost" onClick={() => save.mutate(rows.filter((r) => r !== row))}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
        <div className="flex flex-wrap items-end gap-2">
          <DateInput label="As of" value={form.asOf} onChange={(asOf) => setForm({ ...form, asOf })} />
          {(["followers", "reach", "profileVisits", "note"] as const).map((name) => (
            <label key={name} className="flex w-32 flex-col gap-1 text-sm">
              {name}
              <Input type={name === "note" ? "text" : "number"} value={form[name]} onChange={(e) => setForm({ ...form, [name]: e.target.value })} />
            </label>
          ))}
          <Button
            disabled={form.followers === ""}
            onClick={() =>
              save.mutate([
                ...rows.filter((r) => r.asOf !== form.asOf),
                { asOf: form.asOf, followers: Number(form.followers), reach: num(form.reach), profileVisits: num(form.profileVisits), note: form.note || undefined },
              ])
            }
          >
            Save
          </Button>
        </div>
        <ErrorText error={account.error ?? save.error} />
      </CardContent>
    </Card>
  );
}

type Stored = Report & { badRefs: string[] };

function ReportView({ report }: { report: Stored }) {
  const queryClient = useQueryClient();
  const refreshPosts = useRefreshPosts();
  const { copy, result } = useCopy();
  const [reply, setReply] = useState("");
  const [preview, setPreview] = useState<{ report: Report; warnings: string[]; badRefs: string[]; notes: string }>();
  const [suggestReply, setSuggestReply] = useState("");
  const [targets, setTargets] = useState<Record<string, string>>({});
  const refresh = () => Promise.all(["reports", "settings"].map((k) => queryClient.invalidateQueries({ queryKey: [k] })));
  const act = useMutation({ mutationFn: (task: () => Promise<unknown>) => task() });
  const run = (task: () => Promise<unknown>) => act.mutate(task);
  const shown = preview?.report ?? report;
  const bad = preview?.badRefs ?? report.badRefs;
  const path = `/api/reports/${report.id}`;
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          {report.from} to {report.to}, as of {report.asOf}
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => run(async () => copy((await api<{ prompt: string }>(`${path}/prompt`, { method: "POST" })).prompt))}>
            Copy report prompt
          </Button>
          <Button variant="ghost" onClick={() => confirm("Delete this report?") && run(async () => (await api(path, { method: "DELETE" }), refresh()))}>
            Delete report
          </Button>
        </div>
        <Textarea aria-label="Paste the report reply" placeholder="Paste the reply here" className="max-h-40 font-mono" value={reply} onChange={(e) => setReply(e.target.value)} />
        <Button variant="outline" className="self-start" disabled={!reply.trim()} onClick={() => run(async () => setPreview(await send("POST", `${path}/parse`, { text: reply })))}>
          Read reply
        </Button>
        {preview?.warnings.map((w) => <Notice key={w}>{w}</Notice>)}
        {bad.length > 0 && <Notice title="References that do not exist">{bad.join(", ")}</Notice>}
        {shown.summary && <p className="whitespace-pre-line">{shown.summary}</p>}
        <ul className="list-disc pl-5 text-sm">
          {shown.findings.map((f, i) => (
            <li key={i}>
              {f.text} <span className="text-muted-foreground">{f.refs.join(" ")}</span>
            </li>
          ))}
        </ul>
        {shown.caveats.map((c, i) => (
          <Notice key={i}>{c}</Notice>
        ))}
        {preview && (
          <Button className="self-start" onClick={() => run(async () => (await send("PUT", path, preview.report), await refresh(), setPreview(undefined), setReply("")))}>
            Save report
          </Button>
        )}
        {shown.dataRequests.map((d) => (
          <div key={d.post} className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              The AI asks for {d.need} of {d.post}: {d.why}
            </span>
            <Button size="sm" variant="outline" onClick={() => run(async () => copy((await api<{ text: string }>(`/api/drafts/${d.post}/postdata`)).text))}>
              Copy post data
            </Button>
          </div>
        ))}
        {result}
        {report.summary && (
          <>
            <Button variant="secondary" className="self-start" onClick={() => run(async () => copy((await api<{ prompt: string }>(`${path}/suggest/prompt`, { method: "POST" })).prompt))}>
              Copy suggestions prompt
            </Button>
            <Textarea aria-label="Paste the suggestions reply" placeholder="Paste the suggestions here" className="max-h-40 font-mono" value={suggestReply} onChange={(e) => setSuggestReply(e.target.value)} />
            <Button variant="outline" className="self-start" disabled={!suggestReply.trim()} onClick={() => run(async () => (await send("POST", `${path}/suggest/parse`, { text: suggestReply }), await refresh(), setSuggestReply("")))}>
              Read suggestions
            </Button>
          </>
        )}
        {report.suggestions.map((s) => {
          const target = targets[s.id] ?? s.target;
          const answer = (status: "accepted" | "rejected") =>
            run(async () => {
              await send("PUT", `${path}/suggestions/${s.id}`, { status, what: s.what, why: s.why, target });
              await Promise.all([refresh(), refreshPosts()]);
            });
          return (
            <div key={s.id} className="flex flex-col gap-2 rounded-lg border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline">{s.type}</Badge>
                <strong>{s.what}</strong>
                {s.status !== "open" && <Badge variant="secondary">{s.status}</Badge>}
              </div>
              <p>{s.why}</p>
              {s.status === "open" && (
                <div className="flex flex-wrap gap-2">
                  <Input aria-label="Target" className="w-48" value={target} onChange={(e) => setTargets({ ...targets, [s.id]: e.target.value })} />
                  <Button size="sm" onClick={() => answer("accepted")}>
                    Accept
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => answer("rejected")}>
                    Reject
                  </Button>
                </div>
              )}
            </div>
          );
        })}
        <ErrorText error={act.error} />
      </CardContent>
    </Card>
  );
}

function Results(props: { channel: Channel; posts: Post[]; config: Config["insights"]; asOf: string }) {
  const { channel, posts, config, asOf } = props;
  const cards = useSettings().data?.cards ?? [];
  const data = measurements(posts, channel, config, asOf).sort((a, b) => b.value - a.value);
  const show = (v: number) => formatRate(config.metric, v);
  return (
    <Card>
      <CardHeader>
        <CardTitle>What works</CardTitle>
        <CardDescription>
          {metricLabel(channel.platform, config.metric)}, measured close to day {config.compareDay}. Rules of thumb from
          small samples: cards used together cannot be separated.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {data.length === 0 && <Notice>No measured posts yet. Mark posts as posted and add their numbers.</Notice>}
        {cardResults(cards, data).map(({ group, options }) => (
          <section key={group.id}>
            <h3 className="font-medium">{group.name}</h3>
            {options.map((o) => (
              <details key={o.optionId}>
                <summary className="cursor-pointer">
                  {o.name}: n={o.n}, median {show(o.median)} ({show(o.min)} to {show(o.max)}){" "}
                  {RANKS[o.rank] && <Badge variant={o.rank === "winner" ? "default" : "outline"}>{RANKS[o.rank]}</Badge>}
                </summary>
                <ul className="pl-5">
                  {o.usuallyWith.length > 0 && <li>Usually together with {o.usuallyWith.join(", ")}</li>}
                  {o.measurements.map((m) => (
                    <li key={m.post.id + m.publication.id}>
                      <Link to={`../drafts/${m.post.id}`} relative="path" className="underline">
                        {m.post.title}
                      </Link>{" "}
                      {show(m.value)}
                    </li>
                  ))}
                </ul>
              </details>
            ))}
          </section>
        ))}
        {data.length > 0 && (
          <ol className="list-decimal pl-5">
            {data.map((m) => (
              <li key={m.post.id + m.publication.id}>
                <Link to={`../drafts/${m.post.id}`} relative="path" className="underline">
                  {m.post.title}
                </Link>{" "}
                {show(m.value)} {m.flag && <Badge variant="outline">measured {m.flag}, day {m.age}</Badge>}
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}

export function InsightsPage() {
  const queryClient = useQueryClient();
  const channels = useChannels();
  const posts = usePosts();
  const settings = useSettings();
  const reports = useQuery({ queryKey: ["reports"], queryFn: () => api<Stored[]>("/api/reports") });
  const [picked, setPicked] = useState("");
  const [asOf, setAsOf] = useState(localDay());
  const [from, setFrom] = useState(addDays(localDay(), -30));
  const [to, setTo] = useState(localDay());
  const create = useMutation({
    mutationFn: (channelId: string) => send("POST", "/api/reports", { channelId, from, to, asOf }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["reports"] }),
  });
  if (!channels.data || !posts.data || !settings.data) return <ErrorText error={channels.error ?? posts.error ?? settings.error} />;
  const channel = channels.data.find((c) => c.id === picked) ?? channels.data[0];
  if (!channel) {
    return (
      <Notice title="No account yet">
        <Link to="../settings?tab=accounts" relative="path">
          Add an account
        </Link>{" "}
        to start recording results.
      </Notice>
    );
  }
  return (
    <main className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <Pick label="Account" value={channel.id} onChange={setPicked} options={channels.data.map((c): [string, string] => [c.id, `${PLATFORM_LABELS[c.platform]} @${c.username}`])} />
        <DateInput label="Numbers as of" value={asOf} onChange={setAsOf} />
      </div>
      <Account key={channel.id} channel={channel} />
      <FastEntry key={`${channel.id}-${asOf}`} channel={channel} posts={posts.data.posts} asOf={asOf} />
      <Results channel={channel} posts={posts.data.posts} config={settings.data.config.insights} asOf={asOf} />
      <Card>
        <CardHeader>
          <CardTitle>Report</CardTitle>
          <CardDescription>The app calculates the numbers; your AI only explains them.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <DateInput label="Posted from" value={from} onChange={setFrom} />
          <DateInput label="to" value={to} onChange={setTo} />
          <Button onClick={() => create.mutate(channel.id)}>New report</Button>
          <ErrorText error={create.error ?? reports.error} />
        </CardContent>
      </Card>
      {reports.data?.filter((r) => r.channelId === channel.id).map((r) => <ReportView key={r.id} report={r} />)}
    </main>
  );
}
