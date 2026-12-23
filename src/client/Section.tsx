import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { send } from "./api.ts";
import type { Settings } from "./hooks.ts";
import { ErrorText } from "./shared.tsx";

type Patch = Record<string, unknown>;

/** One saveable block. `edit` is null until something changes. */
export function Section<T>(props: {
  title: string;
  description: string;
  saved: T;
  patch: (value: T) => Patch;
  children: (value: T, set: (value: T) => void) => ReactNode;
}) {
  const { title, description, saved, patch, children } = props;
  const queryClient = useQueryClient();
  const [edit, setEdit] = useState<{ value: T } | null>(null);
  const value = edit ? edit.value : saved;
  const save = useMutation({
    mutationFn: () => send<Settings>("PUT", "/api/settings", patch(value)),
    onSuccess: (settings) => {
      queryClient.setQueryData(["settings"], settings);
      setEdit(null);
    },
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          {children(value, (next) => {
            save.reset();
            setEdit({ value: next });
          })}
          <div className="flex items-center gap-3">
            <Button disabled={!edit || save.isPending} onClick={() => save.mutate()}>
              Save
            </Button>
            {edit && <span className="text-sm text-muted-foreground">Unsaved changes</span>}
            {save.isSuccess && !edit && <span className="text-sm text-muted-foreground">Saved</span>}
          </div>
          <ErrorText error={save.error} />
        </FieldGroup>
      </CardContent>
    </Card>
  );
}
