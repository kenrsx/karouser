import { ArrowDownIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { ASSET_REQUEST_TYPES } from "../shared/schemas.ts";
import { isWebUrl, type StageData } from "../shared/stages.ts";
import { TextField } from "./shared.tsx";

type FormProps<T> = { value: T; onChange: (value: T) => void };

export const replace = <T,>(list: T[], index: number, item: T) => list.map((old, i) => (i === index ? item : old));
export const without = <T,>(list: T[], index: number) => list.filter((_, i) => i !== index);
export function move<T>(list: T[], from: number, to: number): T[] {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function StringList(props: FormProps<string[]> & { label: string; pick?: boolean }) {
  const { label, value, onChange, pick } = props;
  return (
    <FieldSet>
      <FieldLegend variant="label">{label}</FieldLegend>
      {value.map((item, i) => (
        <div key={i} className="flex items-start gap-2">
          {pick && (
            <Button
              variant={i === 0 ? "default" : "outline"}
              aria-pressed={i === 0}
              aria-label={`Use hook ${i + 1}`}
              onClick={() => onChange(move(value, i, 0))}
            >
              {i === 0 ? "Picked" : "Use"}
            </Button>
          )}
          <Textarea
            aria-label={`${label} ${i + 1}`}
            rows={1}
            value={item}
            onChange={(e) => onChange(replace(value, i, e.target.value))}
          />
          <Button variant="ghost" size="icon" aria-label={`Remove ${label} ${i + 1}`} onClick={() => onChange(without(value, i))}>
            <Trash2Icon />
          </Button>
        </div>
      ))}
      <Button variant="outline" size="sm" className="self-start" onClick={() => onChange([...value, ""])}>
        <PlusIcon data-icon="inline-start" />
        Add
      </Button>
    </FieldSet>
  );
}

export function ExpansionForm({ value, onChange }: FormProps<StageData["expansion"]>) {
  const set = (patch: Partial<StageData["expansion"]>) => onChange({ ...value, ...patch });
  return (
    <FieldGroup>
      <TextField label="Angle" value={value.angle} onChange={(angle) => set({ angle })} />
      <TextField label="Audience" value={value.audience} onChange={(audience) => set({ audience })} />
      <TextField label="Problem" value={value.problem} onChange={(problem) => set({ problem })} />
      <TextField label="Promise" value={value.promise} onChange={(promise) => set({ promise })} />
      <StringList label="Key points" value={value.keyPoints} onChange={(keyPoints) => set({ keyPoints })} />
      <StringList label="Hooks (pick one)" pick value={value.hooks} onChange={(hooks) => set({ hooks })} />
      <StringList
        label="Research questions"
        value={value.researchQuestions}
        onChange={(researchQuestions) => set({ researchQuestions })}
      />
    </FieldGroup>
  );
}

export function ResearchForm({ value, onChange }: FormProps<StageData["research"]>) {
  return (
    <FieldGroup>
      {value.findings.length === 0 && <p>No findings.</p>}
      {value.findings.map((finding, i) => {
        const set = (patch: Partial<typeof finding>) =>
          onChange({ ...value, findings: replace(value.findings, i, { ...finding, ...patch }) });
        return (
          <Card key={finding.id}>
            <CardContent>
              <FieldGroup>
                <TextField label={`Claim (${finding.id})`} value={finding.claim} onChange={(claim) => set({ claim })} />
                <TextField label="Detail" value={finding.detail} onChange={(detail) => set({ detail })} />
                <TextField label="Source title" rows={1} value={finding.sourceTitle} onChange={(sourceTitle) => set({ sourceTitle })} />
                <TextField label="Source URL" rows={1} value={finding.url} onChange={(url) => set({ url, checked: false })} />
                <div className="flex flex-wrap items-center gap-4">
                  {isWebUrl(finding.url) ? (
                    <a href={finding.url} target="_blank" rel="noreferrer noopener" className={buttonVariants({ variant: "link" })}>
                      Open source
                    </a>
                  ) : (
                    <Badge variant="destructive">no source</Badge>
                  )}
                  <NativeSelect
                    aria-label={`Confidence of ${finding.id}`}
                    value={finding.confidence}
                    onChange={(e) => set({ confidence: e.target.value as typeof finding.confidence })}
                  >
                    {["high", "medium", "low"].map((level) => (
                      <NativeSelectOption key={level} value={level}>
                        {level} confidence
                      </NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <Label>
                    <Checkbox checked={finding.checked} onCheckedChange={(checked) => set({ checked })} />
                    Checked
                  </Label>
                  <Button variant="ghost" onClick={() => onChange({ ...value, findings: without(value.findings, i) })}>
                    <Trash2Icon data-icon="inline-start" />
                    Delete
                  </Button>
                </div>
              </FieldGroup>
            </CardContent>
          </Card>
        );
      })}
      <StringList label="Could not confirm" value={value.gaps} onChange={(gaps) => onChange({ ...value, gaps })} />
    </FieldGroup>
  );
}

export function BriefForm(props: FormProps<StageData["brief"]> & { findings: StageData["research"]["findings"] }) {
  const { value, onChange, findings } = props;
  const set = (patch: Partial<StageData["brief"]>) => onChange({ ...value, ...patch });
  const setOutline = (outline: StageData["brief"]["outline"]) =>
    set({ outline: outline.map((point, i) => ({ ...point, slide: i + 1 })) });
  return (
    <FieldGroup>
      <TextField label="Objective" value={value.objective} onChange={(objective) => set({ objective })} />
      <TextField label="Audience" value={value.audience} onChange={(audience) => set({ audience })} />
      <TextField label="Key message" value={value.keyMessage} onChange={(keyMessage) => set({ keyMessage })} />
      <ol className="flex flex-col gap-2">
        {value.outline.map((point, i) => {
          const update = (patch: Partial<typeof point>) => setOutline(replace(value.outline, i, { ...point, ...patch }));
          return (
            <li key={i}>
              <Card size="sm">
                <CardContent className="flex flex-col gap-3">
                  <div className="flex items-center gap-2">
                    <strong className="shrink-0 text-sm">Slide {i + 1}</strong>
                    <Input aria-label={`Role of slide ${i + 1}`} value={point.role} onChange={(e) => update({ role: e.target.value })} />
                    <Button variant="outline" size="icon" aria-label="Move up" disabled={i === 0} onClick={() => setOutline(move(value.outline, i, i - 1))}>
                      <ArrowUpIcon />
                    </Button>
                    <Button variant="outline" size="icon" aria-label="Move down" disabled={i === value.outline.length - 1} onClick={() => setOutline(move(value.outline, i, i + 1))}>
                      <ArrowDownIcon />
                    </Button>
                    <Button variant="ghost" size="icon" aria-label="Delete slide" onClick={() => setOutline(without(value.outline, i))}>
                      <Trash2Icon />
                    </Button>
                  </div>
                  <TextField label="Point" value={point.point} onChange={(text) => update({ point: text })} />
                  <div className="flex flex-wrap gap-3">
                    {findings.map((f) => (
                      <Label key={f.id} title={f.claim}>
                        <Checkbox
                          checked={point.findingIds.includes(f.id)}
                          onCheckedChange={(checked) =>
                            update({
                              findingIds: checked
                                ? [...point.findingIds, f.id]
                                : point.findingIds.filter((id) => id !== f.id),
                            })
                          }
                        />
                        {f.id}
                      </Label>
                    ))}
                  </div>
                </CardContent>
              </Card>
            </li>
          );
        })}
      </ol>
      <Button variant="outline" className="self-start" onClick={() => setOutline([...value.outline, { slide: 0, role: "", point: "", findingIds: [] }])}>
        <PlusIcon data-icon="inline-start" />
        Add slide
      </Button>
      <TextField label="Call to action" value={value.cta} onChange={(cta) => set({ cta })} />
      <TextField label="Visual direction" value={value.visualDirection} onChange={(visualDirection) => set({ visualDirection })} />
      <TextField label="Caption angle" value={value.captionAngle} onChange={(captionAngle) => set({ captionAngle })} />
      <FieldSet>
        <FieldLegend variant="label">Asset requests (visuals still to get)</FieldLegend>
        {value.assetRequests.map((request, i) => {
          const update = (patch: Partial<typeof request>) =>
            set({ assetRequests: replace(value.assetRequests, i, { ...request, ...patch }) });
          return (
            <Card key={request.id} size="sm">
              <CardContent className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <NativeSelect aria-label={`Type of ${request.id}`} value={request.type} onChange={(e) => update({ type: e.target.value as typeof request.type })}>
                    {ASSET_REQUEST_TYPES.map((t) => (
                      <NativeSelectOption key={t}>{t}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                  <span className="text-sm">for entry {request.slide}</span>
                  <Button variant="ghost" size="sm" onClick={() => set({ assetRequests: without(value.assetRequests, i) })}>
                    <Trash2Icon data-icon="inline-start" />
                    Remove
                  </Button>
                </div>
                <TextField label="What" value={request.what} onChange={(what) => update({ what })} />
                <TextField label="Fallback without it" value={request.fallback} onChange={(fallback) => update({ fallback })} />
                {request.type === "generate" && (
                  <TextField label="Image prompt" rows={3} value={request.prompt} onChange={(prompt) => update({ prompt })} />
                )}
              </CardContent>
            </Card>
          );
        })}
      </FieldSet>
    </FieldGroup>
  );
}

