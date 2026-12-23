import type { ReactNode } from "react";
import type { ReadyTemplateId } from "../shared/templates.ts";

type Fields = Record<string, string | undefined>;
type SlideProps = { fields: Fields; handle: string; page: number; total: number };

function Frame({ kind, children, handle, page, total }: SlideProps & { kind: string; children: ReactNode }) {
  return (
    <main className={`slide slide--${kind}`}>
      <div className="content">{children}</div>
      <footer>
        <span>{handle}</span>
        <span>
          {page} / {total}
        </span>
      </footer>
    </main>
  );
}

function Cover(props: SlideProps) {
  return (
    <Frame kind="cover" {...props}>
      <div className="rule" />
      <h1>{props.fields.headline}</h1>
      {props.fields.subhead && <p>{props.fields.subhead}</p>}
    </Frame>
  );
}

function Text(props: SlideProps) {
  return (
    <Frame kind="text" {...props}>
      {props.fields.title && <h2>{props.fields.title}</h2>}
      <p>{props.fields.body}</p>
    </Frame>
  );
}

export const SLIDE_COMPONENTS: Record<ReadyTemplateId, (props: SlideProps) => ReactNode> = {
  cover: Cover,
  text: Text,
};
