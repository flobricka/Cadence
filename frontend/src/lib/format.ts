const DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

export function formatKm(meters: number | null | undefined, digits = 2): string {
  if (meters == null || Number.isNaN(meters)) return "—";
  return `${(meters / 1000).toFixed(digits)} km`;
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
  const total = Math.round(secondsPerKm);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, "0")}/km`;
}

export function formatGapSeconds(seconds: number | null | undefined): string {
  if (seconds == null || Number.isNaN(seconds)) return "—";
  const sign = seconds > 0 ? "+" : seconds < 0 ? "−" : "";
  return `${sign}${formatDuration(Math.abs(seconds))}`;
}

export function formatPaceGap(secondsPerKm: number | null | undefined): string {
  if (secondsPerKm == null || Number.isNaN(secondsPerKm)) return "—";
  const sign = secondsPerKm > 0 ? "+" : secondsPerKm < 0 ? "−" : "";
  const abs = Math.abs(secondsPerKm);
  const whole = Math.floor(abs);
  const frac = Math.round((abs - whole) * 10);
  return `${sign}${whole}.${frac} s/km`;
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

export function dayName(dayOfWeek: number | null | undefined): string {
  if (dayOfWeek == null || dayOfWeek < 1 || dayOfWeek > 7) return "—";
  return DAY_NAMES[dayOfWeek - 1] ?? "—";
}

export function sportLabel(sport: string): string {
  if (!sport) return "Unknown";
  return sport.charAt(0).toUpperCase() + sport.slice(1);
}

export function markForSport(sport: string): string {
  const normalized = sport.toLowerCase();
  if (normalized.includes("cycl") || normalized.includes("bike")) return "var(--mark-cycle)";
  if (normalized.includes("strength") || normalized.includes("weight")) {
    return "var(--mark-strength)";
  }
  return "var(--mark-run)";
}
