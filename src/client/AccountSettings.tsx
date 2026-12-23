import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { type Channel, DEFAULT_METRICS, type Platform, PLATFORM_LABELS, PLATFORMS } from "../shared/schemas.ts";
import { api, companyUrl, send, upload } from "./api.ts";
import { useChannels } from "./hooks.ts";
import { ErrorText, Pick, TextField } from "./shared.tsx";

function AccountCard({ channel, onDone }: { channel?: Channel; onDone?: () => void }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({
    platform: channel?.platform ?? ("instagram" as Platform),
    username: channel?.username ?? "",
    name: channel?.name ?? "",
    description: channel?.description ?? "",
    metrics: (channel?.metrics ?? []).join(", "),
  });
  const set = (patch: Partial<typeof form>) => setForm({ ...form, ...patch });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["channels"] });
  const save = useMutation({
    mutationFn: () => {
      const metrics = form.metrics.split(",").map((m) => m.trim()).filter(Boolean);
      return send("POST", "/api/channels", { ...form, id: channel?.id, metrics: metrics.length ? metrics : undefined });
    },
    onSuccess: async () => (await refresh(), onDone?.()),
  });
  const other = useMutation({ mutationFn: (task: () => Promise<unknown>) => task(), onSuccess: refresh });
  return (
    <Card>
      <CardHeader>
        <CardTitle>{channel ? `${PLATFORM_LABELS[channel.platform]} @${channel.username}` : "Add an account"}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {!channel && (
          <Pick label="Platform" value={form.platform} options={PLATFORMS.map((p): [string, string] => [p, PLATFORM_LABELS[p]])} onChange={(v) => set({ platform: v as Platform })} />
        )}
        <TextField label="Username" rows={1} value={form.username} onChange={(username) => set({ username })} />
        <TextField label="Display name" rows={1} value={form.name} onChange={(name) => set({ name })} />
        <TextField label="Profile description" rows={3} value={form.description} onChange={(description) => set({ description })} />
        <TextField
          label="Numbers you track (separated by commas)"
          rows={1}
          value={form.metrics}
          placeholder={DEFAULT_METRICS[form.platform].join(", ")}
          onChange={(metrics) => set({ metrics })}
        />
        {channel && (
          <div className="flex items-center gap-3">
            {channel.avatar && <img src={companyUrl(`/avatars/${channel.id}`)} alt="" className="size-12 rounded-full object-cover" />}
            <Input
              type="file"
              aria-label="Profile picture"
              accept="image/png,image/jpeg,image/webp"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) other.mutate(() => upload(`/api/channels/${channel.id}/avatar`, { file }));
              }}
            />
          </div>
        )}
        <div className="flex gap-2">
          <Button disabled={!form.username.trim() || save.isPending} onClick={() => save.mutate()}>
            {channel ? "Save" : "Add account"}
          </Button>
          {channel && (
            <Button variant="ghost" onClick={() => confirm(`Remove @${channel.username}?`) && other.mutate(() => api(`/api/channels/${channel.id}`, { method: "DELETE" }))}>
              Remove
            </Button>
          )}
        </div>
        <ErrorText error={save.error ?? other.error} />
      </CardContent>
    </Card>
  );
}

export function AccountSettings() {
  const channels = useChannels();
  const [round, setRound] = useState(0);
  return (
    <>
      <ErrorText error={channels.error} />
      {channels.data?.map((channel) => <AccountCard key={channel.id} channel={channel} />)}
      <AccountCard key={`new-${round}`} onDone={() => setRound(round + 1)} />
    </>
  );
}
