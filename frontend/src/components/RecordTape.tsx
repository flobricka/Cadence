import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import type { InterfaceSettings } from "../api/types";
import { formatDuration } from "../lib/format";
import { easeInOut, easeOut, movesByItself, useTween } from "../lib/motion";
import { brokenRecords, currentBests, sameBests, type BrokenRecord } from "../lib/records";
import { useSettings } from "../lib/settings";

const MS = 4200;
/** Share of the animation spent running up to the tape. */
const RUN_UP = 0.36;
const LINE = 716;

function spokenGap(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  const parts = [m ? `${m} ${m === 1 ? "minute" : "minutes"}` : "", s ? `${s} ${s === 1 ? "second" : "seconds"}` : ""];
  return parts.filter(Boolean).join(" ");
}

function tapePaths(k: number) {
  const run = Math.min(1, k / RUN_UP);
  const after = Math.max(0, (k - RUN_UP) / (1 - RUN_UP));
  const x = run < 1 ? 190 + run * 520 : 710 + easeOut(Math.min(1, after * 1.4)) * 130;
  if (after === 0) {
    const bow = LINE + Math.max(0, x - 690);
    return { x, a: `M${LINE} 0Q${bow} 60 ${bow} 95`, b: `M${LINE} 190Q${bow} 130 ${bow} 95` };
  }
  const o = easeOut(Math.min(1, after * 1.5));
  const w = Math.sin(after * 26) * 12 * (1 - after);
  return {
    x,
    a: `M${LINE} 0Q${LINE + o * 70} ${50 - o * 20 + w} ${LINE + o * 150 + w} ${95 - o * 62}`,
    b: `M${LINE} 190Q${LINE + o * 70} ${140 + o * 20 - w} ${LINE + o * 135 - w} ${95 + o * 66}`,
  };
}

function Celebration({ records, onClose }: { records: BrokenRecord[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const moving = movesByItself();
  const [k, setK] = useState(moving ? 0 : 1);
  const [index, setIndex] = useState(0);
  const { start } = useTween();
  const record = records[index]!;

  useEffect(() => {
    const el = dialog.current;
    if (el && !el.open) el.showModal?.();
  }, []);

  useEffect(() => {
    if (moving) start(MS, setK);
  }, [index, moving, start]);

  const { x, a, b } = tapePaths(k);
  const crossed = k > RUN_UP;
  const rolled = easeInOut(Math.min(1, Math.max(0, (k - RUN_UP) / (1 - RUN_UP)) * 1.7));
  const time = record.before - (record.before - record.now) * rolled;
  const left = time - record.goal;
  const name = record.label === "Half Marathon" ? "half marathon" : record.label;
  const last = index === records.length - 1;

  return (
    <dialog className="tape" ref={dialog} aria-labelledby="tape-title" onClose={onClose}>
      {moving && crossed ? (
        <div className="confetti" aria-hidden="true">
          {Array.from({ length: 26 }, (_, i) => (
            <i
              key={i}
              style={{
                left: `${((i * 61) % 97) + 1}%`,
                background: ["var(--sun)", "var(--sky)", "var(--lawn)", "var(--mark-run)"][i % 4],
                animationDelay: `${((i * 37) % 90) / 100}s`,
                animationDuration: `${1.5 + ((i * 13) % 10) / 10}s`,
              }}
            />
          ))}
        </div>
      ) : null}
      <h2 id="tape-title">A new {name} best</h2>
      <p>{spokenGap(record.before - record.now)} quicker than before.</p>
      <div className="tape-lane" aria-hidden="true">
        <svg viewBox="0 0 960 190" preserveAspectRatio="xMaxYMid slice">
          <text x="250" y="96" fontSize="104" fontWeight="700" dominantBaseline="central" fill="var(--on-track)">
            {record.label === "Half Marathon" ? "Half" : record.label}
          </text>
          {[0, 1].flatMap((c) =>
            Array.from({ length: 19 }, (_, r) => (
              <rect key={`${c}${r}`} x={LINE + 4 + c * 10} y={r * 10} width={10} height={10} fill={(r + c) % 2 ? "var(--track-line)" : "var(--track)"} />
            )),
          )}
          <path d={a} className="tape-ribbon" />
          <path d={b} className="tape-ribbon" />
          <circle cx={x} cy={95} r={19} fill="var(--mark-run)" stroke="var(--track-line)" strokeWidth={5} />
        </svg>
      </div>
      <p className="tape-time num">
        <span aria-hidden="true">{formatDuration(time)}</span>
        <span className="sr-only">{formatDuration(record.now)}</span>
      </p>
      <p className="soft num">
        {left > 0
          ? `Goal ${formatDuration(record.goal)}, ${formatDuration(record.now - record.goal)} to find`
          : `That beats your goal of ${formatDuration(record.goal)}.`}
      </p>
      <div className="btn-row">
        {last ? (
          <button type="button" className="btn btn-primary" autoFocus onClick={() => dialog.current?.close()}>
            Done
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            autoFocus
            onClick={() => {
              setK(moving ? 0 : 1);
              setIndex(index + 1);
            }}
          >
            Next record
          </button>
        )}
        {record.activityId != null ? (
          <Link className="btn" to={`/activities/${record.activityId}`} onClick={() => dialog.current?.close()}>
            Open the run
          </Link>
        ) : null}
      </div>
    </dialog>
  );
}

/** Watches for new personal bests and breaks the tape once for each. */
export function RecordTape() {
  const { settings, ready, save } = useSettings();
  const [records, setRecords] = useState<BrokenRecord[]>([]);
  const next = useRef<InterfaceSettings["seen_bests"]>(null);
  const seen = useRef(settings.interface.seen_bests);
  seen.current = settings.interface.seen_bests;

  const remember = useCallback(() => {
    const bests = next.current;
    if (!bests) return;
    save({ interface: { seen_bests: bests } }).catch(() => {
      /* It will simply be offered again next time. */
    });
  }, [save]);

  useEffect(() => {
    if (!ready) return;
    let cancelled = false;
    const look = () => {
      api
        .getPRs()
        .then((report) => {
          if (cancelled) return;
          const now = currentBests(report.efforts);
          const before = seen.current;
          next.current = now;
          const broken = before ? brokenRecords(before, report.efforts) : [];
          if (broken.length) setRecords(broken);
          else if (!before || !sameBests(before, now)) remember();
        })
        .catch(() => {
          /* Celebrating can wait. */
        });
    };
    look();
    window.addEventListener("cadence:sync", look);
    return () => {
      cancelled = true;
      window.removeEventListener("cadence:sync", look);
    };
  }, [ready, remember]);

  if (!records.length) return null;
  return (
    <Celebration
      records={records}
      onClose={() => {
        setRecords([]);
        remember();
      }}
    />
  );
}
