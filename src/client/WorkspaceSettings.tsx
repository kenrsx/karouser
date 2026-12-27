import { AlertDialog } from "@base-ui/react/alert-dialog";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import type { FolderAction, FolderCheck } from "../server/location.ts";
import { root } from "./api.ts";
import { FolderBrowser } from "./FolderBrowser.tsx";
import { ErrorText, Notice } from "./shared.tsx";

type Workspace = { path: string; default: string; locked: boolean; missing?: string };

const SHOWN = 12;

/** Asks before a folder's contents are deleted. */
function Confirm(props: { check: FolderCheck; busy: boolean; onCancel: () => void; onChoose: (action: FolderAction) => void }) {
  const { path, kind, entries } = props.check;
  return (
    <AlertDialog.Root open onOpenChange={(open) => !open && props.onCancel()}>
      <AlertDialog.Portal>
        <AlertDialog.Backdrop className="fixed inset-0 z-50 bg-black/50" />
        <AlertDialog.Popup className="fixed top-1/2 left-1/2 z-50 flex max-h-[90vh] w-[min(32rem,calc(100vw-2rem))] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 overflow-y-auto rounded-xl border bg-background p-5 shadow-lg">
          <AlertDialog.Title className="text-lg font-semibold">
            {kind === "workspace" ? "This folder already has Karouser data" : "Delete everything in this folder?"}
          </AlertDialog.Title>
          <AlertDialog.Description className="text-sm">
            Replacing <b className="break-all">permanently deletes</b> everything in <span className="font-mono break-all">{path}</span>, then
            puts your current workspace there. It cannot be undone.
          </AlertDialog.Description>
          <ul className="rounded-md border p-2 font-mono text-sm break-all">
            {entries.slice(0, SHOWN).map((name) => (
              <li key={name}>{name}</li>
            ))}
            {entries.length > SHOWN && <li>and {entries.length - SHOWN} more</li>}
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            <AlertDialog.Close render={<Button variant="outline" />}>Cancel</AlertDialog.Close>
            {kind === "workspace" && (
              <Button disabled={props.busy} onClick={() => props.onChoose("open")}>
                Open what is there
              </Button>
            )}
            <Button variant="destructive" disabled={props.busy} onClick={() => props.onChoose("replace")}>
              {props.busy && <Spinner data-icon="inline-start" />}
              Delete and replace
            </Button>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

function Chooser({ current, fallback }: { current: string; fallback: string }) {
  const [choosing, setChoosing] = useState(false);
  const [check, setCheck] = useState<FolderCheck>();
  const use = useMutation({
    mutationFn: (choice: { path: string; action: FolderAction }) => root("/api/workspace", "PUT", choice),
    // Everything on screen belongs to the old folder.
    onSuccess: () => window.location.assign("/"),
  });
  const inspect = useMutation({
    mutationFn: (path: string) => root<FolderCheck>("/api/workspace/inspect", "POST", { path }),
    onSuccess: (found) => {
      if (found.kind === "empty") use.mutate({ path: found.path, action: "copy" });
      else if (found.kind !== "same") setCheck(found);
    },
  });
  const choose = (path: string) => {
    use.reset();
    inspect.mutate(path);
  };
  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setChoosing(!choosing)}>
          {choosing ? "Cancel" : "Change folder"}
        </Button>
        {current !== fallback && (
          <Button variant="ghost" disabled={inspect.isPending || use.isPending} onClick={() => choose(fallback)}>
            Use the default folder
          </Button>
        )}
      </div>
      {choosing && <FolderBrowser start={current} action="Use this folder" busy={inspect.isPending || use.isPending} onChoose={choose} />}
      {inspect.data?.kind === "same" && <Notice>This is already your workspace.</Notice>}
      <ErrorText error={inspect.error ?? use.error} />
      {check && <Confirm check={check} busy={use.isPending} onCancel={() => setCheck(undefined)} onChoose={(action) => use.mutate({ path: check.path, action })} />}
    </>
  );
}

export function WorkspaceSettings() {
  const workspace = useQuery({ queryKey: ["workspace"], queryFn: () => root<Workspace>("/api/workspace"), retry: false });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Workspace folder</CardTitle>
        <CardDescription>
          Your companies and posts are kept here. A folder you choose that has files in it is emptied first, after you confirm.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <ErrorText error={workspace.error} />
          {!workspace.data && !workspace.error && <Spinner />}
          {workspace.data && (
            <>
              <p className="font-mono text-sm break-all">{workspace.data.path}</p>
              {workspace.data.locked ? (
                <Notice>KAROUSER_WORKSPACE sets this folder. Start Karouser without it to choose one here.</Notice>
              ) : (
                <Chooser current={workspace.data.path} fallback={workspace.data.default} />
              )}
            </>
          )}
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
