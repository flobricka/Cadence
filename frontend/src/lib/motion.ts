import { useCallback, useEffect, useRef } from "react";

import type { MotionLevel } from "../api/types";

/**
 * How much moves.
 *  - full: also what plays by itself, such as the opening lap and page changes
 *  - calm: only what you start, such as a replay
 *  - off:  nothing
 * A device that asks for reduced motion always gets "off".
 */
export function motionLevel(): MotionLevel {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return "off";
  const level = document.documentElement.dataset.motion;
  return level === "calm" || level === "off" ? level : "full";
}

/** May something move without being asked to? */
export const movesByItself = () => motionLevel() === "full";
/** May something move because of what the person just did? */
export const movesOnRequest = () => motionLevel() !== "off";

export const easeInOut = (k: number) => (k < 0.5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2);
export const easeOut = (k: number) => 1 - (1 - k) ** 3;

/** Runs `step` with 0 to 1 over `ms`. Starting again, or unmounting, stops the last run. */
export function useTween() {
  const frame = useRef(0);
  const stop = useCallback(() => cancelAnimationFrame(frame.current), []);
  const start = useCallback(
    (ms: number, step: (k: number) => void, done?: () => void) => {
      stop();
      let begin: number | null = null;
      const tick = (now: number) => {
        begin ??= now;
        const k = Math.min(1, (now - begin) / ms);
        step(k);
        if (k < 1) frame.current = requestAnimationFrame(tick);
        else done?.();
      };
      frame.current = requestAnimationFrame(tick);
    },
    [stop],
  );
  useEffect(() => stop, [stop]);
  return { start, stop };
}
