import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { overflows } from "../shared/overflow.ts";
import { dimensions, type Draft } from "../shared/schemas.ts";
import type { CarouselData } from "../shared/stages.ts";
import { send } from "./api.ts";
import { ErrorText } from "./shared.tsx";

export type Target = { slide?: number; element?: string; part?: number };
type Page = { html: string } | { error: string };
type Measured = { overflows: boolean; parts: { name: string; left: number; top: number; width: number; height: number }[] };

const PREVIEW_WIDTH = 324;

export const targetLabel = ({ slide, element, part }: Target, slides: CarouselData["slides"] = []) => {
  if (part !== undefined) return `Part ${part}`;
  if (slide === undefined) return "The whole post";
  if (!element) return `Slide ${slide}`;
  const target = slides[slide - 1];
  return target && "template" in target ? `${target.id}.${element}` : `Slide ${slide}, ${element}`;
};

const same = (a: Target | undefined, b: Target) => a?.slide === b.slide && a?.element === b.element;

function Slide(props: {
  page: Page;
  number: number;
  draft: Draft;
  slideId?: string;
  selected?: Target;
  onSelect?: (target: Target) => void;
}) {
  const { page, number, draft, slideId, selected, onSelect } = props;
  const [measured, setMeasured] = useState<Measured>();
  const { width, height } = dimensions(draft.size);
  const scale = PREVIEW_WIDTH / width;

  // The frame runs no scripts; we read its layout from outside to place the click areas.
  async function measure(frame: HTMLIFrameElement) {
    const doc = frame.contentDocument;
    if (!doc?.body) return;
    await doc.fonts.ready;
    await Promise.all([...doc.images].map((image) => image.decode().catch(() => {})));
    setMeasured({
      overflows: overflows(doc.body),
      parts: [...doc.querySelectorAll<HTMLElement>("[data-el], [data-edit]")].map((element) => {
        const box = element.getBoundingClientRect();
        const name = element.dataset.el ?? element.dataset.edit!;
        return { name, left: box.left, top: box.top, width: box.width, height: box.height };
      }),
    });
  }

  return (
    <div className="flex shrink-0 snap-start flex-col gap-2" style={{ width: PREVIEW_WIDTH }}>
      <div
        className={cn("relative overflow-hidden border", same(selected, { slide: number }) && "ring-3 ring-ring")}
        style={{ height: height * scale }}
      >
        {"html" in page ? (
          <iframe
            title={`Slide ${number}`}
            srcDoc={page.html}
            sandbox="allow-same-origin"
            className="origin-top-left border-0"
            style={{ width, height, transform: `scale(${scale})` }}
            onLoad={(e) => void measure(e.currentTarget)}
          />
        ) : (
          <p className="p-3 text-sm text-destructive">{page.error}</p>
        )}
        {onSelect &&
          measured?.parts.map((part) => {
            const id = slideId ? `${slideId}.${part.name}` : part.name;
            return (
              <button
                key={part.name}
                type="button"
                aria-label={`Comment on ${id}`}
                title={id}
                className={cn(
                  "absolute cursor-pointer rounded-sm border border-dashed border-transparent hover:border-ring hover:bg-ring/15",
                  same(selected, { slide: number, element: part.name }) && "border-solid border-primary bg-ring/25",
                )}
                style={{ left: part.left * scale, top: part.top * scale, width: part.width * scale, height: part.height * scale }}
                onClick={() => onSelect({ slide: number, element: part.name })}
              />
            );
          })}
      </div>
      {measured?.overflows && <Badge variant="destructive">Does not fit: shorten the text or remove the image</Badge>}
      {onSelect && (
        <>
          {/* The same choices as a list, for small or hidden elements. */}
          <details className="text-sm">
            <summary className="cursor-pointer">Elements by id</summary>
            <ul className="flex flex-wrap gap-1 pt-1">
              {measured?.parts.map((part) => (
                <li key={part.name}>
                  <Button size="xs" variant="outline" onClick={() => onSelect({ slide: number, element: part.name })}>
                    {slideId ? `${slideId}.${part.name}` : part.name}
                  </Button>
                </li>
              ))}
            </ul>
          </details>
          <Button
            variant={same(selected, { slide: number }) ? "secondary" : "outline"}
            size="sm"
            onClick={() => onSelect({ slide: number })}
          >
            Comment on slide {number}
          </Button>
        </>
      )}
    </div>
  );
}

/** Draws slides as they are in the form, saved or not, with the same renderer as the export. */
export function SlidePreviews(props: {
  draft: Draft;
  slides: CarouselData["slides"];
  selected?: Target;
  onSelect?: (target: Target) => void;
}) {
  const { draft, slides, ...rest } = props;
  const preview = useQuery({
    queryKey: ["preview", draft.id, draft.size, draft.updatedAt, slides],
    queryFn: () => send<{ pages: Page[] }>("POST", `/api/drafts/${draft.id}/preview`, { slides }),
    placeholderData: (previous) => previous,
  });
  return (
    <>
      <ErrorText error={preview.error} />
      <div className="flex snap-x gap-4 overflow-x-auto p-1">
        {preview.data?.pages.map((page, i) => (
          <Slide key={slides[i]?.id ?? i} page={page} number={i + 1} draft={draft} slideId={slides[i]?.id} {...rest} />
        ))}
      </div>
    </>
  );
}
