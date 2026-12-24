/**
 * Seeded sample data for `npm run demo`.
 *
 * Everything here is invented. It is generated relative to today's date so the
 * current week, the active plan and the streaks always look alive.
 */
import type {
  ActivityDetail,
  ActivityStream,
  ActivitySummary,
  AiProposal,
  DashboardArchive,
  Effort,
  GarminStatus,
  Heatmap,
  McpToken,
  Passkey,
  PRReport,
  RaceLabel,
  Rivals,
  TrainingPlan,
  TrainingPlanSession,
  UserSettings,
} from "../src/api/types";
import { sessionDate } from "../src/lib/planCalendar";
import { DEFAULT_OVERVIEW } from "../src/lib/settings";

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const rand = mulberry32(2027);
const now = new Date();
const DAY = 86_400_000;

function at(date: Date, hour: number, minute: number): string {
  const d = new Date(date);
  d.setHours(hour, minute, 0, 0);
  return d.toISOString();
}

function ymd(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

function monday(date: Date): Date {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

const FIRST_YEAR = now.getFullYear() - 9;

/** Typical weekly km for each year, and how the season swells through it. */
const YEAR_LEVEL = [9, 14, 19, 12, 24, 28, 22, 31, 27, 33];
const SEASON = [0.55, 0.65, 0.85, 1.05, 1.2, 1.15, 0.95, 1.0, 1.25, 1.1, 0.7, 0.6];
/** Months with next to nothing: a move, an injury, a quiet winter. */
const QUIET = new Set([`${FIRST_YEAR + 3}-4`, `${FIRST_YEAR + 3}-5`, `${FIRST_YEAR + 6}-10`, `${FIRST_YEAR + 9}-10`]);

const TITLES: Record<string, string[]> = {
  easy: ["Easy along the lakeshore", "Morning loop", "Lunch run", "Recovery jog", "High Park easy"],
  tempo: ["Tempo on the Martin Goodman", "Cruise intervals", "Threshold 3 × 2 km"],
  speed: ["Track 6 × 800 m", "Fartlek", "Hill repeats, Riverdale"],
  long: ["Long run to the Beaches", "Sunday long run", "Don Valley long run"],
  trail: ["Rouge Valley trail", "Glen Major trail"],
  ride: ["Toronto Islands ride", "Commute the long way", "Leslie Spit spin"],
  lift: ["Strength, lower body", "Strength, core"],
};

const pick = (list: string[]) => list[Math.floor(rand() * list.length)] as string;

function make(
  id: number,
  day: Date,
  kind: keyof typeof TITLES,
  km: number,
  fitness: number,
): ActivitySummary {
  const run = !["ride", "lift"].includes(kind);
  const base = { easy: 338, long: 332, tempo: 282, speed: 290, trail: 395, ride: 142, lift: 0 }[kind] ?? 330;
  const pace = base ? base - fitness * 22 + (rand() - 0.5) * 16 : null;
  const hrBase = { easy: 141, long: 146, tempo: 166, speed: 163, trail: 150, ride: 128, lift: 104 }[kind] ?? 140;
  const hr = hrBase + (rand() - 0.5) * 9 - fitness * 4;
  const duration = pace ? pace * km : 2100 + rand() * 900;
  return {
    id,
    garmin_activity_id: String(9_000_000_000 + id * 7919),
    sport: kind === "ride" ? "cycling" : kind === "lift" ? "strength" : kind === "trail" ? "trail_running" : "running",
    title: pick(TITLES[kind] as string[]),
    start_time: at(day, kind === "easy" && rand() > 0.5 ? 12 : 7, Math.floor(rand() * 50)),
    duration_s: Math.round(duration),
    moving_time_s: Math.round(duration * 0.985),
    distance_m: run || kind === "ride" ? Math.round(km * 1000) : null,
    elevation_gain_m: run || kind === "ride" ? Math.round(km * (kind === "trail" ? 17 : 5) * (0.7 + rand() * 0.6)) : null,
    avg_hr: Math.round(hr),
    max_hr: Math.round(hr + 14 + rand() * 12),
    avg_pace_s_per_km: pace,
    calories: Math.round((run ? 66 : 24) * (km || 9)),
    source: "fit",
    has_streams: run || kind === "ride",
  };
}

const all: ActivitySummary[] = [];
let nextId = 1;
const planStart = monday(new Date(now.getTime() - 14 * DAY));

for (
  let day = new Date(FIRST_YEAR, 1, 12);
  day < planStart;
  day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)
) {
  const y = day.getFullYear() - FIRST_YEAR;
  const m = day.getMonth();
  if (QUIET.has(`${day.getFullYear()}-${m}`) && rand() > 0.05) continue;
  const weekly = (YEAR_LEVEL[y] ?? 30) * (SEASON[m] ?? 1);
  const fitness = y / 9 + (SEASON[m] ?? 1) * 0.15;
  const dow = (day.getDay() + 6) % 7;
  const p = Math.min(0.92, weekly / 38);
  if (dow === 6 && rand() < p + 0.1) all.push(make(nextId++, day, rand() < 0.12 ? "trail" : "long", weekly * (0.33 + rand() * 0.14), fitness));
  else if (dow === 1 && rand() < p) all.push(make(nextId++, day, "easy", weekly * (0.15 + rand() * 0.07), fitness));
  else if (dow === 3 && rand() < p) all.push(make(nextId++, day, rand() < 0.5 ? "tempo" : "speed", weekly * (0.19 + rand() * 0.08), fitness));
  else if (dow === 4 && y > 4 && rand() < 0.35) all.push(make(nextId++, day, "lift", 0, fitness));
  else if (dow === 5 && rand() < p * 0.5) {
    const ride = m > 3 && m < 9 && rand() < 0.45;
    all.push(make(nextId++, day, ride ? "ride" : "easy", ride ? 18 + rand() * 24 : weekly * 0.16, fitness));
  }
}

/* Race-distance bests, so the target lanes have something to chase. */
function race(year: number, month: number, date: number, title: string, metres: number, seconds: number, hr: number, climb: number) {
  const a = make(nextId++, new Date(year, month, date), "speed", metres / 1000, 1);
  Object.assign(a, {
    title,
    distance_m: metres,
    duration_s: seconds,
    moving_time_s: seconds,
    avg_pace_s_per_km: seconds / (metres / 1000),
    avg_hr: hr,
    max_hr: hr + 11,
    elevation_gain_m: climb,
  });
  // One entry on a race day, not a long run on top.
  const day = new Date(year, month, date).toDateString();
  for (let i = all.length - 1; i >= 0; i -= 1) {
    if (new Date(all[i]!.start_time).toDateString() === day) all.splice(i, 1);
  }
  all.push(a);
  return a;
}
const thisYear = now.getFullYear();
const best5k = race(thisYear, 8, 13, "Lakeshore 5K", 5010, 1214, 177, 14);
const best10k = race(thisYear, 4, 10, "Spring 10K", 10040, 2571, 173, 41);
const bestHalf = race(thisYear, 9, 18, "Waterfront half marathon", 21150, 5786, 168, 92);

/* The current plan: started two weeks ago, five weeks long. */
type Row = [number, string, number, string];
const WEEKS: Row[][] = [
  [[2, "Easy aerobic", 4, "Z2"], [4, "Easy + strides", 4, "Z2"], [7, "Long run", 7, "Z2"]],
  [[2, "Easy aerobic", 5, "Z2"], [4, "Steady", 5, "Z2–Z3"], [6, "Recovery", 3, "Z1"], [7, "Long run", 8, "Z2"]],
  [[1, "Easy aerobic", 5, "Z2"], [3, "Hills, 6 × 60 s", 6, "Z3–Z4"], [5, "Recovery", 4, "Z1"], [7, "Long run", 10, "Z2"]],
  [[1, "Easy aerobic", 6, "Z2"], [3, "Tempo, 2 × 10 min", 7, "Z3–Z4"], [5, "Recovery", 4, "Z1"], [7, "Long run", 12, "Z2"]],
  [[2, "Easy aerobic", 5, "Z2"], [4, "Strides", 4, "Z2"], [6, "5K check-in", 7, "Z4–Z5"]],
];
const sessions: TrainingPlanSession[] = [];
let sid = 1;
const todayIdx = Math.floor((now.getTime() - planStart.getTime()) / DAY);
WEEKS.forEach((week, w) => {
  for (const [dow, focus, km, zones] of week) {
    const idx = w * 7 + dow - 1;
    let done: number | null = null;
    const missed = w === 1 && dow === 6;
    if ((idx < todayIdx || (idx === todayIdx && now.getHours() >= 12)) && !missed) {
      const a = make(nextId++, new Date(planStart.getFullYear(), planStart.getMonth(), planStart.getDate() + idx), focus === "Long run" ? "long" : /Hill|Tempo|Steady/.test(focus) ? "tempo" : "easy", km * (0.97 + rand() * 0.12), 0.95);
      all.push(a);
      done = a.id;
    }
    sessions.push({
      id: sid++,
      week_number: w + 1,
      day_of_week: dow,
      focus,
      planned_distance_m: km * 1000,
      planned_duration_s: km * (zones.includes("Z4") ? 305 : 335),
      zones,
      notes: null,
      completed_activity_id: done,
      created_at: planStart.toISOString(),
    });
  }
});

all.sort((a, b) => b.start_time.localeCompare(a.start_time));
export const activities = all;

export const plan: TrainingPlan = {
  id: 1,
  name: "Winter rebuild",
  description: "Five weeks back to steady aerobic volume.",
  start_date: ymd(planStart),
  end_date: ymd(new Date(planStart.getTime() + 34 * DAY + DAY / 2)),
  status: "active",
  created_at: planStart.toISOString(),
  updated_at: planStart.toISOString(),
  sessions,
};

export function scheduledDate(s: TrainingPlanSession): string | null {
  const date = sessionDate(plan, s);
  return date ? ymd(date) : null;
}

function bucket(sport: string): "running" | "cycling" | "other" {
  if (sport.includes("cycl")) return "cycling";
  return sport.includes("run") ? "running" : "other";
}

export function archive(from: number, to: number, sport?: string): DashboardArchive {
  const rows = all.filter((a) => {
    const y = new Date(a.start_time).getFullYear();
    return y >= from && y <= to && (!sport || a.sport === sport);
  });
  const monthly = [];
  const ridgeline = [];
  for (let year = from; year <= to; year += 1) {
    const months: number[] = [];
    for (let month = 1; month <= 12; month += 1) {
      const acc = { running: 0, cycling: 0, other: 0 };
      for (const a of rows) {
        const d = new Date(a.start_time);
        if (d.getFullYear() === year && d.getMonth() + 1 === month) acc[bucket(a.sport)] += (a.distance_m ?? 0) / 1000;
      }
      months.push(acc.running + acc.cycling + acc.other);
      monthly.push({ year, month, label: `${year}-${String(month).padStart(2, "0")}`, ...acc });
    }
    ridgeline.push({ year, months });
  }
  return {
    total_distance_m: rows.reduce((s, a) => s + (a.distance_m ?? 0), 0),
    total_activities: rows.length,
    first_year: rows.length ? Math.min(...rows.map((a) => new Date(a.start_time).getFullYear())) : null,
    year_from: from,
    year_to: to,
    ridgeline,
    monthly_by_sport: monthly,
  };
}

export function heatmap(year: number, sport?: string): Heatmap {
  const map = new Map<string, { distance_m: number; duration_s: number; elevation_m: number; count: number }>();
  for (const a of all) {
    if (sport && bucket(a.sport) !== sport) continue;
    const d = new Date(a.start_time);
    if (d.getFullYear() !== year) continue;
    const row = map.get(ymd(d)) ?? { distance_m: 0, duration_s: 0, elevation_m: 0, count: 0 };
    row.elevation_m += a.elevation_gain_m ?? 0;
    row.distance_m += a.distance_m ?? 0;
    row.duration_s += a.duration_s ?? 0;
    row.count += 1;
    map.set(ymd(d), row);
  }
  const days = [];
  let longest = 0;
  let run = 0;
  for (let d = new Date(year, 0, 1); d.getFullYear() === year; d = new Date(year, d.getMonth(), d.getDate() + 1)) {
    const row = map.get(ymd(d)) ?? { distance_m: 0, duration_s: 0, elevation_m: 0, count: 0 };
    run = row.count ? run + 1 : 0;
    longest = Math.max(longest, run);
    days.push({ day: ymd(d), ...row });
  }
  let current = 0;
  let cursor = new Date(now);
  if (!map.has(ymd(cursor))) cursor = new Date(cursor.getTime() - DAY);
  while (map.has(ymd(cursor))) {
    current += 1;
    cursor = new Date(cursor.getTime() - DAY);
  }
  let quiet = 0;
  for (let w = monday(new Date(year, 0, 1)); w.getFullYear() <= year && w <= now; w = new Date(w.getTime() + 7 * DAY)) {
    if (!Array.from({ length: 7 }, (_, i) => map.has(ymd(new Date(w.getTime() + i * DAY + DAY / 2)))).some(Boolean)) quiet += 1;
  }
  return {
    year,
    days,
    current_streak: current,
    longest_streak: longest,
    quiet_weeks: quiet,
    total_distance_m: days.reduce((s, d) => s + d.distance_m, 0),
    total_elevation_m: days.reduce((s, d) => s + d.elevation_m, 0),
    total_duration_s: days.reduce((s, d) => s + d.duration_s, 0),
    total_activities: days.reduce((s, d) => s + d.count, 0),
  };
}

function effort(label: RaceLabel, a: ActivitySummary, metres: number): Effort {
  const { target_time_s: target, race_date } = settings.goals[label];
  const time = a.duration_s as number;
  const pace = a.avg_pace_s_per_km as number;
  return {
    label,
    distance_m: a.distance_m,
    best_time_s: time,
    best_pace_s_per_km: pace,
    activity_id: a.id,
    achieved_at: a.start_time,
    target_time_s: target,
    race_date,
    time_gap_s: time - target,
    pace_gap_s_per_km: pace - target / (metres / 1000),
  };
}

export function prs(): PRReport {
  const runs = all.filter((a) => a.sport.includes("run"));
  const longest = runs.reduce((a, b) => ((a.distance_m ?? 0) >= (b.distance_m ?? 0) ? a : b));
  const climb = runs.reduce((a, b) => ((a.elevation_gain_m ?? 0) >= (b.elevation_gain_m ?? 0) ? a : b));
  const none = { target_time_s: null, time_gap_s: null, pace_gap_s_per_km: null };
  return {
    efforts: [
      effort("5K", best5k, 5000),
      effort("10K", best10k, 10000),
      effort("Half Marathon", bestHalf, 21097.5),
    ],
    longest_run: { label: "Longest Run", distance_m: longest.distance_m, best_time_s: longest.duration_s, best_pace_s_per_km: longest.avg_pace_s_per_km, activity_id: longest.id, achieved_at: longest.start_time, ...none },
    biggest_climb: { label: "Biggest Climb", distance_m: climb.distance_m, best_time_s: climb.elevation_gain_m, best_pace_s_per_km: null, activity_id: climb.id, achieved_at: climb.start_time, ...none },
    targets: Object.fromEntries(Object.entries(settings.goals).map(([k, g]) => [k, g.target_time_s])),
  };
}

/** The new 5K best that the first sync brings in, so the finish tape has something to do. */
export function runFaster5k() {
  best5k.duration_s = (best5k.duration_s as number) - 22;
  best5k.avg_pace_s_per_km = best5k.duration_s / ((best5k.distance_m as number) / 1000);
}

export function rivals(id: number): Rivals {
  const run = all.find((a) => a.id === id);
  const near = all.filter(
    (a) =>
      run?.distance_m &&
      a.distance_m &&
      a.has_streams &&
      bucket(a.sport) === bucket(run.sport) &&
      a.start_time < run.start_time &&
      Math.abs(a.distance_m - run.distance_m) <= Math.max(250, run.distance_m * 0.05),
  );
  if (!near.length) return { last: null, best: null };
  const pace = (a: ActivitySummary) => a.avg_pace_s_per_km ?? Infinity;
  return {
    last: near.reduce((a, b) => (a.start_time > b.start_time ? a : b)),
    best: near.reduce((a, b) => (pace(a) <= pace(b) ? a : b)),
  };
}

export const settings: UserSettings = {
  goals: {
    "5K": { target_time_s: 1140, race_date: null },
    "10K": { target_time_s: 2400, race_date: null },
    "Half Marathon": { target_time_s: 5400, race_date: `${now.getFullYear() + 1}-10-17` },
  },
  interface: { kit: "munich", motion: "full", unit: "km", overview: DEFAULT_OVERVIEW, seen_bests: null },
};

/** Invented GPS, pace, heart rate and altitude, one sample every five seconds. */
function stream(a: ActivitySummary): ActivityStream | null {
  if (!a.has_streams || !a.distance_m || !a.duration_s || !a.avg_pace_s_per_km) return null;
  const r = mulberry32(a.id * 101);
  const n = Math.min(1500, Math.max(120, Math.round(a.duration_s / 5)));
  const phase = r() * 6;
  const squeeze = 0.45 + r() * 0.35;
  const wobble = [r() * 0.22, r() * 0.16, r() * 0.1, r() * 6, r() * 6, r() * 6] as const;
  const intervals = /Track|Hill|Fartlek|Threshold|Cruise/.test(a.title ?? "");
  const raw = Array.from({ length: n }, (_, i) => {
    const t = i / (n - 1);
    const drift = 0.03 - 0.06 * t;
    const surge = intervals && t > 0.18 && t < 0.85 ? (Math.sin(t * 52) > 0 ? -0.13 : 0.1) : 0;
    return 1 + drift + surge + Math.sin(t * 19 + phase) * 0.018 + Math.sin(t * 61 + phase) * 0.012 + (r() - 0.5) * 0.02;
  });
  const speeds = raw.map((f) => 1000 / (a.avg_pace_s_per_km! * f));
  const dt = a.duration_s / n;
  const scale = a.distance_m / speeds.reduce((s, v) => s + v * dt, 0);
  let d = 0;
  let h = 96;
  const s = { timestamps: [], lat: [], lon: [], hr: [], cadence: [], altitude: [], distance: [], speed: [], pace: [] } as Record<string, unknown[]>;
  const start = new Date(a.start_time).getTime();
  const radius = a.distance_m / 7600 / 111;
  speeds.forEach((v0, i) => {
    const v = v0 * scale;
    d += v * dt;
    const t = d / a.distance_m!;
    const ang = t * Math.PI * 2 + phase;
    const rr = 1 + wobble[0] * Math.sin(2 * ang + wobble[3]) + wobble[1] * Math.sin(3 * ang + wobble[4]) + wobble[2] * Math.sin(7 * ang + wobble[5]);
    const targetHr = a.avg_hr! + 5 + ((a.avg_pace_s_per_km! - 1000 / v) / a.avg_pace_s_per_km!) * 85 + t * 9 - 4;
    h += (targetHr - h) * 0.045;
    const alt = 92 + Math.sin(ang - phase + 0.6) * a.elevation_gain_m! * 0.26 + Math.sin(ang * 4) * a.elevation_gain_m! * 0.05;
    s.timestamps!.push(new Date(start + i * dt * 1000).toISOString());
    s.lat!.push(43.645 + Math.sin(ang) * radius * rr * squeeze);
    s.lon!.push(-79.42 + (Math.cos(ang) * radius * rr) / 0.72);
    s.hr!.push(Math.round(h + (r() - 0.5) * 2));
    s.cadence!.push(Math.round(84 + (330 - 1000 / v) / 20 + (r() - 0.5) * 2));
    s.altitude!.push(Number(alt.toFixed(1)));
    s.distance!.push(Number(d.toFixed(1)));
    s.speed!.push(v);
    s.pace!.push(1000 / v);
  });
  const splits = [];
  const kms = Math.ceil(a.distance_m / 1000 - 0.05);
  for (let k = 0; k < kms; k += 1) {
    const idx = (s.distance as number[]).map((x, i) => [x, i] as const).filter(([x]) => x > k * 1000 && x <= (k + 1) * 1000).map(([, i]) => i);
    if (!idx.length) continue;
    const seg = Math.min(1000, a.distance_m - k * 1000);
    const time = idx.length * dt;
    splits.push({
      distance_m: seg,
      duration_s: time,
      moving_time_s: time,
      pace_s_per_km: time / (seg / 1000),
      avg_hr: idx.reduce((q, i) => q + (s.hr![i] as number), 0) / idx.length,
      max_hr: Math.max(...idx.map((i) => s.hr![i] as number)),
      elevation_gain_m: idx.slice(1).reduce((q, i) => q + Math.max(0, (s.altitude![i] as number) - (s.altitude![i - 1] as number)), 0),
    });
  }
  return { splits, series: s as unknown as ActivityStream["series"], sample_count: n };
}

export function detail(id: number): ActivityDetail | null {
  const a = all.find((x) => x.id === id);
  if (!a) return null;
  return {
    ...a,
    elevation_loss_m: a.elevation_gain_m,
    avg_cadence: a.sport.includes("run") ? 85 : null,
    max_cadence: a.sport.includes("run") ? 94 : null,
    best_pace_s_per_km: null,
    notes: null,
    raw_summary: { aerobic_te: Number((2.2 + (a.duration_s ?? 0) / 2600).toFixed(1)) },
    stream: stream(a),
  };
}

const upcoming = sessions.find((s) => s.focus?.startsWith("Hills") && !s.completed_activity_id) ?? sessions.find((s) => !s.completed_activity_id)!;
const upcomingLong = sessions.find((s) => s.focus === "Long run" && !s.completed_activity_id && s.week_number > 2) ?? upcoming;

export const proposals: AiProposal[] = [
  {
    id: 2,
    user_id: 1,
    training_plan_id: 1,
    status: "pending",
    title: "Swap the hills for an easy run",
    summary: "HRV is down and resting heart rate is up.",
    reason: "HRV has dropped three days running and your resting heart rate is up 5 bpm. An easy day now protects Sunday's long run.",
    evidence: [
      { type: "hrv", label: "HRV", value: "−11%", detail: "7-day vs 28-day" },
      { type: "resting_hr", label: "Resting HR", value: "+5 bpm" },
      { type: "sleep", label: "Sleep", value: "6 h 10" },
    ],
    proposed_changes: [
      {
        session_id: upcoming.id,
        before: { focus: upcoming.focus, planned_distance_m: upcoming.planned_distance_m, zones: upcoming.zones },
        after: { focus: "Easy recovery", planned_distance_m: 5000, zones: "Z1–Z2" },
      },
    ],
    previous_snapshot: null,
    rejection_note: null,
    created_at: now.toISOString(),
    reviewed_at: null,
    undone_at: null,
  },
  {
    id: 1,
    user_id: 1,
    training_plan_id: 1,
    status: "accepted",
    title: "Hold the long run at 10 km",
    summary: "",
    reason: "",
    evidence: [],
    proposed_changes: [
      {
        session_id: upcomingLong.id,
        before: { planned_distance_m: 11000 },
        after: { planned_distance_m: 10000 },
      },
    ],
    previous_snapshot: { sessions: [] },
    rejection_note: null,
    created_at: new Date(now.getTime() - 5 * DAY).toISOString(),
    reviewed_at: new Date(now.getTime() - 4 * DAY).toISOString(),
    undone_at: null,
  },
];

export function garmin(connected: boolean, lastSync: string): GarminStatus {
  return {
    connection: connected ? "connected" : "disconnected",
    key_expires_at: new Date(now.getTime() + 84 * DAY).toISOString(),
    key_set_at: new Date(now.getTime() - 6 * DAY).toISOString(),
    token_cached: true,
    token_expires_at: null,
    last_sync_at: lastSync,
    last_sync_status: "succeeded",
    last_sync: { id: 1, status: "succeeded", started_at: lastSync, finished_at: lastSync, activities_fetched: 3, activities_created: 1, activities_upgraded: 0, health_days_synced: 14, error_summary: null, lookback_days: 14 },
    archive_count: all.length,
    archive_distance_m: all.reduce((s, a) => s + (a.distance_m ?? 0), 0),
    health: [
      { key: "sleep", label: "Sleep", state: "confirmed", detail: "Last night is in.", last_day: ymd(now), age_days: 0 },
      { key: "hrv", label: "HRV", state: "confirmed", detail: "Last night is in.", last_day: ymd(now), age_days: 0 },
      { key: "vo2max", label: "VO2max", state: "stale", detail: "Garmin last sent a value 9 days ago.", last_day: null, age_days: 9 },
      { key: "body_battery", label: "Body Battery", state: "unavailable", detail: "Garmin sends nothing for this metric.", last_day: null, age_days: null },
    ],
    sync_in_progress: false,
  };
}

export const passkeys: Passkey[] = [
  { id: 1, label: "iPhone Face ID", created_at: new Date(now.getTime() - 40 * DAY).toISOString(), last_used_at: new Date(now.getTime() - DAY).toISOString() },
];
export const tokens: McpToken[] = [
  { id: 1, label: "Claude desktop", token_prefix: "cad_mcp_demo", scopes: ["read:activities", "read:plans"], created_at: new Date(now.getTime() - 12 * DAY).toISOString(), last_used_at: new Date(now.getTime() - DAY).toISOString(), expires_at: null, revoked_at: null },
];
