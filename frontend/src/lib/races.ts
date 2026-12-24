import type { RaceGoal, RaceLabel } from "../api/types";

/** Official distances: a recorded race is rarely exactly this long. */
export const RACES: Array<{ label: RaceLabel; name: string; short: string; metres: number; range: [number, number] }> = [
  { label: "5K", name: "5K", short: "5K", metres: 5000, range: [14 * 60, 35 * 60] },
  { label: "10K", name: "10K", short: "10K", metres: 10_000, range: [30 * 60, 75 * 60] },
  { label: "Half Marathon", name: "half marathon", short: "Half", metres: 21_097.5, range: [66 * 60, 165 * 60] },
];

export const raceFor = (label: string) => RACES.find((r) => r.label === label);

/** The race a run was about as long as, if any. */
export function raceNear(metres: number | null) {
  if (metres == null) return undefined;
  return RACES.find((r) => Math.abs(metres - r.metres) <= Math.max(250, r.metres * 0.05));
}

/** Reads "19:00", "1:30:00" or "1:30:00.0" as seconds. Null when it is not a time. */
export function parseTime(text: string): number | null {
  const parts = text.trim().split(/[:.]/);
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !/^\d{1,3}$/.test(p))) return null;
  const [a = 0, b = 0, c = 0] = parts.map(Number);
  if (parts.length === 2) return b < 60 ? a * 60 + b : null;
  return b < 60 && c < 60 ? a * 3600 + b * 60 + c : null;
}

/** The years the goals are for: "2027", or "2027 and 2028". Null when no race has a date. */
export function goalYears(goals: Array<Pick<RaceGoal, "race_date">>): string | null {
  const years = [...new Set(goals.flatMap((g) => (g.race_date ? [g.race_date.slice(0, 4)] : [])))].sort();
  if (!years.length) return null;
  return years.length === 1 ? years[0]! : `${years.slice(0, -1).join(", ")} and ${years.at(-1)}`;
}
