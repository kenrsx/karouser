import { addDays, daysBetween, weekday } from "./dates.ts";

export type PlanSetup = {
  start: string;
  end: string;
  /** 0 is Monday. */
  weekdays: number[];
  /** Pillar id to share, e.g. {tips: 50, cases: 30}. */
  mix: Record<string, number>;
};

export function planDates({ start, end, weekdays }: PlanSetup): string[] {
  const days = Math.min(daysBetween(start, end), 370);
  return Array.from({ length: Math.max(0, days + 1) }, (_, i) => addDays(start, i)).filter((d) => weekdays.includes(weekday(d)));
}

/** Spreads n posts a week evenly over the weekdays. */
export function weekdaysFor(perWeek: number): number[] {
  const n = Math.max(1, Math.min(7, Math.round(perWeek)));
  return Array.from({ length: n }, (_, i) => Math.floor((i * 7) / n));
}

/** Largest remainder for the counts, then interleaved so one pillar does not bunch up. */
export function spreadPillars(total: number, mix: Record<string, number>): (string | undefined)[] {
  const entries = Object.entries(mix).filter(([, share]) => share > 0);
  const sum = entries.reduce((a, [, share]) => a + share, 0);
  if (!sum) return Array(total).fill(undefined);
  const counts = entries.map(([id, share]) => ({ id, exact: (share / sum) * total, n: Math.floor((share / sum) * total) }));
  let left = total - counts.reduce((a, c) => a + c.n, 0);
  for (const c of [...counts].sort((a, b) => b.exact - b.n - (a.exact - a.n))) if (left-- > 0) c.n++;
  return counts
    .flatMap((c) => Array.from({ length: c.n }, (_, i) => ({ id: c.id, at: (i + 0.5) / c.n })))
    .sort((a, b) => a.at - b.at)
    .map((c) => c.id);
}

export function makeSlots(setup: PlanSetup, taken: string[] = []) {
  const dates = planDates(setup).filter((d) => !taken.includes(d));
  const pillars = spreadPillars(dates.length, setup.mix);
  return dates.map((date, i) => ({ id: `slot-${i + 1}`, date, pillar: pillars[i] }));
}

