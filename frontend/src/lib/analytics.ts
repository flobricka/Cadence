import type { ActivitySummary } from "../api/types";

export interface MonthlyKm {
  year: number;
  month: number;
  label: string;
  km: number;
}

export interface MonthlySportKm {
  year: number;
  month: number;
  label: string;
  running: number;
  cycling: number;
  other: number;
}

export interface WeeklyTrendPoint {
  weekStart: string;
  label: string;
  km: number;
  avgPace: number | null;
}

export interface YearMonthSeries {
  year: number;
  months: number[];
}

function sportBucket(sport: string): "running" | "cycling" | "other" {
  const s = sport.toLowerCase();
  if (s.includes("cycl") || s.includes("bike")) return "cycling";
  if (s.includes("run") || s.includes("trail") || s.includes("treadmill")) return "running";
  return "other";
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

export function last30dDailyKm(activities: ActivitySummary[], now = new Date()): number[] {
  const out = Array.from({ length: 30 }, () => 0);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 29);
  for (const a of activities) {
    if (a.distance_m == null) continue;
    const t = new Date(a.start_time);
    t.setHours(0, 0, 0, 0);
    const idx = Math.round((t.getTime() - start.getTime()) / 86_400_000);
    if (idx >= 0 && idx < 30) out[idx] = (out[idx] ?? 0) + a.distance_m / 1000;
  }
  return out;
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

export function ridgelineByYear(
  activities: ActivitySummary[],
  fromYear: number,
  toYear: number,
): YearMonthSeries[] {
  const monthly = monthlyKmSeries(activities, fromYear, toYear);
  const out: YearMonthSeries[] = [];
  for (let year = fromYear; year <= toYear; year += 1) {
    out.push({
      year,
      months: monthly.filter((m) => m.year === year).map((m) => m.km),
    });
  }
  return out;
}

export function monthlySportSeries(
  activities: ActivitySummary[],
  fromYear: number,
  toYear: number,
): MonthlySportKm[] {
  const map = new Map<string, { running: number; cycling: number; other: number }>();
  for (const a of activities) {
    if (a.distance_m == null) continue;
    const d = new Date(a.start_time);
    const year = d.getFullYear();
    if (year < fromYear || year > toYear) continue;
    const key = `${year}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    const bucket = sportBucket(a.sport);
    const row = map.get(key) ?? { running: 0, cycling: 0, other: 0 };
    row[bucket] += a.distance_m / 1000;
    map.set(key, row);
  }

  const out: MonthlySportKm[] = [];
  for (let year = fromYear; year <= toYear; year += 1) {
    for (let month = 1; month <= 12; month += 1) {
      const key = `${year}-${String(month).padStart(2, "0")}`;
      const row = map.get(key) ?? { running: 0, cycling: 0, other: 0 };
      out.push({ year, month, label: key, ...row });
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
): Array<{ pace: number; hr: number; id: number; title: string; when: Date }> {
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
      when: new Date(a.start_time),
    }));
}

/** Meters covered per heartbeat at average pace/HR — higher is more efficient. */
export function metersPerBeat(paceSPerKm: number | null, avgHr: number | null): number | null {
  if (paceSPerKm == null || paceSPerKm <= 0 || avgHr == null || avgHr <= 0) return null;
  const metersPerSecond = 1000 / paceSPerKm;
  const beatsPerSecond = avgHr / 60;
  return metersPerSecond / beatsPerSecond;
}

export function meanMetersPerBeat(activities: ActivitySummary[]): number | null {
  const values = activities
    .map((a) => metersPerBeat(a.avg_pace_s_per_km, a.avg_hr))
    .filter((v): v is number => v != null);
  if (!values.length) return null;
  return values.reduce((s, v) => s + v, 0) / values.length;
}

export function splitByWindow(
  activities: ActivitySummary[],
  days: number,
  now = new Date(),
): { recent: ActivitySummary[]; prior: ActivitySummary[] } {
  const recentCut = new Date(now);
  recentCut.setDate(recentCut.getDate() - days);
  const priorCut = new Date(now);
  priorCut.setDate(priorCut.getDate() - days * 2);
  return {
    recent: activities.filter((a) => {
      const t = new Date(a.start_time);
      return t >= recentCut && t <= now;
    }),
    prior: activities.filter((a) => {
      const t = new Date(a.start_time);
      return t >= priorCut && t < recentCut;
    }),
  };
}

export function aerobicTeLabel(raw: Record<string, unknown> | null | undefined): string {
  if (!raw) return "Unavailable";
  const candidates = [
    raw.aerobic_te,
    raw.aerobicTrainingEffect,
    raw.total_training_effect,
    (raw.fit as Record<string, unknown> | undefined)?.aerobic_te,
  ];
  for (const value of candidates) {
    if (typeof value === "number" && Number.isFinite(value)) return value.toFixed(1);
    if (typeof value === "string" && value.trim()) return value;
  }
  return "Unavailable";
}

function startOfWeek(date: Date): Date {
  const d = new Date(date);
  const day = d.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + diff);
  return d;
}
