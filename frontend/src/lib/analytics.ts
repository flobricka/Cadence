import type { ActivitySummary } from "../api/types";

export interface MonthlyKm {
  year: number;
  month: number;
  label: string;
  km: number;
}

export interface WeeklyTrendPoint {
  weekStart: string;
  label: string;
  km: number;
  avgPace: number | null;
}

export function sumDistanceMeters(activities: ActivitySummary[]): number {
  return activities.reduce((sum, a) => sum + (a.distance_m ?? 0), 0);
}

export function last30dKm(activities: ActivitySummary[], now = new Date()): number {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - 30);
  return (
    sumDistanceMeters(
      activities.filter((a) => {
        const t = new Date(a.start_time);
        return t >= cutoff && t <= now;
      }),
    ) / 1000
  );
}

export function monthlyKmSeries(
  activities: ActivitySummary[],
  fromYear: number,
  toYear: number,
): MonthlyKm[] {
  const map = new Map<string, number>();
  for (const a of activities) {
    if (a.distance_m == null) continue;
    const d = new Date(a.start_time);
    const year = d.getFullYear();
    if (year < fromYear || year > toYear) continue;
    const key = `${year}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    map.set(key, (map.get(key) ?? 0) + a.distance_m / 1000);
  }

  const out: MonthlyKm[] = [];
  for (let year = fromYear; year <= toYear; year += 1) {
    for (let month = 1; month <= 12; month += 1) {
      const key = `${year}-${String(month).padStart(2, "0")}`;
      out.push({
        year,
        month,
        label: `${year}-${String(month).padStart(2, "0")}`,
        km: map.get(key) ?? 0,
      });
    }
  }
  return out;
}

export function weeklyVolumePace(
  activities: ActivitySummary[],
  weeks = 12,
  now = new Date(),
): WeeklyTrendPoint[] {
  const points: WeeklyTrendPoint[] = [];
  const start = startOfWeek(now);
  start.setDate(start.getDate() - (weeks - 1) * 7);

  for (let i = 0; i < weeks; i += 1) {
    const weekStart = new Date(start);
    weekStart.setDate(start.getDate() + i * 7);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 7);

    const inWeek = activities.filter((a) => {
      const t = new Date(a.start_time);
      return t >= weekStart && t < weekEnd;
    });

    const km = sumDistanceMeters(inWeek) / 1000;
    const paces = inWeek
      .map((a) => a.avg_pace_s_per_km)
      .filter((p): p is number => p != null && p > 0);
    const avgPace =
      paces.length > 0 ? paces.reduce((s, p) => s + p, 0) / paces.length : null;

    points.push({
      weekStart: weekStart.toISOString(),
      label: `${weekStart.getMonth() + 1}/${weekStart.getDate()}`,
      km,
      avgPace,
    });
  }
  return points;
}

export function aerobicEfficiencyPoints(
  activities: ActivitySummary[],
): Array<{ pace: number; hr: number; id: number; title: string }> {
  return activities
    .filter(
      (a) =>
        a.avg_pace_s_per_km != null &&
        a.avg_pace_s_per_km > 0 &&
        a.avg_hr != null &&
        a.avg_hr > 0,
    )
    .map((a) => ({
      pace: a.avg_pace_s_per_km as number,
      hr: a.avg_hr as number,
      id: a.id,
      title: a.title ?? `Activity ${a.id}`,
    }));
}

function startOfWeek(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + diff);
  return d;
}
