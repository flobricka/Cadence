import { formatDuration } from "./format";
import type { RunSample } from "./runStream";

type Mark = Pick<RunSample, "d" | "s">;

function interpolate(marks: Mark[], key: "d" | "s", want: "d" | "s", value: number): number | null {
  const end = marks.at(-1);
  if (!end || value > end[key]) return null;
  let lo = 0;
  let hi = marks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (marks[mid]![key] < value) lo = mid + 1;
    else hi = mid;
  }
  const b = marks[lo]!;
  const a = marks[lo - 1];
  if (!a || b[key] === a[key]) return b[want];
  return a[want] + ((value - a[key]) / (b[key] - a[key])) * (b[want] - a[want]);
}

/** Seconds a runner needed to reach `metres`. Null past the end of their run. */
export const timeAt = (marks: Mark[], metres: number) => interpolate(marks, "d", "s", metres);

/** How far a runner had got after `seconds`; their full distance once finished. */
export const distanceAt = (marks: Mark[], seconds: number) =>
  interpolate(marks, "s", "d", seconds) ?? marks.at(-1)?.d ?? 0;

/** Seconds ahead of the ghost at each of my samples. Negative is behind. */
export function gapToGhost(mine: Mark[], ghost: Mark[]): Array<number | null> {
  return mine.map((m) => {
    const then = timeAt(ghost, m.d);
    return then == null ? null : then - m.s;
  });
}

/** A ghost that holds one pace from start to finish. */
export const evenGhost = (metres: number, seconds: number): Mark[] => [
  { d: 0, s: 0 },
  { d: metres, s: seconds },
];

/** "0:12 ahead", "1:05 behind" or "level". */
export function gapWords(seconds: number | null | undefined): string {
  if (seconds == null) return "";
  if (Math.abs(seconds) < 0.5) return "level";
  return `${formatDuration(Math.abs(seconds))} ${seconds > 0 ? "ahead" : "behind"}`;
}
