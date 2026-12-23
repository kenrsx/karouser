import { useMutation } from "@tanstack/react-query";
import { CheckIcon } from "lucide-react";
import { useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { Post } from "../shared/posts.ts";
import { PLATFORM_LABELS, PLATFORMS, SIZES } from "../shared/schemas.ts";
import { blockedBy, isStale, openRequests, STAGE_LABELS, stageData, STAGES } from "../shared/stages.ts";
import { send } from "./api.ts";
import { AssetStep } from "./AssetStep.tsx";
import { ExportStep } from "./ExportStep.tsx";
import { usePost, useRefreshPosts, useSettings } from "./hooks.ts";
import { PostDots } from "./PostMenu.tsx";
import { ErrorText, Pick, TextField } from "./shared.tsx";
import { StagePanel } from "./StagePanel.tsx";

function IdeaPanel({ post }: { post: Post }) {
  const refresh = useRefreshPosts();
  const [edit, setEdit] = useState<{ title?: string; idea?: string; language?: string }>({});
  const value = { title: post.title, idea: post.idea, language: post.language, ...edit };
  const save = useMutation({
    mutationFn: (patch: object) => send("PUT", `/api/drafts/${post.id}`, { ...patch, baseUpdatedAt: post.updatedAt }),
    onSuccess: async () => {
      await refresh();
      setEdit({});
    },
  });
  const dirty = Object.keys(edit).length > 0;
  return (
    <FieldGroup>
      <TextField label="Title" rows={1} value={value.title} onChange={(title) => setEdit({ ...edit, title })} />
      <TextField label="Idea" rows={4} value={value.idea} onChange={(idea) => setEdit({ ...edit, idea })} />
      <TextField label="Content language" rows={1} value={value.language} onChange={(language) => setEdit({ ...edit, language })} />
      <Button className="self-start" disabled={!dirty || save.isPending} onClick={() => save.mutate(edit)}>
        Save idea
      </Button>
      {/* These choices are saved as soon as they are picked. */}
      <div className="flex flex-wrap items-end gap-3">
        <Pick
          label="Format"
          value={post.format ?? ""}
          options={[["", "Carousel (default)"], ["carousel", "Carousel"], ["text", "Text post or thread"]]}
          onChange={(format) => save.mutate({ format: format || null })}
        />
        <Pick
          label="Platform"
          value={post.platform ?? ""}
          options={[["", "Not set"], ...PLATFORMS.map((p): [string, string] => [p, PLATFORM_LABELS[p]])]}
          onChange={(platform) => save.mutate({ platform: platform || null, ...(platform && platform !== "instagram" && !post.format ? { format: "text" } : {}) })}
        />
        <Pick label="Slide size" value={post.size} options={SIZES.map((s): [string, string] => [s, s])} onChange={(size) => save.mutate({ size })} />
        <Pick
          label="Slide design"
          value={post.mode}
          options={[["template", "Templates"], ["html", "Custom HTML by the AI"]]}
          onChange={(mode) => save.mutate({ mode })}
        />
        <label className="flex flex-col gap-1 text-sm">
          Planned date
          <Input type="date" value={post.scheduledFor ?? ""} onChange={(e) => save.mutate({ scheduledFor: e.target.value || null })} />
        </label>
      </div>
      <ErrorText error={save.error} />
    </FieldGroup>
  );
}

const STEPS = ["idea", "expansion", "research", "brief", "assets", "build", "revise", "export"] as const;
const LABELS = { idea: "Idea", assets: "Assets", revise: "Revise", export: "Export and publish", ...STAGE_LABELS };

export function DraftPage() {
  const { id = "", company = "" } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const settings = useSettings();
  const query = usePost(id);

  if (query.error || settings.error) return <ErrorText error={query.error ?? settings.error} />;
  if (!query.data || !settings.data) return <Spinner />;

  const post = query.data;
  const step = STEPS.find((s) => s === params.get("step")) ?? "idea";

  return (
    // Keyed so that unsaved edits never carry over to another post.
    <main key={post.id} className="flex flex-col gap-4">
      <div className="flex items-center gap-2">
        <h1 className="text-lg font-semibold">{post.title}</h1>
        <Badge variant="secondary">{post.status}</Badge>
        <span className="flex-1" />
        <PostDots post={post} onDeleted={() => navigate(`/c/${company}`)} />
      </div>
      <nav className="flex flex-wrap gap-2">
        {STEPS.map((s) => {
          const stage = STAGES.find((x) => x === s);
          const locked = stage
            ? Boolean(blockedBy(post, stage))
            : s === "assets"
              ? !post.brief
              : s === "revise" && stageData(post, "build") === undefined;
          const done = stage ? stageData(post, stage) !== undefined : s === "assets" && Boolean(post.brief) && !openRequests(post).length;
          return (
            <Button
              key={s}
              size="sm"
              variant={s === step ? "default" : "outline"}
              disabled={locked}
              title={stage ? (blockedBy(post, stage) ?? undefined) : undefined}
              aria-current={s === step ? "step" : undefined}
              onClick={() => setParams({ step: s })}
            >
              {LABELS[s]}
              {done && (stage && isStale(post, stage) ? " (out of date)" : <CheckIcon data-icon="inline-end" aria-label="done" />)}
            </Button>
          );
        })}
      </nav>

      {step === "idea" && <IdeaPanel post={post} />}
      {/* Stage panels stay mounted so unsaved edits survive switching steps. */}
      {STAGES.map((stage) => {
        const revising = stage === "build" && step === "revise";
        return (
          <div key={stage} hidden={step !== stage && !revising}>
            <StagePanel draft={post} stage={stage} revising={revising} cards={settings.data.cards} limits={settings.data.config.limits} />
          </div>
        );
      })}
      {step === "assets" && <AssetStep post={post} />}
      {step === "export" && <ExportStep post={post} />}
    </main>
  );
}
