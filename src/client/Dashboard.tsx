import { useQuery } from "@tanstack/react-query";
import { CheckIcon } from "lucide-react";
import { useState } from "react";
import { Link, useParams } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { addDays, localDay } from "../shared/dates.ts";
import { attention, currentStage, plannedDays, type Post, postedDays } from "../shared/posts.ts";
import type { Plan } from "../shared/schemas.ts";
import { api } from "./api.ts";
import { QuickAdd } from "./Home.tsx";
import { useChannels, usePosts, useSettings } from "./hooks.ts";
import { ErrorText } from "./shared.tsx";

const NEEDS = {
  requests: "needs pictures",
  numbers: "add its numbers",
  research: "check the research",
  stale: "out of date",
  overflow: "text too long",
};

type Step = { title: string; text: string; to: string; action: string; done: boolean };

function GettingStarted({ steps }: { steps: Step[] }) {
  const next = steps.findIndex((s) => !s.done);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Getting started</CardTitle>
        <CardDescription>
          Step {next + 1} of {steps.length}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="flex flex-col gap-3">
          {steps.map((step, i) => (
            <li key={step.title} className="flex flex-wrap items-center gap-3" aria-current={i === next ? "step" : undefined}>
              <span className="flex size-7 items-center justify-center rounded-full border text-sm">
                {step.done ? <CheckIcon className="size-4" aria-label="done" /> : i + 1}
              </span>
              <div className="min-w-0 flex-1">
                <p className={step.done ? "text-muted-foreground line-through" : "font-medium"}>{step.title}</p>
                {i === next && <p className="text-sm text-muted-foreground">{step.text}</p>}
              </div>
              {i === next && (
                <Link to={step.to} className={buttonVariants({ size: "sm" })}>
                  {step.action}
                </Link>
              )}
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}

function PostLines({ posts, empty, note }: { posts: Post[]; empty: string; note: (p: Post) => string }) {
  const { company = "" } = useParams();
  if (!posts.length) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="flex flex-col divide-y">
      {posts.slice(0, 5).map((post) => (
        <li key={post.id}>
          <Link to={`/c/${company}/drafts/${post.id}`} className="flex justify-between gap-2 py-2 hover:underline">
            <span className="truncate">{post.title}</span>
            <Badge variant="outline">{note(post)}</Badge>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function Dashboard() {
  const { company = "" } = useParams();
  const settings = useSettings();
  const query = usePosts();
  const channels = useChannels();
  const plans = useQuery({ queryKey: ["plans"], queryFn: () => api<Plan[]>("/api/plans") });
  const [adding, setAdding] = useState(false);
  if (!settings.data || !query.data || !channels.data || !plans.data) {
    return <ErrorText error={settings.error ?? query.error ?? channels.error ?? plans.error} />;
  }
  const { posts } = query.data;
  const base = `/c/${company}`;
  const today = localDay();
  const week = addDays(today, 7);
  const upcoming = posts
    .filter((p) => !postedDays(p).length && plannedDays(p).some((d) => d >= today && d <= week))
    .sort((a, b) => plannedDays(a)[0]!.localeCompare(plannedDays(b)[0]!));
  const needs = posts.filter((p) => attention(p, settings.data.config.limits).length);
  const open = posts.filter((p) => p.status !== "done" && !postedDays(p).length);

  const first = open[0] ?? posts[0];
  const steps: Step[] = [
    {
      title: "Describe your company",
      text: "Answer a short AI interview, or fill in the form yourself.",
      to: `${base}/settings?tab=setup`,
      action: "Set up company",
      done: settings.data.company.trim() !== "",
    },
    {
      title: "Build your content plan",
      text: "Pick days and themes; the AI suggests an idea for each date.",
      to: `${base}/plan`,
      action: "Plan content",
      done: posts.length > 0,
    },
    {
      title: "Make your first post",
      text: "Open a post and follow its steps until the slides are built.",
      to: first ? `${base}/drafts/${first.id}` : `${base}/posts`,
      action: "Open post",
      done: posts.some((p) => p.slides.length > 0 || p.parts.length > 0),
    },
    {
      title: "Add your account and post",
      text: "Add your handle, then record where and when you posted.",
      to: channels.data.length && first ? `${base}/drafts/${first.id}?step=export` : `${base}/settings?tab=accounts`,
      action: channels.data.length ? "Record a post" : "Add account",
      done: posts.some((p) => postedDays(p).length > 0),
    },
  ];

  return (
    <main className="flex flex-col gap-4">
      <div>
        <h1 className="text-2xl font-semibold">Home</h1>
        <p className="text-muted-foreground">
          {upcoming.length} planned in the next 7 days · {open.length} in progress · {needs.length} {needs.length === 1 ? "needs" : "need"} attention
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button aria-expanded={adding} onClick={() => setAdding(!adding)}>
          New post
        </Button>
        <Link to={`${base}/plan`} className={buttonVariants({ variant: "outline" })}>
          Plan content
        </Link>
        <Link to={`${base}/assets`} className={buttonVariants({ variant: "outline" })}>
          Add pictures
        </Link>
        <Link to={`${base}/settings?tab=brand`} className={buttonVariants({ variant: "outline" })}>
          Edit brand
        </Link>
      </div>
      {adding && <QuickAdd />}
      {steps.some((s) => !s.done) && <GettingStarted steps={steps} />}
      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Coming up</CardTitle>
          </CardHeader>
          <CardContent>
            <PostLines posts={upcoming} empty="Nothing planned this week." note={(p) => plannedDays(p)[0]!} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>{needs.length ? "Needs attention" : "In progress"}</CardTitle>
          </CardHeader>
          <CardContent>
            <PostLines
              posts={needs.length ? needs : open}
              empty="Nothing waiting on you."
              note={(p) => (needs.length ? NEEDS[attention(p, settings.data.config.limits)[0]!] : currentStage(p))}
            />
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
