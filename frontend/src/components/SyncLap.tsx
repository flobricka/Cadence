import { useEffect, useMemo, useRef, useState } from "react";

import { easeOut, movesOnRequest } from "../lib/motion";
import { arcPath, makeStadium, pointAt, ringPath } from "../lib/stadium";

const LAP = 1500;
const W = 200;
const H = 96;

/** Runs laps for as long as a sync takes, then finishes the lap and shows what came in. */
export function SyncLap({ busy, count }: { busy: boolean; count: number | null }) {
  const track = useMemo(() => makeStadium(W, H, 14), []);
  const [t, setT] = useState(0);
  const at = useRef(0);

  useEffect(() => {
    if (!movesOnRequest()) return;
    let frame = 0;
    let before: number | null = null;
    if (busy) {
      const tick = (now: number) => {
        at.current += before == null ? 0 : (now - before) / LAP;
        before = now;
        setT(at.current);
        frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    } else if (at.current > 0) {
      const from = at.current;
      const to = Math.ceil(from + 0.15);
      const ms = (to - from) * LAP * 1.3;
      const tick = (now: number) => {
        before ??= now;
        const k = Math.min(1, (now - before) / ms);
        at.current = k < 1 ? from + (to - from) * easeOut(k) : 0;
        setT(at.current);
        if (k < 1) frame = requestAnimationFrame(tick);
      };
      frame = requestAnimationFrame(tick);
    }
    return () => cancelAnimationFrame(frame);
  }, [busy]);

  const dot = pointAt(track, t);
  const lap = t % 1;
  return (
    <div className="sync-lap" aria-hidden="true">
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H}>
        <path d={ringPath(track)} fill="none" stroke="var(--track)" strokeWidth={18} />
        <path d={ringPath(track)} fill="none" stroke="var(--track-line)" strokeWidth={1.5} opacity={0.6} />
        {t > 0 && lap > 0.01 ? (
          <path
            d={arcPath(track, Math.max(0, lap - 0.2), lap)}
            fill="none"
            stroke="var(--mark-run)"
            strokeWidth={6}
            strokeLinecap="round"
          />
        ) : null}
        <circle cx={dot.x} cy={dot.y} r={8} fill="var(--mark-run)" stroke="var(--track-line)" strokeWidth={2.5} />
      </svg>
      <p className="num">
        {busy ? "Asking Garmin" : count != null ? (count === 0 ? "Nothing new" : `${count} new`) : ""}
      </p>
    </div>
  );
}
