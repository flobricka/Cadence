import type { TrainingPlanSession } from "../api/types";

export type PushUiState = "ready" | "sending" | "synced" | "error" | "disabled";

const shortPushDate = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});

export function pushStateForSession(
  session: TrainingPlanSession,
  opts: {
    connected: boolean;
    busy: boolean;
    localError?: string | null;
  },
): PushUiState {
  const { connected, busy, localError } = opts;
  if (!connected) return "disabled";
  if (busy) return "sending";
  if (localError || session.garmin_push_error) return "error";
  if (session.garmin_pushed_at) return "synced";
  return "ready";
}

export function formatPushDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return shortPushDate.format(d);
}
