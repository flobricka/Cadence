import type { DaySquare, Heatmap } from "../api/types";
import { currentUnit, heightUnit, toHeight, toUnit } from "./units";

/** What a spike on the track stands for. */
export type Lens = "distance" | "time" | "climb";

export const LENSES: Array<{ value: Lens; label: string }> = [
  { value: "distance", label: "Distance" },
  { value: "time", label: "Time" },
  { value: "climb", label: "Climb" },
];

export function dayValue(day: DaySquare, lens: Lens): number {
  if (lens === "time") return day.duration_s;
  if (lens === "climb") return day.elevation_m ?? 0;
  return day.distance_m;
}

export function yearValue(heatmap: Heatmap, lens: Lens): number {
  return heatmap.days.reduce((sum, d) => sum + dayValue(d, lens), 0);
}

/** A number and its unit, apart, so the unit can be set smaller. */
export function lensParts(value: number, lens: Lens, digits = 0): [string, string] {
  const show = (n: number, d = digits) => n.toLocaleString(undefined, { maximumFractionDigits: d });
  if (lens === "time") {
    return value > 0 && value < 3600 ? [show(value / 60, 0), "min"] : [show(value / 3600, digits), "h"];
  }
  if (lens === "climb") return [show(toHeight(value), 0), heightUnit()];
  return [show(toUnit(value)), currentUnit()];
}

/** Running total for each day: entry i is the sum of the first i + 1 days. */
export function runningTotal(days: DaySquare[], lens: Lens): number[] {
  let sum = 0;
  return days.map((d) => (sum += dayValue(d, lens)));
}

/** The same date a year earlier, in words: "38 km ahead of 2025". */
export function againstLastYear(
  value: number,
  day: string,
  previous: Heatmap | null,
  lens: Lens,
): string | null {
  if (!previous || previous.total_activities === 0) return null;
  const until = day.slice(5);
  const then = previous.days.reduce((s, d) => (d.day.slice(5) <= until ? s + dayValue(d, lens) : s), 0);
  const [gap, unit] = lensParts(Math.abs(value - then), lens);
  if (gap === "0") return `Level with ${previous.year}`;
  return `${gap} ${unit} ${value > then ? "ahead of" : "behind"} ${previous.year}`;
}
