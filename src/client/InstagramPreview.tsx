import { useQuery } from "@tanstack/react-query";
import { BookmarkIcon, ChevronLeftIcon, ChevronRightIcon, HeartIcon, MessageCircleIcon, SendIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { dimensions, type Draft } from "../shared/schemas.ts";
import type { CarouselData } from "../shared/stages.ts";
import { companyUrl, send } from "./api.ts";
import { useChannels } from "./hooks.ts";
import { ErrorText } from "./shared.tsx";

/** The width of a post on a phone. */
const WIDTH = 375;

/** How the carousel reads in an Instagram feed. An impression, not a copy of the app. */
export function InstagramPreview(props: { draft: Draft; slides: CarouselData["slides"]; caption: string; hashtags: string[] }) {
  const { draft, slides, caption } = props;
  const account = useChannels().data?.find((c) => c.platform === "instagram");
  const [at, setAt] = useState(0);
  const [more, setMore] = useState(false);
  const preview = useQuery({
    queryKey: ["preview", draft.id, draft.size, draft.updatedAt, slides],
    queryFn: () => send<{ pages: ({ html: string } | { error: string })[] }>("POST", `/api/drafts/${draft.id}/preview`, { slides }),
    placeholderData: (previous) => previous,
  });
  const count = slides.length;
  const index = Math.max(0, Math.min(at, count - 1));
  const { width, height } = dimensions(draft.size);
  const scale = WIDTH / width;
  const page = preview.data?.pages[index];
  const name = account?.username || "your_account";
  const text = [caption, props.hashtags.filter(Boolean).map((t) => `#${t}`).join(" ")].filter(Boolean).join("\n\n");
  const long = text.length > 125 || text.includes("\n");

  return (
    <article className="mx-auto max-w-full overflow-hidden rounded-lg border bg-background" style={{ width: WIDTH }} aria-label="Instagram preview">
      <header className="flex items-center gap-2 p-3">
        {account?.avatar ? (
          <img src={companyUrl(`/avatars/${account.id}`)} alt="" className="size-8 rounded-full object-cover" />
        ) : (
          <span className="size-8 rounded-full bg-muted" />
        )}
        <span className="text-sm font-semibold">{name}</span>
      </header>
      <div className="relative overflow-hidden bg-muted" style={{ height: height * scale }}>
        {page && "html" in page && (
          <iframe
            title={`Instagram slide ${index + 1}`}
            srcDoc={page.html}
            sandbox="allow-same-origin"
            tabIndex={-1}
            className="pointer-events-none origin-top-left border-0"
            style={{ width, height, transform: `scale(${scale})` }}
          />
        )}
        {page && "error" in page && <p className="p-3 text-sm text-destructive">{page.error}</p>}
        {count > 1 && (
          <span className="absolute top-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-xs text-white">
            {index + 1}/{count}
          </span>
        )}
        {index > 0 && (
          <Button variant="secondary" size="icon-sm" className="absolute top-1/2 left-2 -translate-y-1/2 rounded-full" aria-label="Previous slide" onClick={() => setAt(index - 1)}>
            <ChevronLeftIcon />
          </Button>
        )}
        {index < count - 1 && (
          <Button variant="secondary" size="icon-sm" className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full" aria-label="Next slide" onClick={() => setAt(index + 1)}>
            <ChevronRightIcon />
          </Button>
        )}
      </div>
      <div className="relative flex items-center gap-4 p-3" aria-hidden>
        <HeartIcon className="size-6" />
        <MessageCircleIcon className="size-6 -scale-x-100" />
        <SendIcon className="size-6" />
        {count > 1 && (
          <span className="absolute inset-x-0 flex justify-center gap-1">
            {slides.slice(0, 20).map((slide, i) => (
              <span key={slide.id} className={cn("size-1.5 rounded-full", i === index ? "bg-primary" : "bg-muted-foreground/40")} />
            ))}
          </span>
        )}
        <BookmarkIcon className="ml-auto size-6" />
      </div>
      {text && (
        <p className="px-3 pb-3 text-sm whitespace-pre-line">
          <span className="font-semibold">{name}</span> <span className={cn(!more && long && "line-clamp-2")}>{text}</span>
          {long && (
            <button type="button" className="text-muted-foreground" onClick={() => setMore(!more)}>
              {more ? "less" : "more"}
            </button>
          )}
        </p>
      )}
      <ErrorText error={preview.error} />
    </article>
  );
}
