import type { CardGroup } from "./schemas.ts";

const group = (id: string, name: string, description: string, options: string[]): CardGroup => ({
  id,
  name,
  description,
  options: options.map((label) => ({
    id: label.toLowerCase().replace(/[^a-z0-9]+/g, "-"),
    name: label,
    description: "",
  })),
});

export const STARTER_CARDS: CardGroup[] = [
  group("hook", "Hook", "How the first slide earns a swipe", ["Question", "Bold claim", "Number", "Mistake", "Story"]),
  group("pillar", "Content pillar", "Your recurring themes. Add your own.", []),
  group("funnel", "Funnel layer", "Where the reader is", ["Awareness", "Consideration", "Conversion"]),
  group("format", "Format", "Shape of the content", ["List", "How-to", "Myth vs fact", "Case study"]),
  group("cta", "Call to action", "What you ask the reader to do", ["Save", "Share", "Comment", "Follow", "Link"]),
];
