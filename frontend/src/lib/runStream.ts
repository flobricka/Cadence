import type { ActivityStream } from "../api/types";

export interface RunSample {
  /** Metres from the start. */
  d: number;
  /** Seconds from the start. */
  s: number;
  lat: number | null;
  lon: number | null;
  hr: number | null;
  pace: number | null;
  altitude: number | null;
  cadence: number | null;
}

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) ? v : null);

/** Mean over a centred window, ignoring gaps. Gaps in the middle stay gaps. */
function smooth(values: Array<number | null>, reach: number): Array<number | null> {
  return values.map((v, i) => {
    if (v == null) return null;
    let sum = 0;
    let count = 0;
    for (let j = Math.max(0, i - reach); j <= Math.min(values.length - 1, i + reach); j += 1) {
      const w = values[j];
      if (w != null) {
        sum += w;
        count += 1;
      }
    }
    return count ? sum / count : null;
  });
}

/**
 * Turns the parallel arrays of a FIT file into at most `limit` samples with
 * distance and time filled in, so the map and every chart share one index.
 */
export function readStream(
  stream: ActivityStream | null | undefined,
  totals: { distance_m: number | null; duration_s: number | null },
  limit = 900,
): RunSample[] {
  const series = stream?.series;
  if (!series) return [];
  const n = Math.max(
    series.pace?.length ?? 0,
    series.hr?.length ?? 0,
    series.lat?.length ?? 0,
    series.distance?.length ?? 0,
  );
  if (n < 2) return [];

  // The API sends ISO strings here, though older rows may hold epoch numbers.
  const stamps = (series.timestamps ?? []) as unknown[];
  const seconds = (i: number): number | null => {
    const raw = stamps[i];
    if (typeof raw === "string" && raw) {
      const ms = Date.parse(raw);
      return Number.isNaN(ms) ? null : ms / 1000;
    }
    return num(raw);
  };
  const t0 = seconds(0);

  const reach = Math.max(1, Math.round(n / 180));
  // Standing still reads as an absurd pace; leave it out of the average.
  const pace = smooth(
    Array.from({ length: n }, (_, i) => {
      const p = num(series.pace?.[i]);
      return p != null && p > 0 && p < 1200 ? p : null;
    }),
    reach,
  );

  const total = totals.distance_m ?? 0;
  const time = totals.duration_s ?? n;
  const stride = Math.max(1, Math.ceil(n / limit));
  const out: RunSample[] = [];
  let last = 0;
  const push = (i: number) => {
    const share = i / (n - 1);
    last = Math.max(last, num(series.distance?.[i]) ?? (series.distance?.length ? last : share * total));
    const at = seconds(i);
    out.push({
      d: last,
      s: at != null && t0 != null ? at - t0 : share * time,
      lat: num(series.lat?.[i]),
      lon: num(series.lon?.[i]),
      hr: num(series.hr?.[i]),
      pace: pace[i] ?? null,
      altitude: num(series.altitude?.[i]),
      cadence: num(series.cadence?.[i]),
    });
  };
  for (let i = 0; i < n - 1; i += stride) push(i);
  push(n - 1);
  return out;
}

export const ZONE_LIMITS = [120, 140, 155, 170] as const;

export function zoneOf(hr: number): number {
  const i = ZONE_LIMITS.findIndex((limit) => hr < limit);
  return i === -1 ? 5 : i + 1;
}

/** Share of samples in zones 1 to 5. */
export function zoneShares(hr: Array<number | null | undefined>): number[] | null {
  const counts = [0, 0, 0, 0, 0];
  let total = 0;
  for (const v of hr) {
    if (v == null || !Number.isFinite(v)) continue;
    const i = zoneOf(v) - 1;
    counts[i] = (counts[i] ?? 0) + 1;
    total += 1;
  }
  return total ? counts.map((c) => c / total) : null;
}
