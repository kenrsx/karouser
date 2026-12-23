import { useQuery } from "@tanstack/react-query";
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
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

/** Wide enough to read the slide, narrow enough to fit a laptop screen. */
const MAX_WIDTH = 540;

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
  /** Width on screen; 0 while the panel is hidden. */
  width: number;
  shown: boolean;
  selected?: Target;
  onSelect?: (target: Target) => void;
  onMeasure: (overflows: boolean) => void;
}) {
  const { page, number, draft, slideId, shown, selected, onSelect, onMeasure } = props;
  const [measured, setMeasured] = useState<Measured>();
  const [loads, setLoads] = useState(0);
  const frame = useRef<HTMLIFrameElement>(null);
  const { width, height } = dimensions(draft.size);
  const scale = props.width / width;
  const visible = props.width > 0;

  // The frame runs no scripts; we read its layout from outside to place the click areas.
  // A hidden frame has no layout, so this runs again when the panel appears.
  useEffect(() => {
    const doc = frame.current?.contentDocument;
    if (!loads || !visible || !doc?.body) return;
    void (async () => {
      await doc.fonts.ready;
      await Promise.all([...doc.images].map((image) => image.decode().catch(() => {})));
      const result = {
        overflows: overflows(doc.body),
        parts: [...doc.querySelectorAll<HTMLElement>("[data-el], [data-edit]")].map((element) => {
          const box = element.getBoundingClientRect();
          const name = element.dataset.el ?? element.getAttribute("data-edit")!;
          return { name, left: box.left, top: box.top, width: box.width, height: box.height };
        }),
      };
      setMeasured(result);
      onMeasure(result.overflows);
    })();
  }, [loads, visible]);

  const id = (name: string) => (slideId ? `${slideId}.${name}` : name);
  return (
    // All slides stay loaded on top of each other, so each one is checked for fit.
    <div className={cn("col-start-1 row-start-1 flex flex-col gap-2", !shown && "invisible")} inert={!shown}>
      <div
        className={cn("relative overflow-hidden border", same(selected, { slide: number }) && "ring-3 ring-ring")}
        style={{ width: props.width, height: height * scale }}
      >
        {"html" in page ? (
          <iframe
            ref={frame}
            title={`Slide ${number}`}
            srcDoc={page.html}
            sandbox="allow-same-origin"
            className="origin-top-left border-0"
            style={{ width, height, transform: `scale(${scale})` }}
            onLoad={() => setLoads((n) => n + 1)}
          />
        ) : (
          <p className="p-3 text-sm text-destructive">{page.error}</p>
        )}
        {onSelect &&
          measured?.parts.map((part) => (
            <button
              key={part.name}
              type="button"
              aria-label={`Comment on ${id(part.name)}`}
              title={id(part.name)}
              className={cn(
                "absolute cursor-pointer rounded-sm border border-dashed border-transparent hover:border-ring hover:bg-ring/15",
                same(selected, { slide: number, element: part.name }) && "border-solid border-primary bg-ring/25",
              )}
              style={{ left: part.left * scale, top: part.top * scale, width: part.width * scale, height: part.height * scale }}
              onClick={() => onSelect({ slide: number, element: part.name })}
            />
          ))}
      </div>
      {measured?.overflows && <Badge variant="destructive">Does not fit: shorten the text or remove the image</Badge>}
      {onSelect && (
        <>
          <Button
            variant={same(selected, { slide: number }) ? "secondary" : "outline"}
            size="sm"
            onClick={() => onSelect({ slide: number })}
          >
            Comment on slide {number}
          </Button>
          {/* The same choices as a list, for small or hidden elements. */}
          <details className="text-sm" style={{ width: props.width }}>
            <summary className="cursor-pointer">Elements by id</summary>
            <ul className="flex flex-wrap gap-1 pt-1">
              {measured?.parts.map((part) => (
                <li key={part.name}>
                  <Button size="xs" variant="outline" onClick={() => onSelect({ slide: number, element: part.name })}>
                    {id(part.name)}
                  </Button>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </div>
  );
}

/** A carousel of the slides as they are in the form, saved or not, drawn by the same renderer as the export. */
export function SlidePreviews(props: {
  draft: Draft;
  slides: CarouselData["slides"];
  /** Which slide is shown, when the parent needs to know. */
  index?: number;
  onIndex?: (index: number) => void;
  selected?: Target;
  onSelect?: (target: Target) => void;
  /** Slide numbers that have a comment waiting. */
  noted?: Set<number>;
}) {
  const { draft, slides, selected, onSelect, noted } = props;
  const [own, setOwn] = useState(0);
  const [width, setWidth] = useState(0);
  const [tooBig, setTooBig] = useState<Record<string, boolean>>({});
  const box = useRef<HTMLDivElement>(null);
  const preview = useQuery({
    queryKey: ["preview", draft.id, draft.size, draft.updatedAt, slides],
    queryFn: () => send<{ pages: Page[] }>("POST", `/api/drafts/${draft.id}/preview`, { slides }),
    placeholderData: (previous) => previous,
  });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(Math.min(MAX_WIDTH, Math.floor(entry!.contentRect.width))));
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, []);

  const count = slides.length;
  const index = Math.max(0, Math.min(props.index ?? own, count - 1));
  const go = (to: number) => {
    if (to < 0 || to >= count) return;
    setOwn(to);
    props.onIndex?.(to);
  };

  return (
    <div
      ref={box}
      className="flex w-full flex-col items-center gap-3"
      role="group"
      aria-roledescription="carousel"
      aria-label="Slides"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") go(index - 1);
        if (e.key === "ArrowRight") go(index + 1);
      }}
    >
      <ErrorText error={preview.error} />
      <nav className="flex flex-wrap items-center justify-center gap-1">
        <Button variant="outline" size="icon-sm" aria-label="Previous slide" disabled={index === 0} onClick={() => go(index - 1)}>
          <ChevronLeftIcon />
        </Button>
        {slides.map((slide, i) => (
          <Button
            key={slide.id}
            size="icon-sm"
            variant={i === index ? "default" : tooBig[slide.id] ? "destructive" : "ghost"}
            aria-label={`Show slide ${i + 1}${tooBig[slide.id] ? ", does not fit" : ""}${noted?.has(i + 1) ? ", has comments" : ""}`}
            aria-current={i === index ? "true" : undefined}
            onClick={() => go(i)}
          >
            {i + 1}
            {noted?.has(i + 1) && <span aria-hidden>•</span>}
          </Button>
        ))}
        <Button variant="outline" size="icon-sm" aria-label="Next slide" disabled={index >= count - 1} onClick={() => go(index + 1)}>
          <ChevronRightIcon />
        </Button>
      </nav>
      <div className="grid">
        {preview.data?.pages.slice(0, count).map((page, i) => (
          <Slide
            key={slides[i]?.id ?? i}
            page={page}
            number={i + 1}
            draft={draft}
            slideId={slides[i]?.id}
            width={width}
            shown={i === index}
            selected={selected}
            onSelect={onSelect}
            onMeasure={(value) => setTooBig((all) => ({ ...all, [slides[i]!.id]: value }))}
          />
        ))}
      </div>
    </div>
  );
}
