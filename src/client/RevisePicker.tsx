import { XIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { CarouselData } from "../shared/stages.ts";
import { type Target, targetLabel } from "./previews.tsx";
import { Pick, TextField } from "./shared.tsx";

export type Change = Target & { note: string };
export type RevisionState = { changes: Change[]; target?: Target; note: string };
export const EMPTY_REVISION: RevisionState = { changes: [], note: "" };

/** The changes to send, including one still being typed. */
export function allChanges({ changes, target, note }: RevisionState): Change[] {
  return target && note.trim() ? [...changes, { ...target, note: note.trim() }] : changes;
}

export type Revision = { value: RevisionState; onChange: (value: RevisionState) => void };

/** Points at something new; a note still being typed is kept. */
export const pointAt = ({ value, onChange }: Revision, target?: Target) =>
  onChange({ changes: allChanges(value), target, note: "" });

/** The comments for what is on screen: the viewed slide, and the post as a whole. */
export function RevisionNotes({
  revision,
  slides,
  slide,
  images,
}: {
  revision: Revision;
  slides?: CarouselData["slides"];
  slide?: number;
  /** Library and post images that can be asked onto the viewed slide. */
  images?: [string, string][];
}) {
  const { value, onChange } = revision;
  const here = (target: Target) => slide === undefined || target.slide === undefined || target.slide === slide;
  const elsewhere = value.changes.filter((c) => !here(c)).length;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-3">
        <Button variant="outline" size="sm" onClick={() => pointAt(revision, {})}>
          Comment on the whole post
        </Button>
        {slide !== undefined && images && images.length > 0 && (
          <Pick
            label="Put an asset on this slide"
            value=""
            options={[["", "Choose"], ...images]}
            onChange={(id) =>
              id && onChange({ ...value, changes: [...allChanges(value), { slide, note: `Use asset ${id} on this slide.` }], note: "" })
            }
          />
        )}
      </div>
      {value.target && here(value.target) && (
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
            size="sm"
            disabled={!value.note.trim()}
            onClick={() => pointAt(revision)}
          >
            Add note
          </Button>
        </div>
      )}
      <ul className="flex flex-col gap-2">
        {value.changes.map(
          (change, i) =>
            here(change) && (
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
            ),
        )}
      </ul>
      {elsewhere > 0 && <p className="text-sm text-muted-foreground">{elsewhere} more on other slides.</p>}
    </div>
  );
}
