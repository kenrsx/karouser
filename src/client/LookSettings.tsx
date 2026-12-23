import { useMutation, useQueryClient } from "@tanstack/react-query";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { type Brand, BUNDLED_FONTS, COLOR_ROLES } from "../shared/schemas.ts";
import { api, companyUrl, send, upload } from "./api.ts";
import { Section } from "./Section.tsx";
import { ErrorText, Pick, TextField } from "./shared.tsx";

const ROLE_LABELS = { background: "Background", text: "Text", accent: "Accent", accentText: "Text on accent" };
// The color picker only understands #rrggbb.
const longHex = (hex: string) =>
  /^#[0-9a-f]{6}$/i.test(hex) ? hex : /^#[0-9a-f]{3}$/i.test(hex) ? `#${[...hex.slice(1)].map((c) => c + c).join("")}` : "#000000";

function Colors({ brand }: { brand: Brand }) {
  return (
    <Section
      title="Colors"
      description="Add as many as your brand has. Four of them are used by default on slides; the rest can be picked per slide or element."
      saved={{ palette: brand.palette, roles: brand.roles }}
      patch={(value) => ({ brand: value })}
    >
      {(value, set) => (
        <>
          {value.palette.map((color, i) => {
            const change = (patch: Partial<typeof color>) => {
              const palette = value.palette.map((c, j) => (j === i ? { ...c, ...patch } : c));
              // Renaming a color keeps the roles that pointed at it.
              const roles = { ...value.roles };
              if (patch.name !== undefined) for (const r of COLOR_ROLES) if (roles[r] === color.name) roles[r] = patch.name;
              set({ palette, roles });
            };
            return (
              <div key={i} className="flex items-center gap-2">
                <Input type="color" aria-label={`Pick ${color.name}`} className="w-14 shrink-0" value={longHex(color.hex)} onChange={(e) => change({ hex: e.target.value })} />
                <Input aria-label={`Name of color ${i + 1}`} value={color.name} onChange={(e) => change({ name: e.target.value })} />
                <Input aria-label={`Hex of color ${i + 1}`} className="w-28" value={color.hex} onChange={(e) => change({ hex: e.target.value })} />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${color.name}`}
                  disabled={Object.values(value.roles).includes(color.name)}
                  onClick={() => set({ ...value, palette: value.palette.filter((_, j) => j !== i) })}
                >
                  <Trash2Icon />
                </Button>
              </div>
            );
          })}
          <Button variant="outline" className="self-start" onClick={() => set({ ...value, palette: [...value.palette, { name: `Color ${value.palette.length + 1}`, hex: "#888888" }] })}>
            <PlusIcon data-icon="inline-start" />
            Add color
          </Button>
          <div className="flex flex-wrap gap-3">
            {COLOR_ROLES.map((role) => (
              <Pick
                key={role}
                label={ROLE_LABELS[role]}
                value={value.roles[role]}
                options={value.palette.map((c): [string, string] => [c.name, c.name])}
                onChange={(name) => set({ ...value, roles: { ...value.roles, [role]: name } })}
              />
            ))}
          </div>
        </>
      )}
    </Section>
  );
}

function Fonts({ brand }: { brand: Brand }) {
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["settings"] });
  const [family, setFamily] = useState("");
  const [file, setFile] = useState<File>();
  const [fileFamily, setFileFamily] = useState("");
  const google = useMutation({
    mutationFn: () => send("POST", "/api/fonts/google", { family: family.trim() }),
    onSuccess: async () => (setFamily(""), await refresh()),
  });
  const own = useMutation({
    mutationFn: () => upload("/api/fonts/upload", { family: fileFamily.trim(), file: file! }),
    onSuccess: async () => (setFile(undefined), setFileFamily(""), await refresh()),
  });
  const families = [...BUNDLED_FONTS, ...brand.fontLibrary.map((f) => f.family)];
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Add a font</CardTitle>
          <CardDescription>
            Find a font on{" "}
            <a href="https://fonts.google.com" target="_blank" rel="noreferrer noopener">
              fonts.google.com
            </a>
            , then type its name here. It is downloaded once and kept on this computer. Only the font name is sent to Google.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-end gap-2">
            <TextField label="Google Fonts family name" rows={1} value={family} onChange={setFamily} placeholder="For example: Poppins" />
            <Button disabled={!family.trim() || google.isPending} onClick={() => google.mutate()}>
              Add font
            </Button>
          </div>
          <details>
            <summary className="cursor-pointer text-sm">Upload your own font file</summary>
            <div className="flex flex-col gap-2 pt-2">
              <TextField label="Font name" rows={1} value={fileFamily} onChange={setFileFamily} />
              <Input type="file" aria-label="Font file" accept=".woff2,.woff,.ttf,.otf" onChange={(e) => setFile(e.target.files?.[0])} />
              <Button className="self-start" variant="outline" disabled={!file || !fileFamily.trim() || own.isPending} onClick={() => own.mutate()}>
                Upload font
              </Button>
            </div>
          </details>
          <ErrorText error={google.error ?? own.error} />
        </CardContent>
      </Card>
      <Section title="Fonts and handle" description="Used on every slide." saved={{ fonts: brand.fonts, handle: brand.handle }} patch={(value) => ({ brand: value })}>
        {(value, set) => (
          <>
            <div className="flex flex-wrap gap-3">
              {(["heading", "body"] as const).map((key) => (
                <label key={key} className="flex flex-col gap-1 text-sm">
                  {key === "heading" ? "Heading font" : "Body font"}
                  <NativeSelect value={value.fonts[key]} onChange={(e) => set({ ...value, fonts: { ...value.fonts, [key]: e.target.value } })}>
                    {families.map((f) => (
                      <NativeSelectOption key={f}>{f}</NativeSelectOption>
                    ))}
                  </NativeSelect>
                </label>
              ))}
            </div>
            <TextField label="Handle shown on slides" rows={1} max={60} value={value.handle} onChange={(handle) => set({ ...value, handle })} placeholder="@yourbrand" />
          </>
        )}
      </Section>
    </>
  );
}

function Logo({ brand }: { brand: Brand }) {
  const queryClient = useQueryClient();
  const change = useMutation({
    mutationFn: (file: File | null) => (file ? upload("/api/logo", { file }) : api("/api/logo", { method: "DELETE" })),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["settings"] }),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle>Logo</CardTitle>
        <CardDescription>Shown at the foot of every slide. PNG, JPEG, WebP or SVG.</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {brand.logo && <img src={companyUrl(`/brand-files/${brand.logo}`)} alt="Logo" className="h-20 self-start rounded-md bg-muted p-2" />}
        <Input type="file" aria-label="Logo file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={(e) => e.target.files?.[0] && change.mutate(e.target.files[0])} />
        {brand.logo && (
          <Button variant="ghost" className="self-start" onClick={() => change.mutate(null)}>
            Remove logo
          </Button>
        )}
        <ErrorText error={change.error} />
      </CardContent>
    </Card>
  );
}

export function LookSettings({ brand }: { brand: Brand }) {
  return (
    <>
      <Colors brand={brand} />
      <Fonts brand={brand} />
      <Logo brand={brand} />
    </>
  );
}
