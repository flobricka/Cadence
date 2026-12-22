import { useEffect, useRef, useState } from "react";

import type { Effort } from "../api/types";
import { formatDuration } from "../lib/format";
import { lanePositions, laneWindow, markStep } from "../lib/raceLanes";
import { prefersReducedMotion } from "../lib/useSize";

const RACE_MS = 6500;

const metres = (m: number) => `${Math.round(m).toLocaleString()} m`;

/**
 * The end of each race at even pace, frozen when the goal time crosses the
 * line. The distance between the two runners is the work left to do.
 */
export function RaceLanes({ efforts, runId }: { efforts: Effort[]; runId: number }) {
  const [progress, setProgress] = useState(1);
  const frame = useRef(0);

  useEffect(() => {
    if (runId === 0 || prefersReducedMotion()) return;
    const begin = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - begin) / RACE_MS);
      setProgress(p);
      if (p < 1) frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [runId]);

  const span = laneWindow(efforts);

  return (
    <div className="lanes">
      {efforts.map((effort) => {
        const name = effort.label === "Half Marathon" ? "Half" : effort.label;
        const distance = effort.distance_m ?? 0;
        const target = effort.target_time_s;
        const best = effort.best_time_s;
        const pos = lanePositions(best, target, span, progress);
        const step = markStep(distance * span);
        const marks: number[] = [];
        for (let m = step; m < distance * span * 0.97; m += step) marks.push(m);
        const left = (f: number) => `calc((100% - var(--tail)) * ${f.toFixed(4)})`;
        const behind = best && target ? distance * (1 - target / best) : null;
        const done = progress >= 1;

        return (
          <div className="lane" key={effort.label}>
            <div className="wrap lane-inner-wrap">
              <div className="lane-inner">
                <div className="lane-name">{name}</div>
                <div className="lane-run">
                  {marks.map((m) => (
                    <span className="lane-mark num" key={m} style={{ left: left(1 - m / (distance * span)) }}>
                      {metres(m)}
                    </span>
                  ))}
                  <span className="lane-finish" aria-hidden="true" style={{ left: left(1) }} />
                  {pos.you != null && pos.target > pos.you ? (
                    <span
                      className="lane-gap"
                      style={{
                        left: left(Math.max(0, pos.you)),
                        width: `calc((100% - var(--tail)) * ${(pos.target - Math.max(0, pos.you)).toFixed(4)})`,
                      }}
                    />
                  ) : null}
                  <span className="runner" data-who="target" style={{ left: left(pos.target) }}>
                    <b className="num">{formatDuration(target)}</b>
                  </span>
                  {pos.you != null && pos.you >= 0 ? (
                    <span className="runner" data-who="you" style={{ left: left(pos.you) }}>
                      <b className="num">You, {formatDuration(best)}</b>
                    </span>
                  ) : null}
                  <div className="lane-result num">
                    {!done && target != null ? (
                      <strong className="lane-big">{formatDuration(target * pos.clock)}</strong>
                    ) : behind == null ? (
                      <span>No time yet</span>
                    ) : behind <= 0 ? (
                      <strong className="lane-big">Goal beaten</strong>
                    ) : (
                      <>
                        <strong className="lane-big">{metres(behind)}</strong>
                        <span>behind</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
