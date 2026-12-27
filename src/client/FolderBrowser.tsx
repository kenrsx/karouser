import { useQuery } from "@tanstack/react-query";
import { FolderIcon, FolderUpIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { root } from "./api.ts";
import { ErrorText } from "./shared.tsx";

type Folders = { path: string; parent: string | null; folders: { name: string; path: string }[] };

/** A browser cannot hand over a folder's path, so the app lists folders itself. */
export function FolderBrowser(props: { start: string; action: string; busy: boolean; onChoose: (path: string) => void }) {
  const [at, setAt] = useState(props.start);
  const [typed, setTyped] = useState(props.start);
  const list = useQuery({ queryKey: ["folders", at], queryFn: () => root<Folders>(`/api/folders?path=${encodeURIComponent(at)}`), retry: false });
  const open = (path: string) => {
    setAt(path);
    setTyped(path);
  };
  return (
    <div className="flex flex-col gap-2">
      <Field>
        <FieldLabel htmlFor={`folder-${props.action}`}>Folder</FieldLabel>
        <div className="flex gap-2">
          <Input id={`folder-${props.action}`} value={typed} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === "Enter" && setAt(typed)} />
          <Button variant="outline" onClick={() => setAt(typed)}>
            Open
          </Button>
        </div>
      </Field>
      {/* A folder that does not exist yet can still be chosen, and is made. */}
      <ErrorText error={list.error} />
      {list.data && (
        <div className="flex max-h-64 flex-col items-start overflow-y-auto rounded-md border p-1">
          {list.data.parent && (
            <Button variant="ghost" size="sm" onClick={() => open(list.data.parent!)}>
              <FolderUpIcon data-icon="inline-start" />
              Up one folder
            </Button>
          )}
          {list.data.folders.map((folder) => (
            <Button key={folder.path} variant="ghost" size="sm" onClick={() => open(folder.path)}>
              <FolderIcon data-icon="inline-start" />
              {folder.name}
            </Button>
          ))}
        </div>
      )}
      <p className="text-sm text-muted-foreground">For a new folder, type its full path above.</p>
      <Button className="self-start" disabled={!typed.trim() || props.busy} onClick={() => props.onChoose(typed)}>
        {props.busy && <Spinner data-icon="inline-start" />}
        {props.action}
      </Button>
    </div>
  );
}
