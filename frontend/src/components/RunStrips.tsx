import { memo, useMemo, type ReactNode } from "react";

import { formatPace, formatPaceClock } from "../lib/format";
import { currentUnit, heightUnit, paceInUnit, toHeight, toUnit, unitMetres } from "../lib/units";
import { ZONE_LIMITS, type RunSample } from "../lib/runStream";
import { useWidth } from "../lib/useSize";

interface RunStripsProps {
  samples: RunSample[];
  index: number;
  avgPace: number | null;
  showPace: boolean;
  onIndex: (index: number) => void;
  /** A chart drawn above the others, on the same distance axis. */
  lead?: (size: { width: number; pad: number }) => ReactNode;
}

const PAD = 46;

function range(values: number[]): [number, number] {
  const sorted = [...values].sort((a, b) => a - b);
  // Trim the extremes so one GPS glitch cannot flatten the whole line.
  const lo = sorted[Math.floor(sorted.length * 0.01)] ?? 0;
  const hi = sorted[Math.ceil(sorted.length * 0.99) - 1] ?? 1;
  return [lo, hi];
}

interface StripProps {
  title: string;
  note?: string;
  height: number;
  width: number;
  samples: RunSample[];
  read: (s: RunSample) => number | null;
  color: string;
  /** Draw larger values lower down: a smaller pace is faster. */
  invert?: boolean;
  fill?: boolean;
  guides: number[];
  format: (v: number) => string;
  extent: [number, number];
}

const Strip = memo(function Strip(p: StripProps) {
  const total = p.samples.at(-1)?.d || 1;
  const [lo, hi] = p.extent;
  const x = (d: number) => PAD + (d / total) * (p.width - PAD);
  const y = (v: number) => {
    const share = Math.max(-0.04, Math.min(1.04, (v - lo) / (hi - lo || 1)));
    return p.invert ? 6 + share * (p.height - 12) : p.height - 6 - share * (p.height - 12);
  };
  let path = "";
  let pen = false;
  let firstX = PAD;
  let lastX = PAD;
  for (const s of p.samples) {
    const v = p.read(s);
    if (v == null) {
      pen = p.fill ? pen : false;
      continue;
    }
    lastX = x(s.d);
    if (!path) firstX = lastX;
    path += `${pen ? "L" : "M"}${lastX.toFixed(1)} ${y(v).toFixed(1)}`;
    pen = true;
  }
  return (
    <div className="strip">
      <div className="strip-head">
        <h3>{p.title}</h3>
        {p.note ? <span className="soft small num">{p.note}</span> : null}
      </div>
      <svg height={p.height} viewBox={`0 0 ${p.width} ${p.height}`} role="img" aria-label={`${p.title} over distance. ${p.note ?? ""}`}>
        {p.guides
          .filter((g) => g >= lo && g <= hi)
          .map((g) => (
            <g key={g}>
              <line className="grid-line" x1={PAD} x2={p.width} y1={y(g)} y2={y(g)} />
              <text className="axis" x={PAD - 8} y={y(g)} textAnchor="end" dominantBaseline="central">
                {p.format(g)}
              </text>
            </g>
          ))}
        {p.fill ? (
          <path d={`${path}L${lastX} ${p.height}L${firstX} ${p.height}Z`} fill={p.color} opacity={0.35} />
        ) : null}
        <path d={path} fill="none" stroke={p.color} strokeWidth={2} strokeLinejoin="round" />
      </svg>
    </div>
  );
});

function every(lo: number, hi: number, steps: number[]): number[] {
  const step = steps.find((s) => (hi - lo) / s <= 4) ?? steps.at(-1) ?? 1;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(v);
  return out;
}

/** The same, but round in the unit on screen: 8:30 a mile, not 8:27. */
function everyIn(factor: number, lo: number, hi: number, steps: number[]): number[] {
  return every(lo * factor, hi * factor, steps).map((v) => v / factor);
}

const readPace = (s: RunSample) => s.pace;
const readHr = (s: RunSample) => s.hr;
const readAlt = (s: RunSample) => s.altitude;
const plain = (v: number) => String(Math.round(v));
const paceLabel = formatPaceClock;
const heightLabel = (v: number) => String(Math.round(toHeight(v)));

export function RunStrips({ samples, index, avgPace, showPace, onIndex, lead }: RunStripsProps) {
  const { ref, width } = useWidth<HTMLDivElement>(1100);
  const total = samples.at(-1)?.d || 1;

  const strips = useMemo(() => {
    const values = (read: (s: RunSample) => number | null) =>
      samples.map(read).filter((v): v is number => v != null);
    const pace = showPace ? values(readPace) : [];
    const hr = values(readHr);
    const alt = values(readAlt);
    const pr = range(pace);
    const hrr = range(hr);
    const ar = range(alt);
    return {
      pace: pace.length > 1 ? { extent: [pr[0] - 6, pr[1] + 6] as [number, number], guides: everyIn(paceInUnit(1), pr[0], pr[1], [15, 30, 60, 120]) } : null,
      hr: hr.length > 1 ? { extent: [hrr[0] - 4, hrr[1] + 4] as [number, number], guides: [...ZONE_LIMITS] } : null,
      // At least 40 m of height, or a flat run would look like the Alps.
      alt: alt.length > 1 ? { extent: [ar[0] - 4, Math.max(ar[1] + 4, ar[0] + 40)] as [number, number], guides: everyIn(toHeight(1), ar[0], Math.max(ar[1], ar[0] + 40), [20, 50, 100, 200, 500]) } : null,
    };
  }, [samples, showPace]);

  const cursor = PAD + ((samples[index]?.d ?? 0) / total) * (width - PAD);
  const kmStep = [1, 2, 5, 10, 20].find((s) => toUnit(total) / s <= (width < 500 ? 6 : 13)) ?? 50;
  const kms: number[] = [];
  for (let k = kmStep; k * unitMetres() < total; k += kmStep) kms.push(k);

  function pick(clientX: number, el: HTMLElement) {
    const box = el.getBoundingClientRect();
    const d = ((clientX - box.left - PAD) / (box.width - PAD)) * total;
    let lo = 0;
    let hi = samples.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if ((samples[mid]?.d ?? 0) < d) lo = mid + 1;
      else hi = mid;
    }
    onIndex(lo);
  }

  return (
    <div
      className="strips"
      ref={ref}
      onPointerDown={(e) => pick(e.clientX, e.currentTarget)}
      onPointerMove={(e) => {
        if (e.pointerType === "mouse" || e.buttons) pick(e.clientX, e.currentTarget);
      }}
    >
      {lead?.({ width, pad: PAD })}
      {strips.pace ? (
        <Strip title="Pace" note={avgPace ? `average ${formatPace(avgPace)}` : undefined} height={150} width={width} samples={samples} read={readPace} color="var(--mark-run)" invert format={paceLabel} {...strips.pace} />
      ) : null}
      {strips.hr ? (
        <Strip title="Heart rate" note="lines mark the zone limits" height={150} width={width} samples={samples} read={readHr} color="var(--mark-ride)" format={plain} {...strips.hr} />
      ) : null}
      {strips.alt ? (
        <Strip title="Elevation" note={heightUnit() === "m" ? "metres" : "feet"} height={90} width={width} samples={samples} read={readAlt} color="var(--done)" fill format={heightLabel} {...strips.alt} />
      ) : null}
      <svg height={24} viewBox={`0 0 ${width} 24`} aria-hidden="true">
        {kms.map((k) => (
          <text key={k} className="axis" x={PAD + ((k * unitMetres()) / total) * (width - PAD)} y={18} textAnchor="middle">
            {k}
          </text>
        ))}
        <text className="axis" x={0} y={18}>
          {currentUnit()}
        </text>
      </svg>
      <span
        aria-hidden="true"
        style={{
          position: "absolute",
          top: 0,
          bottom: 24,
          left: `${(cursor / width) * 100}%`,
          width: 2,
          marginLeft: -1,
          background: "var(--ink)",
          pointerEvents: "none",
        }}
      />
    </div>
  );
}
