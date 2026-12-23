import { useMutation, useQuery } from "@tanstack/react-query";
import { useParams } from "react-router";
import { type Draft, dimensions } from "../shared/schemas.ts";
import { api } from "./api.ts";

const PREVIEW_WIDTH = 324;

export function DraftPage() {
  const { id = "" } = useParams();
  const query = useQuery({
    queryKey: ["draft", id],
    queryFn: () => api<{ draft: Draft; folder: string }>(`/api/drafts/${encodeURIComponent(id)}`),
  });
  const render = useMutation({
    mutationFn: () => api<{ files: string[] }>(`/api/drafts/${encodeURIComponent(id)}/render`, { method: "POST" }),
  });

  if (query.error) return <p className="text-red-700">{query.error.message}</p>;
  if (!query.data) return <p>Loading…</p>;

  const { draft, folder } = query.data;
  const { width, height } = dimensions(draft.size);
  const scale = PREVIEW_WIDTH / width;

  return (
    <main className="space-y-4">
      <h1 className="text-lg font-semibold">{draft.title}</h1>
      <div className="flex snap-x gap-4 overflow-x-auto pb-2">
        {draft.slides.map((slide, i) => (
          <div
            key={slide.id}
            className="shrink-0 snap-start overflow-hidden border border-neutral-200"
            style={{ width: PREVIEW_WIDTH, height: height * scale }}
          >
            <iframe
              title={`Slide ${i + 1}`}
              src={`/render/${draft.id}/${i + 1}`}
              sandbox="allow-same-origin"
              className="origin-top-left border-0"
              style={{ width, height, transform: `scale(${scale})` }}
            />
          </div>
        ))}
      </div>
      <p className="whitespace-pre-line">{draft.caption}</p>
      <button
        className="rounded bg-neutral-900 px-4 py-2 text-white disabled:opacity-50"
        disabled={render.isPending}
        onClick={() => render.mutate()}
      >
        {render.isPending ? "Rendering…" : "Render PNGs"}
      </button>
      {render.error && <p className="text-red-700">{render.error.message}</p>}
      {render.data && (
        <p className="text-sm break-all">
          Wrote {render.data.files.length} PNG files and caption.md to <code>{folder}</code>
        </p>
      )}
    </main>
  );
}
