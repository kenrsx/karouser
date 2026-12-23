import type { CSSProperties, ReactNode } from "react";
import type { ElementStyle, TemplateId } from "../shared/schemas.ts";

export type SlideProps = {
  slideId: string;
  fields: Record<string, unknown>;
  image?: string;
  logo?: string;
  handle: string;
  page: number;
  total: number;
  styles: Record<string, ElementStyle>;
  /** Palette name to hex. */
  colors: Map<string, string>;
};

/**
 * Attributes for one element: a unique id for pointing at it, and its overrides.
 * Returns null when the element is hidden.
 */
function part(props: SlideProps, name: string, paint: "color" | "backgroundColor" = "color") {
  const style = props.styles[name];
  if (style?.hidden) return null;
  const css: CSSProperties = {};
  const color = style?.color ? props.colors.get(style.color) : undefined;
  if (color) css[paint] = color;
  if (style?.scale) css.zoom = style.scale;
  if (style?.align) css.textAlign = style.align;
  return { "data-el": name, "data-id": `${props.slideId}.${name}`, style: css };
}

const text = (props: SlideProps, name: string) => (typeof props.fields[name] === "string" ? (props.fields[name] as string) : "");

function El(props: { slide: SlideProps; name: string; as: "h1" | "h2" | "p" | "div" | "span"; className?: string }) {
  const { slide, name, as: Tag, className } = props;
  const value = text(slide, name);
  const attributes = part(slide, name);
  return value && attributes ? (
    <Tag className={className} {...attributes}>
      {value}
    </Tag>
  ) : null;
}

function Picture(props: SlideProps) {
  const attributes = part(props, "image");
  return props.image && attributes ? <img className="picture" src={props.image} alt="" {...attributes} /> : null;
}

/** The accent line or quote mark. */
function Mark(props: SlideProps & { className: string; paint?: "color" | "backgroundColor"; children?: ReactNode }) {
  const attributes = part(props, "mark", props.paint);
  return attributes ? (
    <div className={props.className} {...attributes}>
      {props.children}
    </div>
  ) : null;
}

const Cover = (props: SlideProps) => (
  <>
    <Picture {...props} />
    <Mark {...props} className="rule" paint="backgroundColor" />
    <El slide={props} name="headline" as="h1" />
    <El slide={props} name="subhead" as="p" />
  </>
);

const Text = (props: SlideProps) => (
  <>
    <Picture {...props} />
    <El slide={props} name="title" as="h2" />
    <El slide={props} name="body" as="p" />
  </>
);

function List(props: SlideProps) {
  const items = Array.isArray(props.fields.item) ? (props.fields.item as string[]) : [];
  return (
    <>
      <Picture {...props} />
      <El slide={props} name="title" as="h2" />
      <ol>
        {items.map((item, i) => {
          const attributes = part(props, `item-${i + 1}`);
          return attributes ? (
            <li key={i} {...attributes}>
              <b>{i + 1}</b>
              <span>{item}</span>
            </li>
          ) : null;
        })}
      </ol>
    </>
  );
}

const BigNumber = (props: SlideProps) => (
  <>
    <Picture {...props} />
    <El slide={props} name="number" as="h1" />
    <El slide={props} name="label" as="h2" />
    <El slide={props} name="detail" as="p" />
  </>
);

const Quote = (props: SlideProps) => (
  <>
    <Picture {...props} />
    <Mark {...props} className="quote-mark">
      “
    </Mark>
    <El slide={props} name="quote" as="h2" />
    <El slide={props} name="author" as="p" />
  </>
);

const Cta = (props: SlideProps) => (
  <>
    <Picture {...props} />
    <El slide={props} name="headline" as="h1" />
    <El slide={props} name="button" as="div" className="button" />
  </>
);

const TEMPLATES: Record<TemplateId, (props: SlideProps) => ReactNode> = {
  cover: Cover,
  text: Text,
  list: List,
  "big-number": BigNumber,
  quote: Quote,
  cta: Cta,
};

export function SlideView(props: SlideProps & { template: TemplateId; vars: CSSProperties }) {
  const background = props.styles.background?.color ? props.colors.get(props.styles.background.color) : undefined;
  const logo = part(props, "logo");
  const handle = part(props, "handle");
  const page = part(props, "page");
  const Body = TEMPLATES[props.template];
  return (
    <main
      className={`slide slide--${props.template}`}
      data-el="background"
      data-id={`${props.slideId}.background`}
      style={{ ...props.vars, ...(background ? { backgroundColor: background } : {}) }}
    >
      <div className="content">
        <Body {...props} />
      </div>
      <footer>
        <span className="who">
          {props.logo && logo && <img className="logo" src={props.logo} alt="" {...logo} />}
          {props.handle && handle && <span {...handle}>{props.handle}</span>}
        </span>
        {page && (
          <span {...page}>
            {props.page} / {props.total}
          </span>
        )}
      </footer>
    </main>
  );
}
