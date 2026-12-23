import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Link } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { addDays, localDay } from "../shared/dates.ts";
import { weekdaysFor } from "../shared/plan.ts";
import { type CardGroup, type Format, type Plan, type Platform, PLATFORM_LABELS, PLATFORMS } from "../shared/schemas.ts";
import { api, send } from "./api.ts";
import { useRefreshPosts, useSettings } from "./hooks.ts";
import { ErrorText, Notice, Pick, TextField, useCopy } from "./shared.tsx";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const usePlans = () => useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/api/plans") });

function NewPlan({ cards, goals, onCreated }: { cards: CardGroup[]; goals: string; onCreated: (p: Plan) => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    platform: "instagram" as Platform,
    format: "carousel" as Format,
    start: addDays(localDay(), 1),
    end: addDays(localDay(), 28),
    weekdays: weekdaysFor(3),
    mix: {} as Record<string, number>,
    goals,
  });
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const pillars = cards.find((g) => g.id === "pillar")?.options.filter((o) => !o.archived) ?? [];
  const create = useMutation({
    mutationFn: () => {
      const mix = Object.fromEntries(pillars.map((p) => [p.id, form.mix[p.id] ?? Math.round(100 / pillars.length)]));
      return send<Plan>("POST", "/api/plans", { ...form, mix });
    },
    onSuccess: async (plan) => {
      await queryClient.invalidateQueries({ queryKey: ["plans"] });
      onCreated(plan);
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>New content plan</CardTitle>
        <CardDescription>The app lays out dates and pillars. Then one prompt asks your AI for the ideas.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end gap-3">
          <Pick
            label="Platform"
            value={form.platform}
            options={PLATFORMS.map((p): [string, string] => [p, PLATFORM_LABELS[p]])}
            onChange={(v) => set({ platform: v as Platform, format: v === "instagram" ? "carousel" : "text" })}
          />
          <label className="flex flex-col gap-1 text-sm">
            From
            <Input type="date" value={form.start} onChange={(e) => set({ start: e.target.value })} />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            To
            <Input type="date" value={form.end} onChange={(e) => set({ end: e.target.value })} />
          </label>
        </div>
        <div className="flex flex-wrap gap-3">
          {DAYS.map((day, i) => (
            <Label key={day}>
              <Checkbox
                checked={form.weekdays.includes(i)}
                onCheckedChange={(on) => set({ weekdays: on ? [...form.weekdays, i] : form.weekdays.filter((d) => d !== i) })}
              />
              {day}
            </Label>
          ))}
        </div>
        {pillars.length > 0 ? (
          <div className="flex flex-wrap gap-3">
            {pillars.map((p) => (
              <label key={p.id} className="flex w-32 flex-col gap-1 text-sm">
                {p.name} (%)
                <Input
                  type="number"
                  min={0}
                  value={form.mix[p.id] ?? Math.round(100 / pillars.length)}
                  onChange={(e) => set({ mix: { ...form.mix, [p.id]: Number(e.target.value) } })}
                />
              </label>
            ))}
          </div>
        ) : (
          <Notice>Add content pillars under Settings, Cards, to set a mix.</Notice>
        )}
        <TextField label="Goals for this period" rows={3} value={form.goals} onChange={(v) => set({ goals: v })} />
        <Button className="self-start" disabled={!form.weekdays.length || create.isPending} onClick={() => create.mutate()}>
          Lay out the dates
        </Button>
        <ErrorText error={create.error} />
      </CardContent>
    </Card>
  );
}

function PlanEditor({ plan }: { plan: Plan }) {
  const queryClient = useQueryClient();
  const refreshPosts = useRefreshPosts();
  const { copy, result } = useCopy();
  const [edit, setEdit] = useState<Plan["slots"]>();
  const [reply, setReply] = useState("");
  const slots = edit ?? plan.slots;
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["plans"] });
  const save = () => send<Plan>("PUT", `/api/plans/${plan.id}`, { goals: plan.goals, slots });
  const saveNow = useMutation({ mutationFn: save, onSuccess: async () => (await refresh(), setEdit(undefined)) });
  const prompt = useMutation({
    mutationFn: async () => {
      if (edit) await save();
      return api<{ prompt: string }>(`/api/plans/${plan.id}/prompt`, { method: "POST" });
    },
    onSuccess: async (r) => {
      await refresh();
      setEdit(undefined);
      await copy(r.prompt);
    },
  });
  const parse = useMutation({
    mutationFn: () => send<{ slots: Plan["slots"]; warnings: string[]; notes: string }>("POST", `/api/plans/${plan.id}/parse`, { text: reply }),
    onSuccess: (r) => setEdit(r.slots),
  });
  const approve = useMutation({
    mutationFn: async () => {
      if (edit) await save();
      return api<Plan>(`/api/plans/${plan.id}/approve`, { method: "POST" });
    },
    onSuccess: async () => {
      await Promise.all([refresh(), refreshPosts()]);
      setEdit(undefined);
    },
  });
  const change = (id: string, patch: Partial<Plan["slots"][number]>) => setEdit(slots.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => prompt.mutate()}>Copy plan prompt</Button>
        <Button variant="secondary" disabled={!slots.some((s) => s.title.trim() && !s.draftId)} onClick={() => approve.mutate()}>
          Approve: add to the calendar
        </Button>
        <Button variant="outline" disabled={!edit} onClick={() => saveNow.mutate()}>
          Save rows
        </Button>
      </div>
      {result}
      <Textarea aria-label="Paste the plan reply" placeholder="Paste the whole reply from the chat here" className="max-h-48 font-mono" value={reply} onChange={(e) => setReply(e.target.value)} />
      <Button variant="outline" className="self-start" disabled={!reply.trim()} onClick={() => parse.mutate()}>
        Read reply
      </Button>
      {parse.data?.warnings.map((w) => <Notice key={w}>{w}</Notice>)}
      {parse.data?.notes && <Notice title="Note from the AI">{parse.data.notes}</Notice>}
      <ErrorText error={prompt.error ?? parse.error ?? approve.error ?? saveNow.error} />
      <ul className="flex flex-col gap-2">
        {slots.map((slot) => (
          <li key={slot.id} className="flex flex-col gap-2 rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <strong>{slot.date}</strong>
              {slot.pillar && <Badge variant="outline">{slot.pillar}</Badge>}
              {Object.entries(slot.decisions)
                .filter(([g]) => g !== "pillar")
                .map(([g, o]) => (
                  <Badge key={g} variant="secondary">
                    {g}: {o}
                  </Badge>
                ))}
              <span className="flex-1" />
              {slot.draftId ? (
                <Link to={`../drafts/${slot.draftId}`} relative="path" className="underline">
                  Open post
                </Link>
              ) : (
                <Label>
                  <Checkbox checked={slot.locked} onCheckedChange={(locked) => change(slot.id, { locked })} />
                  Lock
                </Label>
              )}
            </div>
            <Input aria-label={`Title for ${slot.date}`} placeholder="Title" disabled={Boolean(slot.draftId)} value={slot.title} onChange={(e) => change(slot.id, { title: e.target.value })} />
            <Textarea aria-label={`Idea for ${slot.date}`} placeholder="Raw idea" rows={1} disabled={Boolean(slot.draftId)} value={slot.idea} onChange={(e) => change(slot.id, { idea: e.target.value })} />
            {slot.goal && <p className="text-sm text-muted-foreground">Goal: {slot.goal}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PlanPage() {
  const settings = useSettings();
  const plans = usePlans();
  const [picked, setPicked] = useState<string>();
  if (!settings.data || !plans.data) return <ErrorText error={settings.error ?? plans.error} />;
  const plan = plans.data.find((p) => p.id === picked) ?? plans.data[0];
  return (
    <main className="flex flex-col gap-4">
      <NewPlan cards={settings.data.cards} goals={settings.data.goals} onCreated={(p) => setPicked(p.id)} />
      {plan && (
        <>
          <Pick
            label="Plan"
            value={plan.id}
            onChange={setPicked}
            options={plans.data.map((p): [string, string] => [p.id, `${PLATFORM_LABELS[p.platform]}, ${p.start} to ${p.end}`])}
          />
          <PlanEditor key={plan.id} plan={plan} />
        </>
      )}
    </main>
  );
}
