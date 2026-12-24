import { formatPushDate, type PushUiState } from "../lib/garminPush";

interface Props {
  state: PushUiState;
  labelReady: string;
  pushedAt?: string | null;
  errorReason?: string | null;
  onClick: () => void;
  className?: string;
}

export function GarminPushButton({
  state,
  labelReady,
  pushedAt,
  errorReason,
  onClick,
  className = "",
}: Props) {
  const disabled = state === "sending" || state === "disabled";
  let label = labelReady;
  if (state === "sending") label = "Sending…";
  if (state === "synced") {
    const stamp = formatPushDate(pushedAt);
    label = stamp ? `Sent ${stamp}` : "Sent";
  }
  if (state === "error") label = "Failed · Retry";

  return (
    <button
      type="button"
      className={`garmin-push-pill ${className}`.trim()}
      data-state={state}
      aria-busy={state === "sending" ? true : undefined}
      aria-disabled={state === "disabled" ? true : undefined}
      disabled={disabled}
      title={state === "error" && errorReason ? errorReason : undefined}
      onClick={() => {
        if (state === "disabled" || state === "sending") return;
        onClick();
      }}
    >
      {state === "synced" ? <span aria-hidden="true">✓ </span> : null}
      {state === "error" ? <span aria-hidden="true">✕ </span> : null}
      {label}
      {state === "synced" ? <span className="sr-only">. Click to resend.</span> : null}
    </button>
  );
}
