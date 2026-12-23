import { XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { Draft } from "../shared/schemas.ts";
import { type CarouselData, isThread, type ThreadData } from "../shared/stages.ts";
import { SlidePreviews, type Target, targetLabel } from "./previews.tsx";
import { TextField } from "./shared.tsx";

export type Change = Target & { note: string };
export type RevisionState = { changes: Change[]; target?: Target; note: string };
export const EMPTY_REVISION: RevisionState = { changes: [], note: "" };

/** The changes to send, including one still being typed. */
export function allChanges({ changes, target, note }: RevisionState): Change[] {
  return target && note.trim() ? [...changes, { ...target, note: note.trim() }] : changes;
}

export function RevisePicker(props: {
  draft: Draft;
  built: CarouselData | ThreadData;
  value: RevisionState;
  onChange: (value: RevisionState) => void;
}) {
  const { draft, built, value, onChange } = props;
  const select = (target: Target) => onChange({ changes: allChanges(value), target, note: "" });
  const slides = "slides" in built ? built.slides : [];

  return (
    <Card>
      <CardHeader>
        <CardTitle>What should change?</CardTitle>
        <CardDescription>
          {isThread(draft)
            ? "Comment on a part or on everything."
            : "Click any element on a slide (every one has its own id), comment on a whole slide, or on everything."}{" "}
          Add as many notes as you like, then copy one prompt.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {"slides" in built ? (
          <SlidePreviews draft={draft} slides={built.slides} selected={value.target} onSelect={select} />
        ) : (
          <ol className="flex flex-col gap-2">
            {built.parts.map((part, i) => (
              <li key={part.id} className="flex items-start gap-2 rounded-lg border p-3">
                <p className="flex-1 text-sm whitespace-pre-line">{part.text}</p>
                <Button size="sm" variant="outline" onClick={() => select({ part: i + 1 })}>
                  Comment on part {i + 1}
                </Button>
              </li>
            ))}
          </ol>
        )}
        <Button variant="outline" className="self-start" onClick={() => select({})}>
          Comment on the whole post
        </Button>
        {value.target && (
          <div className="flex flex-col gap-2">
            <TextField
              label={`Note for: ${targetLabel(value.target, slides)}`}
              value={value.note}
              onChange={(note) => onChange({ ...value, note })}
              placeholder="For example: shorter and more direct"
            />
            <Button
              className="self-start"
              variant="secondary"
              disabled={!value.note.trim()}
              onClick={() => onChange({ changes: allChanges(value), note: "" })}
            >
              Add note
            </Button>
          </div>
        )}
        {value.changes.length > 0 && (
          <ul className="flex flex-col gap-2">
            {value.changes.map((change, i) => (
              <li key={i} className="flex items-start gap-2">
                <Badge variant="secondary">{targetLabel(change, slides)}</Badge>
                <span className="flex-1 text-sm">{change.note}</span>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Remove note ${i + 1}`}
                  onClick={() => onChange({ ...value, changes: value.changes.filter((_, j) => j !== i) })}
                >
                  <XIcon />
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
