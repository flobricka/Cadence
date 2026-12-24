import type { Effort } from "../api/types";
import { currentUnit, unitMetres } from "./units";

/** Share of each race to draw, so that the widest gap fills about half a lane. */
export function laneWindow(efforts: Effort[]): number {
  const gaps = efforts.map((e) =>
    e.best_time_s && e.target_time_s ? Math.max(0, 1 - e.target_time_s / e.best_time_s) : 0,
  );
  return Math.min(1, Math.max(0.08, Math.max(0, ...gaps) * 2));
}

/**
 * Positions in the drawn window, 0 at its left edge and 1 at the line, both
 * runners at even pace. `clock` is the share of the goal time that has passed.
 */
export function lanePositions(
  best: number | null,
  target: number | null,
  span: number,
  progress: number,
): { target: number; you: number | null; clock: number } {
  const clock = 1 - span + span * progress;
  if (!best || !target) return { target: progress, you: null, clock };
  const you = Math.min(1, (clock * target) / best);
  return { target: progress, you: (you - (1 - span)) / span, clock };
}

/** A round spacing that puts two to four distance marks in the window. */
export function markStep(metres: number): number {
  for (const step of [50, 100, 200, 250, 500, 1000, 2000, 5000]) {
    if (metres / step <= 4.2) return step;
  }
  return 10_000;
}

export interface Split {
  label: string;
  time: number;
}

/** Even-pace times to pass each kilometre or mile, ending with the finish. */
export function paceBand(distanceM: number, targetS: number): Split[] {
  const out: Split[] = [];
  for (let n = 1; n * unitMetres() < distanceM; n += 1) {
    out.push({ label: `${n} ${currentUnit()}`, time: ((n * unitMetres()) / distanceM) * targetS });
  }
  out.push({ label: "Finish", time: targetS });
  return out;
}
