import { PlusIcon } from "lucide-react";
import { useSearchParams } from "react-router";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Spinner } from "@/components/ui/spinner";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { type CardGroup, type Config, METRIC_CHOICES, SIZES, type Size } from "../shared/schemas.ts";
import { AccountSettings } from "./AccountSettings.tsx";
import { AiSettings } from "./AiSettings.tsx";
import { SkillSettings } from "./SkillSettings.tsx";
import { ToolSettings } from "./ToolSettings.tsx";
import { AdvancedSettings } from "./AdvancedSettings.tsx";
import { useSettings } from "./hooks.ts";
import { LookSettings } from "./LookSettings.tsx";
import { Section } from "./Section.tsx";
import { SetupInterview } from "./SetupSettings.tsx";
import { ErrorText, Pick, TextField } from "./shared.tsx";

function TextSection(props: { name: "company" | "guide" | "copywriting"; title: string; description: string; placeholder: string; saved: string }) {
  const { name, title, description, placeholder, saved } = props;
  return (
    <Section title={title} description={description} saved={saved} patch={(value) => ({ [name]: value })}>
      {(value, set) => <TextField label={title} rows={10} value={value} onChange={set} placeholder={placeholder} />}
    </Section>
  );
}

const replace = <T,>(list: T[], index: number, item: T) => list.map((old, i) => (i === index ? item : old));
const emptyOption = { id: "", name: "", description: "" };

function CardsSection({ cards }: { cards: CardGroup[] }) {
  return (
    <Section
      title="Decision cards"
      description="The choices each carousel records, such as its hook. Add your content pillars here. A card a carousel already uses is archived instead of removed."
      saved={cards}
      patch={(value) => ({
        cards: value
          .filter((g) => g.id || g.name.trim())
          .map((g) => ({ ...g, options: g.options.filter((o) => o.id || o.name.trim()) })),
      })}
    >
      {(value, set) => (
        <>
          {value.map((group, g) => {
            const update = (patch: Partial<CardGroup>) => set(replace(value, g, { ...group, ...patch }));
            return (
              <Card key={g} size="sm">
                <CardContent className="flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <Input aria-label="Group name" placeholder="Group name" value={group.name} onChange={(e) => update({ name: e.target.value })} />
                    {group.archived && <Badge variant="secondary">archived</Badge>}
                    <Button variant="ghost" size="sm" onClick={() => (group.archived ? update({ archived: false }) : set(value.filter((_, i) => i !== g)))}>
                      {group.archived ? "Restore" : "Remove group"}
                    </Button>
                  </div>
                  {group.options.map((option, o) => {
                    const change = (patch: Partial<typeof option>) => update({ options: replace(group.options, o, { ...option, ...patch }) });
                    return (
                      <div key={o} className="flex items-center gap-2 pl-4">
                        <Input aria-label={`${group.name} option name`} placeholder="Name" value={option.name} onChange={(e) => change({ name: e.target.value })} />
                        <Input aria-label={`${group.name} option description`} placeholder="When to use it (optional)" value={option.description} onChange={(e) => change({ description: e.target.value })} />
                        {option.archived && <Badge variant="secondary">archived</Badge>}
                        <Button variant="ghost" size="sm" onClick={() => (option.archived ? change({ archived: false }) : update({ options: group.options.filter((_, i) => i !== o) }))}>
                          {option.archived ? "Restore" : "Remove"}
                        </Button>
                      </div>
                    );
                  })}
                  <Button variant="outline" size="sm" className="ml-4 self-start" onClick={() => update({ options: [...group.options, emptyOption] })}>
                    <PlusIcon data-icon="inline-start" />
                    Add option to {group.name || "group"}
                  </Button>
                </CardContent>
              </Card>
            );
          })}
          <Button variant="outline" className="self-start" onClick={() => set([...value, { id: "", name: "", description: "", options: [] }])}>
            <PlusIcon data-icon="inline-start" />
            Add group
          </Button>
        </>
      )}
    </Section>
  );
}

const LIMITS: [keyof Config["limits"], string][] = [
  ["slides", "Slides per carousel"],
  ["captionChars", "Caption characters"],
  ["hashtags", "Hashtags"],
  ["xChars", "X characters"],
  ["threadsChars", "Threads characters"],
  ["threadsLinks", "Threads links per part"],
  ["parts", "Parts per thread"],
];

const METRIC_LABELS = { "saves-shares": "Saves and shares", engagement: "Engagement", follows: "Follows", reach: "Reach" };

function General({ config }: { config: Config }) {
  const { language, defaultSize, limits, insights } = config;
  return (
    <Section title="Defaults and limits" description="Platforms change their limits: edit them here." saved={{ language, defaultSize, limits, insights }} patch={(general) => ({ general })}>
      {(value, set) => (
        <>
          <TextField label="Content language" rows={1} value={value.language} onChange={(language) => set({ ...value, language })} />
          <Field className="w-auto">
            <FieldLabel htmlFor="default-size">Slide size</FieldLabel>
            <NativeSelect id="default-size" value={value.defaultSize} onChange={(e) => set({ ...value, defaultSize: e.target.value as Size })}>
              {SIZES.map((size) => (
                <NativeSelectOption key={size}>{size}</NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            {LIMITS.map(([key, label]) => (
              <label key={key} className="flex flex-col gap-1 text-sm">
                {label}
                <Input type="number" min={1} value={value.limits[key]} onChange={(e) => set({ ...value, limits: { ...value.limits, [key]: Number(e.target.value) } })} />
              </label>
            ))}
          </div>
          <Pick
            label="Main metric for insights"
            value={value.insights.metric}
            options={METRIC_CHOICES.map((m): [string, string] => [m, METRIC_LABELS[m]])}
            onChange={(metric) => set({ ...value, insights: { ...value.insights, metric: metric as Config["insights"]["metric"] } })}
          />
          <label className="flex w-40 flex-col gap-1 text-sm">
            Compare posts at day
            <Input type="number" min={1} value={value.insights.compareDay} onChange={(e) => set({ ...value, insights: { ...value.insights, compareDay: Number(e.target.value) } })} />
          </label>
        </>
      )}
    </Section>
  );
}

const TABS = {
  setup: "Setup",
  company: "Company",
  brand: "Brand",
  copywriting: "Copywriting",
  cards: "Cards",
  accounts: "Accounts",
  general: "General",
  skills: "Skills",
  automation: "Automation (BYOK)",
  advanced: "Advanced",
};

export function SettingsPage() {
  const settings = useSettings();
  const [params, setParams] = useSearchParams();
  if (settings.error) return <ErrorText error={settings.error} />;
  if (!settings.data) return <Spinner />;
  const { company, guide, copywriting, brand, cards, config } = settings.data;
  return (
    <main>
      <Tabs value={params.get("tab") ?? "setup"} onValueChange={(tab) => setParams({ tab: String(tab) })} className="flex flex-col gap-4">
        <TabsList className="flex-wrap">
          {Object.entries(TABS).map(([id, label]) => (
            <TabsTrigger key={id} value={id}>
              {label}
            </TabsTrigger>
          ))}
        </TabsList>
        {/* Kept mounted so switching tabs does not lose unsaved typing. */}
        <TabsContent value="setup" keepMounted>
          <SetupInterview />
        </TabsContent>
        <TabsContent value="company" keepMounted>
          <TextSection name="company" title="About your company" description="Goes into every prompt." saved={company}
            placeholder={"What you do:\nWho your audience is:\nWhat you offer:\nTone of voice:"} />
        </TabsContent>
        <TabsContent value="brand" keepMounted className="flex flex-col gap-4">
          <LookSettings brand={brand} />
          <TextSection name="guide" title="Voice and visual guide" description="Your brand rules in words." saved={guide}
            placeholder={"How we sound:\nWhat our pictures look like:\nThings we never do:"} />
        </TabsContent>
        <TabsContent value="copywriting" keepMounted>
          <TextSection name="copywriting" title="Copywriting rules" description="How slides and captions should be written." saved={copywriting}
            placeholder={"Words we use and avoid:\nHow to address the reader:\nCaption structure:\nHashtags we like:"} />
        </TabsContent>
        <TabsContent value="cards" keepMounted>
          <CardsSection cards={cards} />
        </TabsContent>
        <TabsContent value="accounts" keepMounted className="flex flex-col gap-4">
          <AccountSettings />
        </TabsContent>
        <TabsContent value="general" keepMounted>
          <General config={config} />
        </TabsContent>
        <TabsContent value="automation" keepMounted className="flex flex-col gap-4">
          <AiSettings />
          <ToolSettings />
        </TabsContent>
        <TabsContent value="skills" keepMounted>
          <SkillSettings />
        </TabsContent>
        <TabsContent value="advanced" keepMounted>
          <AdvancedSettings />
        </TabsContent>
      </Tabs>
    </main>
  );
}
