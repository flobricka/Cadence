import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import type { DaySquare, Heatmap, RidgelineYear } from "../api/types";
import { dayKey, parseDay } from "../lib/dates";
import { formatClimb, formatDistance, formatTimeSpent } from "../lib/format";
import { againstLastYear, dayValue, lensParts, runningTotal, type Lens } from "../lib/lens";
import { easeInOut, movesByItself, movesOnRequest, useTween } from "../lib/motion";
import { arcPath, locate, makeStadium, pointAt, ringPath } from "../lib/stadium";
import { currentUnit } from "../lib/units";
import { useWidth } from "../lib/useSize";

interface YearTrackProps {
  heatmap: Heatmap;
  /** The year before, to compare the same dates. */
  previous?: Heatmap | null;
  lens?: Lens;
  /** Years before the selected one, oldest first. Each becomes a lane. */
  laps: RidgelineYear[];
  onYear: (year: number) => void;
}

type Spot = { kind: "day"; index: number } | { kind: "month"; year: number; month: number };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longDay = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
const shortDay = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" });
const longMonth = new Intl.DateTimeFormat(undefined, { month: "long" });

/** Days over which a spike grows once the runner has passed it. */
const GROW = 9;

/**
 * A year drawn as one lap. Every day is a spike outside the track, as long as
 * the distance covered; every earlier year is a lane inside it, its white line
 * swelling with each month's volume. The runner stands on today and can be
 * taken back to any earlier day.
 */
export function YearTrack({ heatmap, previous = null, lens = "distance", laps, onYear }: YearTrackProps) {
  const rewindId = useId();
  const { ref, width } = useWidth<HTMLDivElement>(860);
  const [hover, setHover] = useState<Spot | null>(null);
  const [pinned, setPinned] = useState<Spot | null>(null);
  const [linkId, setLinkId] = useState<{ day: string; id: number } | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

  const { year, days } = heatmap;
  const count = days.length;
  const upright = width < 560;
  const height = upright ? Math.round(width * 1.42) : Math.round(Math.min(560, width * 0.58));
  const spikeMax = upright ? 34 : Math.min(74, height * 0.14);
  const stadium = useMemo(
    () => makeStadium(width, height, spikeMax + 10),
    [width, height, spikeMax],
  );
  const laneWidth = laps.length
    ? Math.min(upright ? 9 : 15, (stadium.radius * 0.46) / laps.length)
    : 12;
  const surface = Math.max(1, laps.length) * laneWidth;

  const today = dayKey(new Date());
  const todayIndex = days.findIndex((d) => d.day === today);
  /** Days run so far: up to today this year, all of them in a finished one. */
  const rest = todayIndex >= 0 ? todayIndex + 1 : count;

  // Where the runner is, in days. Null while standing at `rest`.
  const [head, setHead] = useState<number | null>(() => (movesByItself() ? 0 : null));
  const [playing, setPlaying] = useState(false);
  const [dragging, setDragging] = useState(false);
  const lap = useTween();
  const at = head ?? rest;

  useEffect(() => {
    setPinned(null);
    setHover(null);
    if (!movesByItself()) {
      setHead(null);
      return;
    }
    setHead(0);
    setPlaying(true);
    lap.start(
      2600,
      (k) => setHead(easeInOut(k) * rest),
      () => {
        setHead(null);
        setPlaying(false);
      },
    );
    return () => {
      lap.stop();
      setPlaying(false);
    };
  }, [year, rest, lap.start, lap.stop]); // eslint-disable-line react-hooks/exhaustive-deps

  function rewind(to: number) {
    lap.stop();
    setPlaying(false);
    setPinned(null);
    setHover(null);
    const next = Math.max(1, Math.min(rest, to));
    setHead(next === rest ? null : next);
  }

  // Spikes glide to their new length when the lens or the sport changes.
  const target = useMemo(() => {
    const values = days.map((d) => dayValue(d, lens));
    const longest = Math.max(1, ...values);
    return values.map((v) => (v > 0 ? 5 + (v / longest) * (spikeMax - 5) : 0));
  }, [days, lens, spikeMax]);
  const [lengths, setLengths] = useState(target);
  const drawn = useRef({ year, lengths: target });
  const morph = useTween();
  useEffect(() => {
    const from = drawn.current;
    const settle = (next: number[]) => {
      drawn.current = { year, lengths: next };
      setLengths(next);
    };
    if (from.year !== year || from.lengths.length !== target.length || !movesOnRequest()) {
      morph.stop();
      settle(target);
      return;
    }
    if (from.lengths === target) return;
    const start = from.lengths;
    morph.start(520, (k) => {
      const e = easeInOut(k);
      settle(k === 1 ? target : target.map((v, i) => (start[i] ?? 0) + (v - (start[i] ?? 0)) * e));
    });
  }, [target, year, morph.start, morph.stop]); // eslint-disable-line react-hooks/exhaustive-deps

  const monthMax = Math.max(1, ...laps.flatMap((l) => l.months));

  const spikes = useMemo(
    () =>
      days.map((day, i) => {
        const p = pointAt(stadium, (i + 0.5) / count, 4);
        return { day, p };
      }),
    [days, count, stadium],
  );
  const tip = (i: number, grown = 1) => {
    const { p } = spikes[i]!;
    const length = (lengths[i] ?? 0) * grown;
    return { x: p.x + p.nx * length, y: p.y + p.ny * length };
  };

  // Months start at their true day of the year, so lanes and spikes line up.
  const monthEdges = useMemo(() => {
    const edges = MONTHS.map((_, m) => (Date.UTC(year, m, 1) - Date.UTC(year, 0, 1)) / 86_400_000 / count);
    return [...edges, 1];
  }, [year, count]);

  const lanePaths = useMemo(
    () =>
      laps.flatMap((lap, i) => {
        const offset = -(laps.length - i - 0.5) * laneWidth;
        return lap.months.flatMap((km, month) =>
          km > 0
            ? [
                {
                  year: lap.year,
                  month,
                  km,
                  d: arcPath(
                    stadium,
                    (monthEdges[month] ?? 0) + 0.002,
                    (monthEdges[month + 1] ?? 1) - 0.002,
                    offset,
                  ),
                },
              ]
            : [],
        );
      }),
    [laps, laneWidth, stadium, monthEdges],
  );

  const spot = pinned ?? hover;
  const activeDay: DaySquare | null = spot?.kind === "day" ? (days[spot.index] ?? null) : null;

  // A picked day can hold a run; find it so the infield can link to it.
  const pickedDay = pinned?.kind === "day" ? days[pinned.index] : undefined;
  useEffect(() => {
    if (!pickedDay?.count) return;
    let cancelled = false;
    const start = parseDay(pickedDay.day);
    if (!start) return;
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    end.setMilliseconds(-1);
    api
      .listActivities({ date_from: start.toISOString(), date_to: end.toISOString(), page_size: 1 })
      .then((list) => {
        const first = list.items[0];
        if (!cancelled && first) setLinkId({ day: pickedDay.day, id: first.id });
      })
      .catch(() => {
        /* The day stays readable without its link. */
      });
    return () => {
      cancelled = true;
    };
  }, [pickedDay]);

  const spotAt = useCallback(
    (clientX: number, clientY: number): Spot | null => {
      const box = svgRef.current?.getBoundingClientRect();
      if (!box || !box.width) return null;
      const scale = width / box.width;
      const hit = locate(stadium, (clientX - box.left) * scale, (clientY - box.top) * scale);
      if (hit.offset > spikeMax + 24 || hit.offset < -surface - 4) return null;
      if (hit.offset > -1 || laps.length === 0) {
        return { kind: "day", index: Math.min(count - 1, Math.floor(hit.t * count)) };
      }
      const lane = Math.min(laps.length - 1, Math.floor(-hit.offset / laneWidth));
      const lap = laps[laps.length - 1 - lane];
      const month = monthEdges.findIndex((edge, i) => hit.t >= edge && hit.t < (monthEdges[i + 1] ?? 1));
      return lap && month >= 0 ? { kind: "month", year: lap.year, month } : null;
    },
    [stadium, width, spikeMax, surface, laps, laneWidth, monthEdges, count],
  );

  function step(delta: number) {
    const from = pinned?.kind === "day" ? pinned.index : todayIndex >= 0 ? todayIndex : 0;
    const next = pinned?.kind === "day" ? from + delta : from;
    setPinned({ kind: "day", index: Math.max(0, Math.min(count - 1, next)) });
  }

  const activeIndex = spot?.kind === "day" ? spot.index : -1;

  const totals = useMemo(() => runningTotal(days, lens), [days, lens]);
  const headDay = days[Math.max(0, Math.min(count, Math.ceil(at)) - 1)];
  const soFar = totals[Math.max(0, Math.min(count, Math.ceil(at)) - 1)] ?? 0;
  const versus = headDay ? againstLastYear(soFar, headDay.day, previous, lens) : null;
  const headDate = headDay ? parseDay(headDay.day) : null;
  const runnerAt = pointAt(stadium, Math.min(0.9999, Math.max(0, at - 0.5) / count), 0);
  const [value, valueUnit] = lensParts(soFar, lens);

  const lapOf = (y: number) => laps.find((l) => l.year === y);
  const infieldWidth = (upright ? stadium.radius * 2 : stadium.straight + stadium.radius) - surface * 2;
  const infieldSize = Math.max(34, Math.min(112, infieldWidth * (upright ? 0.27 : 0.2)));

  // A picked spot adds a button, so the number gives up the room it needs.
  const infieldRoom = (stadium.radius - surface) * 2 - 128;
  const valueSize = pinned && !upright ? Math.max(40, Math.min(infieldSize, infieldRoom)) : infieldSize;

  let label: string;
  if (activeDay) {
    const date = parseDay(activeDay.day);
    label = `${date ? longDay.format(date) : activeDay.day}: ${
      activeDay.count
        ? [
            formatDistance(activeDay.distance_m),
            formatTimeSpent(activeDay.duration_s),
            ...(lens === "climb" ? [`${formatClimb(activeDay.elevation_m)} up`] : []),
          ].join(", ")
        : "no activity"
    }`;
  } else {
    label = `${year}: ${lensParts(totals.at(-1) ?? 0, lens).join(" ")}`;
  }

  return (
    <div
      className="year-track"
      ref={ref}
      style={{ ["--infield-size" as string]: `${valueSize}px` }}
    >
      <div className="year-oval">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          role="slider"
          tabIndex={0}
          aria-label={`Days of ${year}`}
          aria-valuemin={1}
          aria-valuemax={count}
          aria-valuenow={activeIndex >= 0 ? activeIndex + 1 : Math.max(1, todayIndex + 1)}
          aria-valuetext={label}
          onPointerMove={(e) => {
            if (e.pointerType !== "mouse" || pinned || dragging || playing) return;
            const next = spotAt(e.clientX, e.clientY);
            setHover((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
          }}
          onPointerLeave={() => setHover(null)}
          onClick={(e) => {
            if ((e.target as Element).closest("[data-runner]")) return;
            setPinned(spotAt(e.clientX, e.clientY));
          }}
          onKeyDown={(e) => {
            const move = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: 7, ArrowDown: -7 }[e.key];
            if (move) {
              e.preventDefault();
              step(move);
            } else if (e.key === "Escape") {
              setPinned(null);
            }
          }}
        >
          <path
            d={ringPath(stadium, -surface / 2)}
            fill="none"
            stroke="var(--track)"
            strokeWidth={surface + 4}
          />
          {Array.from({ length: laps.length + 1 }, (_, i) => (
            <path
              key={i}
              d={ringPath(stadium, -i * laneWidth)}
              fill="none"
              stroke="var(--track-line)"
              strokeWidth={i === 0 || i === laps.length ? 2.5 : 0.75}
              opacity={i === 0 || i === laps.length ? 1 : 0.4}
            />
          ))}

          <g>
            {lanePaths.map((lane) => (
              <path
                key={`${lane.year}-${lane.month}`}
                d={lane.d}
                fill="none"
                stroke={
                  spot?.kind === "month" && spot.year === lane.year && spot.month === lane.month
                    ? "var(--target)"
                    : "var(--track-line)"
                }
                strokeWidth={Math.max(0.8, (lane.km / monthMax) * (laneWidth - 2))}
              />
            ))}
            {spikes.map(({ day, p }, i) => {
              if (day.count === 0) return null;
              const passed = at - i;
              // On the opening lap days ahead are still blank; rewound, they stay as a shadow.
              if (passed <= 0 && playing) return null;
              const grown = playing ? Math.min(1, passed / GROW) : 1;
              const opacity = passed <= 0 ? 0.16 : undefined;
              if ((lengths[i] ?? 0) < 1) {
                return <circle key={day.day} cx={p.x} cy={p.y} r={upright ? 1.5 : 2.2} fill="var(--ink)" opacity={opacity} />;
              }
              const end = tip(i, grown);
              return (
                <line
                  key={day.day}
                  x1={p.x}
                  y1={p.y}
                  x2={end.x}
                  y2={end.y}
                  stroke={i === activeIndex ? "var(--mark-run)" : "var(--ink)"}
                  strokeWidth={i === activeIndex ? 5 : upright ? 2 : 3}
                  strokeLinecap="round"
                  opacity={opacity}
                />
              );
            })}
          </g>

          {monthEdges.slice(0, 12).map((edge, m) => {
            const mid = (edge + (monthEdges[m + 1] ?? 1)) / 2;
            const p = pointAt(stadium, mid, -surface - (upright ? 12 : 18));
            return (
              <text
                key={m}
                x={p.x}
                y={p.y}
                fill="var(--ink)"
                fontSize={upright ? 12 : 13}
                textAnchor="middle"
                dominantBaseline="central"
                aria-hidden="true"
              >
                {upright ? MONTHS[m]?.charAt(0) : MONTHS[m]}
              </text>
            );
          })}

          {/* The start and finish line, where one year ends and the next begins. */}
          {(() => {
            const a = pointAt(stadium, 0, 4);
            const b = pointAt(stadium, 0, -surface - 4);
            return <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--target)" strokeWidth={4} />;
          })()}

          {activeIndex >= 0 && spikes[activeIndex] ? (
            <circle cx={tip(activeIndex).x} cy={tip(activeIndex).y} r={6} fill="var(--mark-run)" />
          ) : null}

          <g
            data-runner
            className="year-runner"
            data-dragging={dragging}
            onPointerDown={(e) => {
              if (rest < 2) return;
              e.stopPropagation();
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragging(true);
              rewind(Math.ceil(at));
            }}
            onPointerMove={(e) => {
              if (!dragging) return;
              const box = svgRef.current?.getBoundingClientRect();
              if (!box?.width) return;
              const scale = width / box.width;
              const { t } = locate(stadium, (e.clientX - box.left) * scale, (e.clientY - box.top) * scale);
              const day = Math.ceil(t * count);
              // Crossing the finish line would jump a whole year: stop there instead.
              if (Math.abs(day - at) < count / 2) rewind(day);
              else rewind(at > count / 2 ? rest : 1);
            }}
            onPointerUp={() => setDragging(false)}
            onPointerCancel={() => setDragging(false)}
          >
            <circle cx={runnerAt.x} cy={runnerAt.y} r={24} fill="transparent" />
            <circle
              cx={runnerAt.x}
              cy={runnerAt.y}
              r={(upright ? 7 : 9) + (dragging ? 2 : 0)}
              fill="var(--mark-run)"
              stroke="var(--track-line)"
              strokeWidth={2.5}
            />
          </g>
        </svg>

        <div className="infield">
          {spot?.kind === "month" ? (
            <>
              <p>
                {longMonth.format(new Date(spot.year, spot.month, 1))} {spot.year}
              </p>
              <p className="infield-value num">
                {lensParts((lapOf(spot.year)?.months[spot.month] ?? 0) * 1000, "distance")[0]}
                <small>{currentUnit()}</small>
              </p>
              {pinned ? (
                <button type="button" className="btn" onClick={() => onYear(spot.year)}>
                  Show {spot.year}
                </button>
              ) : (
                <p>&nbsp;</p>
              )}
            </>
          ) : activeDay ? (
            <>
              <p>{longDay.format(parseDay(activeDay.day) ?? new Date())}</p>
              <p className="infield-value num">
                {activeDay.count === 0 ? (
                  "Rest"
                ) : (
                  (() => {
                    // A ride without distance or a run without climb still has its time.
                    const use = dayValue(activeDay, lens) > 0 ? lens : "time";
                    const [n, u] = lensParts(dayValue(activeDay, use), use, 1);
                    return (
                      <>
                        {n}
                        <small>{u}</small>
                      </>
                    );
                  })()
                )}
              </p>
              {pinned && linkId?.day === activeDay.day ? (
                <Link className="btn" to={`/activities/${linkId.id}`}>
                  Open activity
                </Link>
              ) : (
                <p>
                  {activeDay.count === 0
                    ? activeDay.day > today
                      ? "Still to come"
                      : "\u00a0"
                    : activeDay.distance_m > 0
                      ? lens === "distance"
                        ? formatTimeSpent(activeDay.duration_s)
                        : formatDistance(activeDay.distance_m)
                      : "\u00a0"}
                </p>
              )}
            </>
          ) : (
            <>
              <p>{head == null || !headDate ? year : shortDay.format(headDate)}</p>
              <p className="infield-value num">
                {value}
                <small>{valueUnit}</small>
              </p>
              <p>
                {head == null
                  ? `${heatmap.total_activities} ${heatmap.total_activities === 1 ? "activity" : "activities"}`
                  : `so far in ${year}`}
              </p>
            </>
          )}
        </div>
      </div>
      {rest > 1 ? (
        <div className="rewind">
          <label htmlFor={rewindId}>Rewind the year</label>
          <input
            id={rewindId}
            type="range"
            min={1}
            max={rest}
            value={Math.max(1, Math.ceil(at))}
            aria-valuetext={
              headDate ? `${shortDay.format(headDate)}, ${value} ${valueUnit}${versus ? `, ${versus}` : ""}` : undefined
            }
            onChange={(e) => rewind(Number(e.target.value))}
          />
          <p className="num">{versus ? <strong>{versus}</strong> : null}</p>
          {head != null && !playing ? (
            <button type="button" className="linkish" onClick={() => setHead(null)}>
              {todayIndex >= 0 ? "Back to today" : "Whole year"}
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
