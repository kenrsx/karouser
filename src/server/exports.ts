import type { CardGroup, Draft } from "../shared/schemas.ts";
import { isThread, STAGE_LABELS, stageData, type StageData, type StageId } from "../shared/stages.ts";

export function captionFile(draft: Draft): string {
  const tags = draft.hashtags.map((tag) => `#${tag.replace(/^#/, "")}`).join(" ");
  return `${[draft.caption, tags].filter(Boolean).join("\n\n")}\n`;
}

export function decisionsFile(draft: Draft, cards: CardGroup[]): string {
  const lines = Object.entries(draft.decisions).map(([groupId, optionId]) => {
    const group = cards.find((g) => g.id === groupId);
    const option = group?.options.find((o) => o.id === optionId);
    return `- ${group?.name ?? groupId}: ${option?.name ?? optionId}`;
  });
  return `# Decisions for ${draft.title}\n\n${lines.join("\n") || "No cards chosen."}\n`;
}

export const threadText = (draft: Draft) => `${draft.parts.map((p) => p.text).join("\n\n---\n\n")}\n`;

export function threadMarkdown(draft: Draft): string {
  const parts = draft.parts.map((part, i) => {
    const media = part.media.map((m) => `> Media: ${[m.assetId, m.note].filter(Boolean).join(" ")}`).join("\n");
    return `## ${i + 1}\n\n${part.text}${media ? `\n\n${media}` : ""}`;
  });
  return `# ${draft.title}\n\n${parts.join("\n\n")}\n`;
}

const list = (title: string, items: string[]) => (items.length ? `## ${title}\n\n${items.map((i) => `- ${i}`).join("\n")}` : "");
const section = (title: string, text: string) => (text ? `## ${title}\n\n${text}` : "");

/** "Copy as text": one stage as Markdown. */
export function stageMarkdown(draft: Draft, stage: StageId): string {
  const data = stageData(draft, stage);
  if (!data) return "";
  let blocks: string[];
  if (stage === "expansion") {
    const d = data as StageData["expansion"];
    blocks = [
      section("Angle", d.angle),
      section("Audience", d.audience),
      section("Problem", d.problem),
      section("Promise", d.promise),
      list("Key points", d.keyPoints),
      list("Hooks", d.hooks),
      list("Research questions", d.researchQuestions),
    ];
  } else if (stage === "research") {
    const d = data as StageData["research"];
    blocks = [
      ...d.findings.map((f) =>
        section(
          `${f.id}: ${f.claim}`,
          `${f.detail}\n\nSource: ${f.url ? `[${f.sourceTitle || f.url}](${f.url})` : "none"} (${f.confidence} confidence, ${f.checked ? "checked" : "not checked"})`,
        ),
      ),
      list("Could not confirm", d.gaps),
    ];
  } else if (stage === "brief") {
    const d = data as StageData["brief"];
    blocks = [
      section("Objective", d.objective),
      section("Audience", d.audience),
      section("Key message", d.keyMessage),
      list("Outline", d.outline.map((p) => `${p.slide}. ${p.role}: ${p.point}${p.findingIds.length ? ` (${p.findingIds.join(", ")})` : ""}`)),
      section("Call to action", d.cta),
      section("Visual direction", d.visualDirection),
      section("Caption angle", d.captionAngle),
      list("Asset requests", d.assetRequests.map((a) => `${a.type} for slide ${a.slide}: ${a.what} (otherwise: ${a.fallback})`)),
    ];
  } else if (isThread(draft)) {
    return threadMarkdown(draft);
  } else {
    blocks = [
      ...draft.slides.map((slide, i) =>
        section(
          `Slide ${i + 1}`,
          "template" in slide
            ? Object.entries(slide.fields)
                .map(([name, value]) => `**${name}:** ${Array.isArray(value) ? value.join("; ") : value}`)
                .join("\n\n")
            : slide.html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(),
        ),
      ),
      section("Caption", captionFile(draft).trim()),
    ];
  }
  return `# ${draft.title}: ${STAGE_LABELS[stage]}\n\n${blocks.filter(Boolean).join("\n\n")}\n`;
}
