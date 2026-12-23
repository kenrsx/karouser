/** Calendar days as YYYY-MM-DD, computed in UTC so daylight saving cannot shift them. */
const toUtc = (day: string) => Date.parse(`${day}T00:00:00Z`);
const fromUtc = (time: number) => new Date(time).toISOString().slice(0, 10);

export const addDays = (day: string, n: number) => fromUtc(toUtc(day) + n * 86_400_000);
export const daysBetween = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / 86_400_000);
/** 0 is Monday. */
export const weekday = (day: string) => (new Date(toUtc(day)).getUTCDay() + 6) % 7;
export const startOfWeek = (day: string) => addDays(day, -weekday(day));
export const monthRange = (day: string): [string, string] => {
  const [year, month] = day.split("-").map(Number) as [number, number];
  return [`${day.slice(0, 7)}-01`, fromUtc(Date.UTC(year, month, 0))];
};

export function localDay(moment: Date | string = new Date()): string {
  const d = new Date(moment);
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-");
}
