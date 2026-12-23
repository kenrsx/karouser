import { daysBetween, localDay } from "./dates.ts";
import type { CardGroup, Channel, Config, Platform, Publication } from "./schemas.ts";
import type { Post } from "./posts.ts";

type Metric = Config["insights"]["metric"];

const RATES: Record<Platform, { base: string; "saves-shares": string[]; engagement: string[]; follows: string[] }> = {
  instagram: {
    base: "reach",
    "saves-shares": ["saves", "shares"],
    engagement: ["likes", "comments", "saves", "shares"],
    follows: ["follows"],
  },
  x: {
    base: "impressions",
    "saves-shares": ["bookmarks", "reposts"],
    engagement: ["likes", "replies", "reposts", "quotes", "bookmarks"],
    follows: ["follows"],
  },
  threads: {
    base: "views",
    "saves-shares": ["reposts", "shares"],
    engagement: ["likes", "replies", "reposts", "quotes", "shares"],
    follows: ["follows"],
  },
};

export function metricLabel(platform: Platform, metric: Metric): string {
  const rate = RATES[platform];
  return metric === "reach" ? rate.base : `(${rate[metric].join(" + ")}) / ${rate.base}`;
}

/** Undefined when a number was not recorded: that is not the same as zero. */
export function rateOf(platform: Platform, metric: Metric, values: Record<string, number>): number | undefined {
  const rate = RATES[platform];
  const base = values[rate.base];
  if (!base) return undefined;
  if (metric === "reach") return base;
  let sum = 0;
  for (const key of rate[metric]) {
    const value = values[key];
    if (value === undefined) return undefined;
    sum += value;
  }
  return sum / base;
}

export const formatRate = (metric: Metric, value: number) =>
  metric === "reach" ? Math.round(value).toLocaleString("en") : `${(value * 100).toFixed(2)}%`;

export type Measurement = {
  post: Post;
  publication: Publication;
  value: number;
  values: Record<string, number>;
  asOf: string;
  age: number;
  flag?: "early" | "late";
};

/** The latest snapshot on or before a day; no estimating between snapshots. */
export function snapshotAsOf(publication: Publication, day: string) {
  return publication.snapshots.filter((s) => s.asOf <= day).sort((a, b) => a.asOf.localeCompare(b.asOf)).at(-1);
}

/** One measurement per publication on the channel, taken as close to the compare day as possible. */
export function measurements(posts: Post[], channel: Channel, config: Config["insights"], asOf = "9999-99-99"): Measurement[] {
  return posts.flatMap((post) =>
    post.publications.flatMap((publication) => {
      if (publication.channelId !== channel.id || !publication.postedAt) return [];
      const posted = localDay(publication.postedAt);
      const candidates = publication.snapshots
        .filter((s) => s.asOf <= asOf)
        .map((s) => ({ ...s, age: daysBetween(posted, s.asOf) }))
        .sort((a, b) => Math.abs(a.age - config.compareDay) - Math.abs(b.age - config.compareDay));
      const best = candidates[0];
      if (!best) return [];
      const value = rateOf(channel.platform, config.metric, best.values);
      if (value === undefined) return [];
      const flag = best.age < config.earliestDay ? "early" : best.age > config.latestDay ? "late" : undefined;
      return [{ post, publication, value, values: best.values, asOf: best.asOf, age: best.age, flag } as Measurement];
    }),
  );
}

export function median(numbers: number[]): number {
  const sorted = [...numbers].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

export type OptionResult = {
  groupId: string;
  optionId: string;
  name: string;
  n: number;
  median: number;
  min: number;
  max: number;
  rank: "not-enough" | "leading" | "winner" | "ranked";
  measurements: Measurement[];
  /** Other cards that usually came with this one. */
  usuallyWith: string[];
};

export function cardResults(cards: CardGroup[], data: Measurement[]): { group: CardGroup; options: OptionResult[] }[] {
  return cards.flatMap((group) => {
    const options = group.options.flatMap((option): OptionResult[] => {
      const used = data.filter((m) => m.post.decisions[group.id] === option.id);
      if (!used.length) return [];
      const rates = used.map((m) => m.value);
      const companions = new Map<string, number>();
      for (const m of used) {
        for (const [g, o] of Object.entries(m.post.decisions)) {
          if (g !== group.id) companions.set(`${g}/${o}`, (companions.get(`${g}/${o}`) ?? 0) + 1);
        }
      }
      return [{
        groupId: group.id,
        optionId: option.id,
        name: option.name,
        n: used.length,
        median: median(rates),
        min: Math.min(...rates),
        max: Math.max(...rates),
        rank: used.length < 3 ? "not-enough" : "ranked",
        measurements: used,
        usuallyWith: [...companions].filter(([, n]) => n > used.length / 2).map(([key]) => key),
      }];
    });
    if (!options.length) return [];
    options.sort((a, b) => Number(a.rank === "not-enough") - Number(b.rank === "not-enough") || b.median - a.median);
    const [first, second] = options.filter((o) => o.rank !== "not-enough");
    if (first) {
      first.rank = second && first.n >= 5 && second.n >= 5 && first.median >= second.median * 1.2 ? "winner" : "leading";
    }
    return [{ group, options }];
  });
}
