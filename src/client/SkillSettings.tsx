import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Spinner } from "@/components/ui/spinner";
import { api, send } from "./api.ts";
import { replace, without } from "./forms.tsx";
import { ErrorText, TextField } from "./shared.tsx";

const STEPS = { expansion: "Expansion", research: "Research", brief: "Brief", carousel: "Carousel build", thread: "Text posts" };
type Step = keyof typeof STEPS;
type Skill = { id: string; name: string; steps: Step[]; enabled: boolean; text: string };

const newSkill = (name: string, text: string): Skill => ({ id: `s-${Math.random().toString(36).slice(2, 8)}`, name, steps: ["carousel"], enabled: true, text });

export function SkillSettings() {
  const queryClient = useQueryClient();
  const saved = useQuery({ queryKey: ["skills"], queryFn: () => api<Skill[]>("/api/skills") });
  const [edit, setEdit] = useState<Skill[]>();
  const skills = edit ?? saved.data;
  const save = useMutation({
    mutationFn: () => send<Skill[]>("PUT", "/api/skills", skills),
    onSuccess: (next) => {
      queryClient.setQueryData(["skills"], next);
      setEdit(undefined);
    },
  });
  if (!skills) return saved.error ? <ErrorText error={saved.error} /> : <Spinner />;
  const change = (next: Skill[]) => {
    setEdit(next);
    save.reset();
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Skills</CardTitle>
        <CardDescription>
          Know-how added to the prompts of the steps you tick, whether you copy them or run them with a key.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <FieldGroup>
          {skills.map((skill, i) => {
            const set = (patch: Partial<Skill>) => change(replace(skills, i, { ...skill, ...patch }));
            return (
              <details key={skill.id} className="rounded-lg border p-3" open={skill.name === "New skill"}>
                <summary className="cursor-pointer font-medium">
                  {skill.name} {!skill.enabled && <span className="text-sm text-muted-foreground">(off)</span>}
                </summary>
                <div className="flex flex-col gap-3 pt-3">
                  <Label>
                    <Checkbox checked={skill.enabled} onCheckedChange={(enabled) => set({ enabled })} />
                    Use this skill
                  </Label>
                  <TextField label="Skill name" rows={1} value={skill.name} onChange={(name) => set({ name })} />
                  <div className="flex flex-wrap gap-3">
                    {(Object.keys(STEPS) as Step[]).map((step) => (
                      <Label key={step}>
                        <Checkbox
                          checked={skill.steps.includes(step)}
                          onCheckedChange={(on) => set({ steps: on ? [...skill.steps, step] : skill.steps.filter((s) => s !== step) })}
                        />
                        {STEPS[step]}
                      </Label>
                    ))}
                  </div>
                  <TextField label="Instructions" rows={8} max={8000} value={skill.text} onChange={(text) => set({ text })} />
                  <Button variant="ghost" size="sm" className="self-start" onClick={() => change(without(skills, i))}>
                    Delete skill
                  </Button>
                </div>
              </details>
            );
          })}
          <Button variant="outline" className="self-start" onClick={() => change([...skills, newSkill("New skill", "")])}>
            Add skill
          </Button>
          <Field>
            <FieldLabel htmlFor="skill-file">Or import a Markdown file</FieldLabel>
            <Input
              id="skill-file"
              type="file"
              accept=".md,.txt"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) change([...skills, newSkill(file.name.replace(/\.(md|txt)$/i, "").slice(0, 80), (await file.text()).slice(0, 8000))]);
                e.target.value = "";
              }}
            />
          </Field>
          <div className="flex items-center gap-3">
            <Button disabled={!edit || save.isPending} onClick={() => save.mutate()}>
              Save skills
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
