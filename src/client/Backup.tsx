import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { DownloadIcon } from "lucide-react";
import { useState } from "react";
import { useParams } from "react-router";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import type { Company } from "../shared/schemas.ts";
import type { BackupFile, BackupSummary, ImportMode } from "../server/backup.ts";
import { root, sendBackup } from "./api.ts";
import { FolderBrowser } from "./FolderBrowser.tsx";
import { ErrorText, Notice } from "./shared.tsx";

/** Shows what a backup holds, then restores it. `url` is a saved backup, or the upload address with its `file`. */
function Restore({ url, file }: { url: string; file?: File }) {
  const found = useQuery({
    queryKey: ["backup", url, file?.name, file?.lastModified],
    queryFn: () => sendBackup<BackupSummary>(`${url}/inspect`, file),
    gcTime: 0,
    retry: false,
  });
  const restore = useMutation({
    mutationFn: (mode: ImportMode) => sendBackup<{ company: Company; replaced?: string }>(`${url}/import?mode=${mode}`, file),
  });
  if (found.error) return <ErrorText error={found.error} />;
  if (!found.data) return <Spinner />;
  const { company, posts, files, exportedAt, exists } = found.data;
  const done = restore.data;
  if (done) {
    return (
      <>
        <Notice>
          {done.company.name} is restored.
          {done.replaced && `\nThe previous one is in ${done.replaced}`}
        </Notice>
        {/* A full page load, so nothing cached from before the import is shown. */}
        <Button className="self-start" onClick={() => window.location.assign(`/c/${done.company.id}`)}>
          Open {done.company.name}
        </Button>
      </>
    );
  }
  const busy = restore.isPending;
  return (
    <>
      <Notice title={company.name}>
        {posts} {posts === 1 ? "post" : "posts"}, {files} files, exported {new Date(exportedAt).toLocaleString()}
        {exists && "\nThis company is already here."}
      </Notice>
      <div className="flex flex-wrap items-center gap-2">
        {exists ? (
          <>
            <Button disabled={busy} onClick={() => restore.mutate("copy")}>
              Add as a copy
            </Button>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => {
                if (window.confirm(`Replace ${company.name} with this backup? The current one is moved to the workspace's replaced folder.`)) restore.mutate("replace");
              }}
            >
              Replace the current one
            </Button>
          </>
        ) : (
          <Button disabled={busy} onClick={() => restore.mutate("new")}>
            Import
          </Button>
        )}
        {busy && <Spinner />}
      </div>
      <ErrorText error={restore.error} />
    </>
  );
}

type ExportFolder = { path: string; custom: boolean };

function ExportFolderChoice() {
  const queryClient = useQueryClient();
  const [choosing, setChoosing] = useState(false);
  const folder = useQuery({ queryKey: ["export-folder"], queryFn: () => root<ExportFolder>("/api/export-folder") });
  const set = useMutation({
    mutationFn: (path: string | null) => root<ExportFolder>("/api/export-folder", "PUT", { path }),
    onSuccess: async (next) => {
      queryClient.setQueryData(["export-folder"], next);
      setChoosing(false);
      await queryClient.invalidateQueries({ queryKey: ["backups"] });
    },
  });
  if (!folder.data) return <ErrorText error={folder.error} />;
  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm">
        Export folder: <span className="font-mono break-all">{folder.data.path}</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setChoosing(!choosing)}>
          {choosing ? "Cancel" : "Change export folder"}
        </Button>
        {folder.data.custom && (
          <Button size="sm" variant="ghost" onClick={() => set.mutate(null)}>
            Use the workspace's backups folder
          </Button>
        )}
      </div>
      {choosing && <FolderBrowser start={folder.data.path} action="Export here" busy={set.isPending} onChoose={(path) => set.mutate(path)} />}
      <ErrorText error={set.error} />
    </div>
  );
}

export function ExportBackup() {
  // The settings page is always inside a company, so its address names it.
  const { company: id = "" } = useParams();
  const queryClient = useQueryClient();
  const [chosen, setChosen] = useState("");
  const list = useQuery({ queryKey: ["backups"], queryFn: () => root<BackupFile[]>("/api/backups") });
  const make = useMutation({
    mutationFn: () => root<BackupFile>(`/api/companies/${id}/backups`, "POST", {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["backups"] }),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Back up</CardTitle>
        <CardDescription>
          Saves this company as one SQLite file in your export folder. API keys are not in it. A copy on another disk keeps it
          safe if this one fails.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <ExportFolderChoice />
          <Button className="self-start" disabled={make.isPending} onClick={() => make.mutate()}>
            {make.isPending && <Spinner data-icon="inline-start" />}
            Back up now
          </Button>
          {make.data && <Notice>Saved {make.data.name} in the export folder</Notice>}
          <ErrorText error={make.error ?? list.error} />
          <ul className="flex flex-col gap-3">
            {list.data?.map((backup) => (
              <li key={backup.name} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="min-w-0 flex-1 break-all">
                    {backup.name}
                    <span className="block text-muted-foreground">
                      {new Date(backup.madeAt).toLocaleString()}, {Math.max(0.1, backup.size / 1024 ** 2).toFixed(1)} MB
                    </span>
                  </span>
                  <Button size="sm" variant="outline" onClick={() => setChosen(chosen === backup.name ? "" : backup.name)}>
                    Restore
                  </Button>
                  <a className={buttonVariants({ size: "sm", variant: "ghost" })} href={`/api/backups/${encodeURIComponent(backup.name)}`} download>
                    <DownloadIcon data-icon="inline-start" />
                    Download
                  </a>
                </div>
                {chosen === backup.name && <Restore url={`/api/backups/${encodeURIComponent(backup.name)}`} />}
              </li>
            ))}
          </ul>
        </FieldGroup>
      </CardContent>
    </Card>
  );
}

export function ImportBackup() {
  const [file, setFile] = useState<File>();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Import a file</CardTitle>
        <CardDescription>Restores a company from a backup kept elsewhere. Only import files you trust.</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          <Field>
            <FieldLabel htmlFor="backup-file">Backup file</FieldLabel>
            <Input id="backup-file" type="file" accept=".sqlite" onChange={(e) => setFile(e.target.files?.[0])} />
          </Field>
          {file && <Restore key={`${file.name}-${file.lastModified}`} url="/api/backup" file={file} />}
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
