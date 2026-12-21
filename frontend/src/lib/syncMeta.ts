const LAST_SYNC_KEY = "cadence-last-sync";

export function readLastSync(): string | null {
  return localStorage.getItem(LAST_SYNC_KEY);
}

export function writeLastSync(iso = new Date().toISOString()): string {
  localStorage.setItem(LAST_SYNC_KEY, iso);
  return iso;
}

export function formatLastSyncLabel(iso: string | null, now = new Date()): string {
  if (!iso) return "Never synced";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "Never synced";

  const time = new Intl.DateTimeFormat(undefined, {
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);

  const startToday = new Date(now);
  startToday.setHours(0, 0, 0, 0);
  const startThat = new Date(date);
  startThat.setHours(0, 0, 0, 0);
  const dayDiff = Math.round((startToday.getTime() - startThat.getTime()) / 86_400_000);

  if (dayDiff === 0) return `Synced today, ${time}`;
  if (dayDiff === 1) return `Synced yesterday, ${time}`;
  return `Synced ${new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(date)}, ${time}`;
}
