import { useMutation } from "@tanstack/react-query";
import { MoreVerticalIcon } from "lucide-react";
import { createContext, type ReactNode, useContext, useState } from "react";
import { useNavigate, useParams } from "react-router";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Post } from "../shared/posts.ts";
import { type Draft, type Platform, PLATFORM_LABELS, PLATFORMS } from "../shared/schemas.ts";
import { api, send } from "./api.ts";
import { useRefreshPosts } from "./hooks.ts";
import { ErrorText } from "./shared.tsx";

type Action = { label: string; run: () => void; destructive?: boolean } | "separator";

type Trash = { id: string; title: string };
const DeletedContext = createContext<(post: Trash) => void>(() => {});

/** Keeps the Undo bar on screen after the deleted post has left the list. */
export function UndoDelete({ children }: { children: ReactNode }) {
  const [last, setLast] = useState<Trash>();
  const refresh = useRefreshPosts();
  const restore = useMutation({
    mutationFn: () => api(`/api/drafts/${last!.id}/restore`, { method: "POST" }),
    onSuccess: async () => {
      setLast(undefined);
      await refresh();
    },
  });
  return (
    <DeletedContext value={setLast}>
      {children}
      {last && (
        <div role="status" className="fixed inset-x-0 bottom-4 z-50 mx-auto flex w-fit items-center gap-3 rounded-lg border bg-popover px-4 py-2 shadow-lg">
          <span className="text-sm">Deleted “{last.title}”.</span>
          <Button size="sm" onClick={() => restore.mutate()}>
            Undo
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setLast(undefined)}>
            Dismiss
          </Button>
          <ErrorText error={restore.error} />
        </div>
      )}
    </DeletedContext>
  );
}

function usePostActions(post: Post, onDeleted?: () => void) {
  const { company = "" } = useParams();
  const navigate = useNavigate();
  const refresh = useRefreshPosts();
  const deleted = useContext(DeletedContext);
  const open = (id: string) => navigate(`/c/${company}/drafts/${id}`);

  const run = useMutation({
    mutationFn: (task: () => Promise<unknown>) => task(),
    onSuccess: () => refresh(),
    onError: (error) => alert(error.message),
  });
  const actions: Action[] = [
    { label: "Open", run: () => open(post.id) },
    {
      label: "Duplicate",
      run: () => run.mutate(() => api<Draft>(`/api/drafts/${post.id}/duplicate`, { method: "POST" })),
    },
    ...PLATFORMS.filter((p) => p !== post.platform).map((platform: Platform) => ({
      label: `Repurpose for ${PLATFORM_LABELS[platform]}`,
      run: () =>
        run.mutate(async () => open((await send<Draft>("POST", `/api/drafts/${post.id}/repurpose`, { platform })).id)),
    })),
    "separator",
    post.status === "done"
      ? { label: "Back to draft", run: () => run.mutate(() => send("PUT", `/api/drafts/${post.id}/status`, { status: "draft" })) }
      : { label: "Mark done", run: () => run.mutate(() => send("PUT", `/api/drafts/${post.id}/status`, { status: "done" })) },
    {
      label: "Delete",
      destructive: true,
      run: () => {
        if (!confirm(`Delete “${post.title}”? It moves to the trash folder, and you can undo.`)) return;
        run.mutate(async () => {
          await api(`/api/drafts/${post.id}`, { method: "DELETE" });
          deleted({ id: post.id, title: post.title });
          onDeleted?.();
        });
      },
    },
  ];
  return actions;
}

/** The three dots. */
export function PostDots({ post, onDeleted }: { post: Post; onDeleted?: () => void }) {
  const actions = usePostActions(post, onDeleted);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" aria-label={`Actions for ${post.title}`} />}>
        <MoreVerticalIcon />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        {actions.map((a, i) =>
          a === "separator" ? (
            <DropdownMenuSeparator key={i} />
          ) : (
            <DropdownMenuItem key={a.label} variant={a.destructive ? "destructive" : "default"} onClick={a.run}>
              {a.label}
            </DropdownMenuItem>
          ),
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Right-click (or long press) anywhere on a post for the same actions. */
export function PostContext({ post, children, className }: { post: Post; children: ReactNode; className?: string }) {
  const actions = usePostActions(post);
  return (
    <ContextMenu>
      <ContextMenuTrigger className={className}>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-52">
        {actions.map((a, i) =>
          a === "separator" ? (
            <ContextMenuSeparator key={i} />
          ) : (
            <ContextMenuItem key={a.label} variant={a.destructive ? "destructive" : "default"} onClick={a.run}>
              {a.label}
            </ContextMenuItem>
          ),
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}
