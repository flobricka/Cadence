import { currentUnit, heightUnit, paceInUnit, toHeight, toUnit } from "./units";

const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

/** Distance to two decimals: 5.02 km. */
export function formatDistanceExact(meters: number | null | undefined, digits = 2): string {
  if (meters == null || Number.isNaN(meters)) return "—";
  return `${toUnit(meters).toFixed(digits)} ${currentUnit()}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || Number.isNaN(seconds) || seconds < 0) return "—";
  const total = Math.round(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function formatPace(secondsPerKm: number | null | undefined): string {
  if (secondsPerKm == null || Number.isNaN(secondsPerKm) || secondsPerKm <= 0) return "—";
  return `${formatPaceClock(secondsPerKm)}/${currentUnit()}`;
}

/** Pace without its unit, for axes and columns that name it once. */
export function formatPaceClock(secondsPerKm: number): string {
  const total = Math.round(paceInUnit(secondsPerKm));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

export function formatGapSeconds(seconds: number | null | undefined): string {
  if (seconds == null || Number.isNaN(seconds)) return "—";
  const sign = seconds > 0 ? "+" : seconds < 0 ? "−" : "";
  return `${sign}${formatDuration(Math.abs(seconds))}`;
}

export function formatPaceGap(secondsPerKm: number | null | undefined): string {
  if (secondsPerKm == null || Number.isNaN(secondsPerKm)) return "—";
  const sign = secondsPerKm > 0 ? "+" : secondsPerKm < 0 ? "−" : "";
  return `${sign}${paceInUnit(Math.abs(secondsPerKm)).toFixed(1)} s/${currentUnit()}`;
}

export function formatDateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

/** A calendar day ("2027-10-17"), read in local time so it never slips to the day before. */
export function formatDay(day: string | null | undefined): string {
  return day && /^\d{4}-\d{2}-\d{2}/.test(day) ? formatDate(`${day.slice(0, 10)}T12:00:00`) : "—";
}

export function dayName(dayOfWeek: number | null | undefined): string {
  // Stored as 1=Mon … 7=Sun (ISO). Ascending sort still reads Mon→Sun.
  if (dayOfWeek == null || dayOfWeek < 1 || dayOfWeek > 7) return "—";
  return DAY_NAMES[dayOfWeek - 1] ?? "—";
}

export function sportLabel(sport: string): string {
  if (!sport) return "Unknown";
  const words = sport.replace(/_/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function markForSport(sport: string): string {
  const s = sport.toLowerCase();
  if (s.includes("cycl") || s.includes("bike")) return "var(--mark-ride)";
  return isRun(s) ? "var(--mark-run)" : "var(--mark-other)";
}

/** The number of formatDistance, for places that set the unit apart. */
export function distanceNumber(meters: number, digits = 1): string {
  return toUnit(meters).toLocaleString(undefined, { maximumFractionDigits: digits });
}

export function formatClimb(meters: number | null | undefined): string {
  if (meters == null || Number.isNaN(meters)) return "—";
  return `${Math.round(toHeight(meters)).toLocaleString()} ${heightUnit()}`;
}

/** Distance without trailing zeros: 8 km, 6.8 km, 21.1 km. */
export function formatDistance(meters: number | null | undefined): string {
  if (meters == null || Number.isNaN(meters)) return "—";
  return `${distanceNumber(meters)} ${currentUnit()}`;
}

/** For totals, where a decimal says nothing: 6,799 km. */
export function formatDistanceWhole(meters: number): string {
  return `${distanceNumber(meters, 0)} ${currentUnit()}`;
}

/** Whole hours and minutes: 1 h 12, 48 min. */
export function formatTimeSpent(seconds: number | null | undefined): string {
  if (seconds == null || Number.isNaN(seconds) || seconds < 0) return "—";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}

export function isRun(sport: string): boolean {
  return /run|trail|treadmill/.test(sport.toLowerCase());
}

/** Garmin counts one foot when running; runners count both. */
export function stepsPerMinute(sport: string, cadence: number | null | undefined): number | null {
  if (cadence == null || !Number.isFinite(cadence) || cadence <= 0) return null;
  return Math.round(isRun(sport) && cadence < 120 ? cadence * 2 : cadence);
}
