import { ArrowDownIcon, ArrowLeftIcon, ArrowRightIcon, ArrowUpIcon, PlusIcon, Trash2Icon } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { count, cutoff, limitFor, partProblems, splitThread } from "../shared/counting.ts";
import { type Config, type Draft, type ElementStyle, TEMPLATE_IDS } from "../shared/schemas.ts";
import type { CarouselData, ThreadData } from "../shared/stages.ts";
import { usesAsset } from "../shared/asset-refs.ts";
import { toFreeform } from "../shared/freeform.ts";
import { isTemplate, slideElements, TEMPLATE_FIELDS } from "../shared/templates.ts";
import { send } from "./api.ts";
import { move, replace, StringList, without } from "./forms.tsx";
import { useAssets, useSettings } from "./hooks.ts";
import { InstagramPreview } from "./InstagramPreview.tsx";
import { SlidePreviews } from "./previews.tsx";
import { allChanges, pointAt, type Revision, RevisionNotes } from "./RevisePicker.tsx";
import { Notice, Pick, TextField, useCopy } from "./shared.tsx";

type Slide = CarouselData["slides"][number];
type TemplateSlide = Extract<Slide, { template: string }>;
type HtmlSlide = Extract<Slide, { html: string }>;
/** Given when the post can be revised: comments, and the button that copies them. */
type Review = { revision?: Revision; action?: ReactNode };

const newId = (prefix: string) => `${prefix}-${Math.random().toString(36).slice(2, 7)}`;

const FREEFORM = "freeform";

/** Changing layout keeps the words where the new layout has a place for them. */
function changeLayout(slide: Slide, layout: string): Slide {
  if (layout === FREEFORM) return "template" in slide ? toFreeform(slide) : slide;
  const names = isTemplate(layout) ? Object.keys(TEMPLATE_FIELDS[layout]) : [];
  if ("template" in slide) {
    const fields = Object.fromEntries(names.flatMap((k) => (k in slide.fields ? [[k, slide.fields[k]]] : [])));
    return { ...slide, template: layout, fields, styles: undefined };
  }
  const texts = [...new DOMParser().parseFromString(slide.html, "text/html").querySelectorAll("[data-edit]")]
    .map((e) => e.textContent?.trim() ?? "")
    .filter(Boolean);
  const list = (name: string) => isTemplate(layout) && Boolean(TEMPLATE_FIELDS[layout][name]?.list);
  const fields = Object.fromEntries(
    names.flatMap((name, i) => {
      // The last field takes whatever text is left over.
      const value = list(name) ? texts.slice(i) : i === names.length - 1 ? texts.slice(i).join("\n") : texts[i];
      return value?.length ? [[name, value]] : [];
    }),
  );
  return { id: slide.id, template: layout, fields, assetId: /asset:((?:a|img)-\d+)/.exec(slide.html + slide.css)?.[1] };
}

/** Library assets plus this post's own images. */
function useImages(draft: Draft) {
  const assets = useAssets().data ?? [];
  return [...draft.images, ...assets.filter((a) => !a.archived)].map(
    (a): [string, string] => [a.id, `${a.id}: ${a.description.slice(0, 50)}`],
  );
}

/** Color, size, alignment and visibility of one element. */
function ElementStyles({ slide, update }: { slide: TemplateSlide; update: (slide: TemplateSlide) => void }) {
  const settings = useSettings().data;
  const [name, setName] = useState("");
  if (!settings) return null;
  const { brand } = settings;
  const elements = slideElements(slide, { handle: brand.handle, logo: Boolean(brand.logo) });
  const palette: [string, string][] = [["", "Default"], ...brand.palette.map((c): [string, string] => [c.name, `${c.name} ${c.hex}`])];
  const style = slide.styles?.[name] ?? {};
  const set = (patch: ElementStyle) => {
    const next = Object.fromEntries(Object.entries({ ...style, ...patch }).filter(([, v]) => v !== undefined && v !== false));
    const styles = { ...slide.styles, [name]: next };
    if (!Object.keys(next).length) delete styles[name];
    update({ ...slide, styles: Object.keys(styles).length ? styles : undefined });
  };
  return (
    <details>
      <summary className="cursor-pointer text-sm">Colors and element styles</summary>
      <div className="flex flex-col gap-3 pt-2">
        <div className="flex flex-wrap gap-3">
          {(["background", "text", "accent"] as const).map((key) => (
            <Pick
              key={key}
              label={`Slide ${key}`}
              value={slide.colors?.[key] ?? ""}
              options={palette}
              onChange={(v) => update({ ...slide, colors: { ...slide.colors, [key]: v || undefined } })}
            />
          ))}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <Pick label="Element" value={name} onChange={setName} options={[["", "Choose"], ...elements.map((e): [string, string] => [e.name, e.id])]} />
          {name && (
            <>
              <Pick label="Color" value={style.color ?? ""} options={palette} onChange={(v) => set({ color: v || undefined })} />
              <Pick
                label="Size"
                value={String(style.scale ?? "")}
                options={[["", "Default"], ...["0.6", "0.8", "1.2", "1.4", "1.7", "2"].map((v): [string, string] => [v, `${v}×`])]}
                onChange={(v) => set({ scale: v ? Number(v) : undefined })}
              />
              <Pick
                label="Align"
                value={style.align ?? ""}
                options={[["", "Default"], ["left", "Left"], ["center", "Center"], ["right", "Right"]]}
                onChange={(v) => set({ align: (v || undefined) as ElementStyle["align"] })}
              />
              <Button variant="outline" size="sm" onClick={() => set({ hidden: !style.hidden })}>
                {style.hidden ? "Show" : "Hide"}
              </Button>
            </>
          )}
        </div>
      </div>
    </details>
  );
}

function TemplateFields({ slide, update, images }: { slide: TemplateSlide; update: (s: TemplateSlide) => void; images: [string, string][] }) {
  if (!isTemplate(slide.template)) return null;
  const setField = (name: string, value: unknown) => {
    const fields: Record<string, unknown> = { ...slide.fields, [name]: value };
    if (value === "" && !TEMPLATE_FIELDS[slide.template as keyof typeof TEMPLATE_FIELDS][name]!.required) delete fields[name];
    update({ ...slide, fields });
  };
  return (
    <>
      {Object.entries(TEMPLATE_FIELDS[slide.template]).map(([name, spec]) =>
        spec.list ? (
          <StringList
            key={name}
            label={`${name} (${spec.list.min} to ${spec.list.max}, max ${spec.maxChars} characters)`}
            value={Array.isArray(slide.fields[name]) ? (slide.fields[name] as string[]) : []}
            onChange={(items) => setField(name, items)}
          />
        ) : (
          <TextField key={name} label={name} max={spec.maxChars} value={String(slide.fields[name] ?? "")} onChange={(v) => setField(name, v)} />
        ),
      )}
      <Pick label="Image" value={slide.assetId ?? ""} options={[["", "No image"], ...images]} onChange={(v) => update({ ...slide, assetId: v || undefined })} />
      <ElementStyles slide={slide} update={update} />
    </>
  );
}

function HtmlFields({ slide, update }: { slide: HtmlSlide; update: (s: HtmlSlide) => void }) {
  const names = [...new DOMParser().parseFromString(slide.html, "text/html").querySelectorAll<HTMLElement>("[data-edit]")].map(
    (e) => e.dataset.edit!,
  );
  const [name, setName] = useState("");
  const [text, setText] = useState("");
  const apply = async () => {
    const { html } = await send<{ html: string }>("POST", "/api/html-edit", { html: slide.html, name, value: text });
    update({ ...slide, html });
  };
  return (
    <>
      <div className="flex flex-wrap items-end gap-3">
        <Pick
          label="Edit the text of"
          value={name}
          options={[["", "Choose"], ...names.map((n): [string, string] => [n, n])]}
          onChange={(n) => {
            setName(n);
            const doc = new DOMParser().parseFromString(slide.html, "text/html");
            setText(doc.querySelector(`[data-edit="${CSS.escape(n)}"]`)?.textContent ?? "");
          }}
        />
        {name && (
          <>
            <Textarea aria-label="New text" className="max-w-sm" rows={2} value={text} onChange={(e) => setText(e.target.value)} />
            <Button size="sm" variant="secondary" onClick={() => void apply()}>
              Apply
            </Button>
          </>
        )}
      </div>
      <details>
        <summary className="cursor-pointer text-sm">HTML and CSS</summary>
        <div className="flex flex-col gap-2 pt-2">
          <Textarea aria-label="HTML" className="max-h-64 font-mono" value={slide.html} onChange={(e) => update({ ...slide, html: e.target.value })} />
          <Textarea aria-label="CSS" className="max-h-64 font-mono" value={slide.css} onChange={(e) => update({ ...slide, css: e.target.value })} />
        </div>
      </details>
    </>
  );
}

export function CarouselForm(props: { value: CarouselData; onChange: (v: CarouselData) => void; draft: Draft; limits: Config["limits"] } & Review) {
  const { value, onChange, draft, limits, revision, action } = props;
  const images = useImages(draft);
  const [viewed, setViewed] = useState(0);
  const [instagram, setInstagram] = useState(false);
  const index = Math.max(0, Math.min(viewed, value.slides.length - 1));
  const slide = value.slides[index];
  const setSlides = (slides: Slide[], show = index) => {
    onChange({ ...value, slides });
    setViewed(show);
  };
  const update = (next: Slide) => setSlides(replace(value.slides, index, next));
  // Pictures provided for a slide that no slide shows yet.
  const unused = (draft.brief?.data.assetRequests ?? []).flatMap((request) => {
    const assetId = draft.requestState[request.id]?.assetId;
    const used = value.slides.some((s) => ("template" in s ? s.assetId === assetId : usesAsset(s.html + s.css, assetId ?? "")));
    const target = value.slides[request.slide - 1];
    return assetId && !used && target && "template" in target ? [{ assetId, number: request.slide }] : [];
  });
  const add = () =>
    setSlides(
      [...value.slides, { id: newId("s"), html: '<main class="slide"><p data-edit="text">New slide</p></main>', css: "" }],
      value.slides.length,
    );
  return (
    <FieldGroup>
      {unused.map(({ assetId, number }) => (
        <Notice key={assetId}>
          {assetId} is not on any slide yet.{" "}
          <Button
            size="xs"
            variant="secondary"
            onClick={() => setSlides(value.slides.map((s, i) => (i === number - 1 && "template" in s ? { ...s, assetId } : s)), number - 1)}
          >
            Put it on slide {number}
          </Button>
        </Notice>
      ))}
      {draft.platform !== "x" && draft.platform !== "threads" && (
        <div className="flex justify-center gap-1">
          <Button size="sm" variant={instagram ? "ghost" : "secondary"} aria-pressed={!instagram} onClick={() => setInstagram(false)}>
            Edit slides
          </Button>
          <Button size="sm" variant={instagram ? "secondary" : "ghost"} aria-pressed={instagram} onClick={() => setInstagram(true)}>
            Instagram preview
          </Button>
        </div>
      )}
      {instagram && <InstagramPreview draft={draft} slides={value.slides} caption={value.caption} hashtags={value.hashtags} />}
      {/* Kept mounted, so every slide is still checked for fit. */}
      <div hidden={instagram}>
      <SlidePreviews
        draft={draft}
        slides={value.slides}
        index={index}
        onIndex={(to) => {
          setViewed(to);
          if (revision) pointAt(revision);
        }}
        selected={revision?.value.target}
        onSelect={revision && ((target) => pointAt(revision, target))}
        noted={new Set(revision && allChanges(revision.value).flatMap((c) => c.slide ?? []))}
      />
      </div>
      {revision && <RevisionNotes revision={revision} slides={value.slides} slide={index + 1} images={images} />}
      {action}
      {slide && (
        <Card key={slide.id} size="sm">
          <CardContent>
            <FieldSet>
              <FieldLegend variant="label">
                Edit slide {index + 1} by hand <Badge variant="outline">{slide.id}</Badge>
              </FieldLegend>
              <div className="flex flex-wrap items-center gap-2">
                <NativeSelect
                  aria-label={`Layout of slide ${index + 1}`}
                  value={"template" in slide ? slide.template : FREEFORM}
                  onChange={(e) => {
                    if ("html" in slide && !confirm("A template keeps only the words and picture. The freeform design of this slide is lost.")) return;
                    update(changeLayout(slide, e.target.value));
                  }}
                >
                  {[FREEFORM, ...TEMPLATE_IDS].map((t) => (
                    <NativeSelectOption key={t}>{t}</NativeSelectOption>
                  ))}
                </NativeSelect>
                <Button variant="outline" size="icon-sm" aria-label="Move earlier" disabled={index === 0} onClick={() => setSlides(move(value.slides, index, index - 1), index - 1)}>
                  <ArrowLeftIcon />
                </Button>
                <Button variant="outline" size="icon-sm" aria-label="Move later" disabled={index === value.slides.length - 1} onClick={() => setSlides(move(value.slides, index, index + 1), index + 1)}>
                  <ArrowRightIcon />
                </Button>
                <Button variant="ghost" size="sm" disabled={value.slides.length >= limits.slides} onClick={() => setSlides([...value.slides.slice(0, index + 1), { ...slide, id: newId("s") }, ...value.slides.slice(index + 1)], index + 1)}>
                  Duplicate
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setSlides(without(value.slides, index))}>
                  <Trash2Icon data-icon="inline-start" />
                  Delete slide
                </Button>
              </div>
              {"template" in slide ? (
                <TemplateFields slide={slide} update={update} images={images} />
              ) : (
                <HtmlFields slide={slide} update={update} />
              )}
            </FieldSet>
          </CardContent>
        </Card>
      )}
      <Button variant="outline" className="self-start" disabled={value.slides.length >= limits.slides} onClick={add}>
        <PlusIcon data-icon="inline-start" />
        Add slide
      </Button>
      <TextField label="Caption" rows={8} max={limits.captionChars} value={value.caption} onChange={(caption) => onChange({ ...value, caption })} />
      <TextField
        label={`Hashtags (up to ${limits.hashtags}, separated by spaces)`}
        rows={1}
        value={value.hashtags.map((t) => t && `#${t}`).join(" ")}
        onChange={(text) =>
          // A trailing space leaves an empty last tag, so that the next one can be typed.
          onChange({ ...value, hashtags: text === "" ? [] : text.split(/\s+/).map((t) => t.replace(/^#+/, "")) })
        }
      />
    </FieldGroup>
  );
}

export function ThreadForm(props: { value: ThreadData; onChange: (v: ThreadData) => void; draft: Draft; limits: Config["limits"] } & Review) {
  const { value, onChange, draft, limits, revision, action } = props;
  const platform = draft.platform === "threads" ? "threads" : "x";
  const limit = limitFor(platform, limits);
  const images = useImages(draft);
  const { copy, result } = useCopy();
  const setParts = (parts: ThreadData["parts"]) => onChange({ parts });
  return (
    <FieldGroup>
      {value.parts.map((part, i) => {
        const update = (patch: Partial<typeof part>) => setParts(replace(value.parts, i, { ...part, ...patch }));
        const problems = partProblems(platform, part.text, limits);
        const cut = cutoff(platform, part.text, limit);
        const split = splitThread(part.text);
        return (
          <Card key={part.id} size="sm">
            <CardContent className="flex flex-col gap-2">
              <Field>
                <div className="flex justify-between">
                  <FieldLabel htmlFor={`part-${part.id}`}>Part {i + 1}</FieldLabel>
                  <span className={problems.length ? "text-sm text-destructive" : "text-sm text-muted-foreground"}>
                    {count(platform, part.text)} / {limit}
                  </span>
                </div>
                <Textarea id={`part-${part.id}`} rows={4} aria-invalid={problems.length > 0} value={part.text} onChange={(e) => update({ text: e.target.value })} />
              </Field>
              <p className="rounded-md bg-muted p-3 text-sm whitespace-pre-wrap" aria-label={`Preview of part ${i + 1}`}>
                {part.text.slice(0, cut)}
                {cut < part.text.length && <mark className="bg-destructive/25">{part.text.slice(cut)}</mark>}
              </p>
              {problems.map((p) => (
                <Badge key={p} variant="destructive">
                  {p}
                </Badge>
              ))}
              <div className="flex flex-wrap items-center gap-2">
                {revision && (
                  <Button size="sm" variant="secondary" onClick={() => pointAt(revision, { part: i + 1 })}>
                    Comment on part {i + 1}
                  </Button>
                )}
                <Button size="sm" variant="outline" onClick={() => void copy(part.text)}>
                  Copy part {i + 1}
                </Button>
                {split.length > 1 && (
                  <Button size="sm" variant="secondary" onClick={() => setParts([...value.parts.slice(0, i), ...split.map((text, j) => ({ id: j ? newId("t") : part.id, text, media: j ? [] : part.media })), ...value.parts.slice(i + 1)])}>
                    Split into {split.length} parts at ---
                  </Button>
                )}
                <Button size="icon-sm" variant="outline" aria-label="Move up" disabled={i === 0} onClick={() => setParts(move(value.parts, i, i - 1))}>
                  <ArrowUpIcon />
                </Button>
                <Button size="icon-sm" variant="outline" aria-label="Move down" disabled={i === value.parts.length - 1} onClick={() => setParts(move(value.parts, i, i + 1))}>
                  <ArrowDownIcon />
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setParts(without(value.parts, i))}>
                  <Trash2Icon data-icon="inline-start" />
                  Delete
                </Button>
              </div>
              <Pick
                label="Attached image"
                value={part.media[0]?.assetId ?? ""}
                options={[["", "None"], ...images]}
                onChange={(v) => {
                  const note = part.media[0]?.note ?? "";
                  update({ media: v || note ? [{ assetId: v || undefined, note }] : [] });
                }}
              />
              {part.media[0]?.note && <p className="text-sm text-muted-foreground">Media idea: {part.media[0].note}</p>}
            </CardContent>
          </Card>
        );
      })}
      <Button variant="outline" className="self-start" disabled={value.parts.length >= limits.parts} onClick={() => setParts([...value.parts, { id: newId("t"), text: "", media: [] }])}>
        <PlusIcon data-icon="inline-start" />
        Add part
      </Button>
      {result}
      {revision && <RevisionNotes revision={revision} />}
      {action}
    </FieldGroup>
  );
}
