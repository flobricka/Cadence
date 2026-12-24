import { useEffect, useState, type CSSProperties, type ReactNode } from "react";

import { CheckIcon, CloseIcon } from "../layout/icons";

export type SkeletonShape = "text" | "block" | "pill";

/** Neutral loading placeholder sized to the real content footprint (CLS = 0). */
export function Skeleton({
  width,
  height,
  shape = "text",
  className,
  style,
}: {
  width?: string | number;
  height?: string | number;
  shape?: SkeletonShape;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <span
      className={["skeleton", className].filter(Boolean).join(" ")}
      data-shape={shape === "text" ? undefined : shape}
      aria-hidden="true"
      style={{
        width: width ?? "100%",
        height: height ?? "1em",
        ...style,
      }}
    />
  );
}

export function Problem({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="problem" role="alert">
      <p>{message}</p>
      {onRetry ? (
        <button type="button" className="btn" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function Empty({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      <p>{children}</p>
      {action}
    </div>
  );
}

export interface ToastMessage {
  text: string;
  tone: "good" | "bad" | "busy";
  /** Drawn beside the text, such as a watch taking in workouts. */
  visual?: ReactNode;
}

/** Outcome of an action, shown where the person is looking rather than at the page top. */
export function Toast({ toast, onClose }: { toast: ToastMessage | null; onClose: () => void }) {
  useEffect(() => {
    if (!toast || toast.tone !== "good") return;
    const timer = window.setTimeout(onClose, 6000);
    return () => window.clearTimeout(timer);
  }, [toast, onClose]);

  if (!toast) return null;
  return (
    <div className="toast" data-tone={toast.tone} role={toast.tone === "bad" ? "alert" : "status"}>
      {toast.visual}
      <p>{toast.text}</p>
      {toast.tone === "busy" ? null : (
        <button type="button" className="icon-btn" aria-label="Dismiss" onClick={onClose}>
          <CloseIcon />
        </button>
      )}
    </div>
  );
}

/** A button that asks once more, in place, before doing something hard to undo. */
export function ConfirmButton({
  label,
  confirmLabel,
  disabled,
  onConfirm,
}: {
  label: string;
  confirmLabel: string;
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="btn" disabled={disabled} onClick={() => setAsking(true)}>
        {label}
      </button>
    );
  }
  return (
    <span className="btn-row">
      <button
        type="button"
        className="btn btn-danger"
        autoFocus
        disabled={disabled}
        onClick={() => {
          setAsking(false);
          onConfirm();
        }}
      >
        {confirmLabel}
      </button>
      <button type="button" className="btn" onClick={() => setAsking(false)}>
        Keep
      </button>
    </span>
  );
}

export type Tone = "good" | "warn" | "bad" | "off";

export function State({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span className="state" data-tone={tone}>
      {tone === "good" ? (
        <CheckIcon />
      ) : (
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          {tone === "off" ? (
            <circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" strokeWidth="2" />
          ) : (
            <path d="M6 0 12 12H0z" fill="currentColor" />
          )}
        </svg>
      )}
      {children}
    </span>
  );
}
