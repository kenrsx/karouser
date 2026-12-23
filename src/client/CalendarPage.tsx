import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Button, buttonVariants } from "@/components/ui/button";
import { addDays, localDay, monthRange, startOfWeek } from "../shared/dates.ts";
import { isPosted, plannedDays, type Post, postedDays } from "../shared/posts.ts";
import { cn } from "@/lib/utils";
import { companyUrl, send } from "./api.ts";
import { usePosts, useRefreshPosts } from "./hooks.ts";
import { PostContext } from "./PostMenu.tsx";
import { ErrorText, TextField } from "./shared.tsx";

export function CalendarPage() {
  const [params, setParams] = useSearchParams();
  const refresh = useRefreshPosts();
  const posts = usePosts().data?.posts ?? [];
  const today = localDay();
  const month = params.get("month") ?? today.slice(0, 7);
  const [first, last] = monthRange(`${month}-01`);
  const [adding, setAdding] = useState<string>();
  const [title, setTitle] = useState("");

  const move = useMutation({
    mutationFn: ({ id, date }: { id: string; date: string | null }) => send("PUT", `/api/drafts/${id}`, { scheduledFor: date }),
    onSuccess: () => refresh(),
  });
  const create = useMutation({
    mutationFn: () => send("POST", "/api/drafts", { title, scheduledFor: adding }),
    onSuccess: async () => {
      setAdding(undefined);
      setTitle("");
      await refresh();
    },
  });

  const days: string[] = [];
  for (let day = startOfWeek(first); day <= last || days.length % 7; day = addDays(day, 1)) days.push(day);
  const shift = (n: number) => setParams({ month: (n < 0 ? addDays(first, -1) : addDays(last, 1)).slice(0, 7) });
  const onDay = (post: Post, day: string) => (isPosted(post) ? postedDays(post) : plannedDays(post)).includes(day);

  const chip = (post: Post) => (
    <PostContext key={post.id} post={post}>
      <Link
        to={`../drafts/${post.id}`}
        relative="path"
        draggable={!isPosted(post)}
        onDragStart={(e) => e.dataTransfer.setData("text/post", post.id)}
        className={cn("block truncate rounded px-1 text-xs", isPosted(post) ? "bg-muted text-muted-foreground" : "bg-secondary")}
        title={post.title}
      >
        {post.title}
      </Link>
    </PostContext>
  );
  const drop = (date: string | null) => ({
    onDragOver: (e: React.DragEvent) => e.preventDefault(),
    onDrop: (e: React.DragEvent) => {
      const id = e.dataTransfer.getData("text/post");
      if (id) move.mutate({ id, date });
    },
  });
  const unplanned = posts.filter((p) => !isPosted(p) && !plannedDays(p).length);

  return (
    <main className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => shift(-1)}>
          Previous
        </Button>
        <h1 className="text-lg font-semibold">
          {new Date(`${first}T12:00`).toLocaleDateString("en", { month: "long", year: "numeric" })}
        </h1>
        <Button size="sm" variant="outline" onClick={() => shift(1)}>
          Next
        </Button>
        <span className="flex-1" />
        <a href={companyUrl("/api/calendar.ics")} download className={buttonVariants({ variant: "outline", size: "sm" })}>
          Download .ics
        </a>
      </div>
      <ErrorText error={move.error ?? create.error} />
      {adding && (
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <TextField label={`New post on ${adding}`} rows={1} value={title} onChange={setTitle} />
          </div>
          <Button disabled={!title.trim()} onClick={() => create.mutate()}>
            Add
          </Button>
          <Button variant="ghost" onClick={() => setAdding(undefined)}>
            Cancel
          </Button>
        </div>
      )}
      <div className="grid grid-cols-7 border-t border-l text-sm">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <div key={d} className="border-r border-b p-1 font-medium">
            {d}
          </div>
        ))}
        {days.map((day) => (
          <div key={day} {...drop(day)} className={cn("flex min-h-20 min-w-0 flex-col gap-1 border-r border-b p-1", (day < first || day > last) && "opacity-40")}>
            <button type="button" className={cn("self-start text-xs hover:underline", day === today && "font-bold")} aria-label={`Add a post on ${day}`} onClick={() => setAdding(day)}>
              {Number(day.slice(8))} +
            </button>
            {posts.filter((p) => onDay(p, day)).map(chip)}
          </div>
        ))}
      </div>
      <section {...drop(null)} className="rounded-lg border p-3">
        <h2 className="pb-2 text-sm font-medium">No date (drag onto a day, or drop here to remove a date)</h2>
        <div className="flex flex-wrap gap-1">{unplanned.map(chip)}</div>
      </section>
    </main>
  );
}
