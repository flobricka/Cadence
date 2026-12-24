import type { Effort, InterfaceSettings, RaceLabel } from "../api/types";

type Bests = NonNullable<InterfaceSettings["seen_bests"]>;

export interface BrokenRecord {
  label: RaceLabel;
  before: number;
  now: number;
  goal: number;
  activityId: number | null;
}

export function currentBests(efforts: Effort[]): Bests {
  const bests: Bests = {};
  for (const e of efforts) {
    if (e.best_time_s != null) bests[e.label as RaceLabel] = Math.round(e.best_time_s);
  }
  return bests;
}

/** Bests that improved since the app last looked. A first time over a distance is not one. */
export function brokenRecords(seen: Bests, efforts: Effort[]): BrokenRecord[] {
  return efforts.flatMap((e) => {
    const label = e.label as RaceLabel;
    const before = seen[label];
    if (e.best_time_s == null || e.target_time_s == null || before == null) return [];
    const now = Math.round(e.best_time_s);
    return now < before
      ? [{ label, before, now, goal: e.target_time_s, activityId: e.activity_id ?? null }]
      : [];
  });
}

export function sameBests(a: Bests, b: Bests): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<RaceLabel>;
  return [...keys].every((k) => a[k] === b[k]);
}
