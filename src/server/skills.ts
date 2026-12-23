import { z } from "zod";
import { inside, readJson, writeJson } from "./files.ts";

/** Know-how added to prompts, both the copied ones and those sent with a key. */
export const SKILL_STEPS = ["expansion", "research", "brief", "carousel", "thread"] as const;

export const skillsSchema = z
  .array(
    z.object({
      id: z.string().regex(/^[\w-]{1,40}$/),
      name: z.string().trim().min(1, "Every skill needs a name").max(80),
      steps: z.array(z.enum(SKILL_STEPS)),
      enabled: z.boolean(),
      text: z.string().max(8000),
    }),
  )
  .max(30);
export type Skill = z.output<typeof skillsSchema>[number];

export const DEFAULT_SKILLS: Skill[] = [
  {
    id: "carousel-design",
    name: "Carousel design",
    steps: ["carousel"],
    enabled: true,
    text: `- One idea per slide, readable in two seconds on a phone.
- Clear hierarchy: one thing is obviously biggest. Body text no smaller than 32px.
- Keep the same margins, type scale and accent use on every slide, and vary the composition.
- Show comparisons, steps and numbers as diagrams instead of paragraphs.
- Text needs strong contrast. If it sits on a photo, darken only the area behind the text so the photo stays visible.
- The cover must work as a thumbnail: few words, large.`,
  },
  {
    id: "hooks",
    name: "Hooks",
    steps: ["expansion", "brief"],
    enabled: true,
    text: `- Name a concrete situation, number or mistake the reader recognises.
- Promise only what the carousel delivers. No clickbait, no invented figures.
- Under 12 words. Offer hooks that differ in kind: question, claim, contrast, story.`,
  },
  {
    id: "captions",
    name: "Captions and posts",
    steps: ["carousel", "thread"],
    enabled: true,
    text: `- Open with a line that makes sense on its own: it is all that shows before "more".
- Short paragraphs, one thought each.
- Add something the slides do not say, and end with one clear action.`,
  },
];

const file = (root: string) => inside(root, "skills.json");

export async function readSkills(root: string): Promise<Skill[]> {
  return readJson(file(root), skillsSchema).catch((error) => {
    if (error.code === "ENOENT") return DEFAULT_SKILLS;
    throw error;
  });
}

export async function saveSkills(root: string, skills: Skill[]): Promise<Skill[]> {
  await writeJson(file(root), skills);
  return skills;
}

/** Puts the skills for this step just before the output format. */
export function addSkills(prompt: string, skills: Skill[], step: string): string {
  const used = skills.filter((s) => s.enabled && s.text.trim() && (s.steps as string[]).includes(step));
  if (!used.length) return prompt;
  const block = `## Skills to apply\n${used.map((s) => `### ${s.name}\n${s.text.trim()}`).join("\n\n")}\n`;
  const at = prompt.lastIndexOf("\n## Output");
  return at < 0 ? `${prompt}\n\n${block}` : `${prompt.slice(0, at)}\n${block}${prompt.slice(at)}`;
}
