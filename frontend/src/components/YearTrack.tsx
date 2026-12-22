import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";

import { api } from "../api/client";
import type { DaySquare, Heatmap, RidgelineYear } from "../api/types";
import { dayKey, parseDay } from "../lib/dates";
import { formatKmShort, formatTimeSpent } from "../lib/format";
import { arcPath, locate, makeStadium, pointAt, ringPath } from "../lib/stadium";
import { useWidth } from "../lib/useSize";

interface YearTrackProps {
  heatmap: Heatmap;
  /** Years before the selected one, oldest first. Each becomes a lane. */
  laps: RidgelineYear[];
  onYear: (year: number) => void;
}

type Spot = { kind: "day"; index: number } | { kind: "month"; year: number; month: number };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const longDay = new Intl.DateTimeFormat(undefined, { weekday: "long", day: "numeric", month: "long" });
const longMonth = new Intl.DateTimeFormat(undefined, { month: "long" });

/**
 * A year drawn as one lap. Every day is a spike outside the track, as long as
 * the distance covered; every earlier year is a lane inside it, its white line
 * swelling with each month's volume.
 */
export function YearTrack({ heatmap, laps, onYear }: YearTrackProps) {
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
  const longest = Math.max(1, ...days.map((d) => d.distance_m));
  const monthMax = Math.max(1, ...laps.flatMap((l) => l.months));

  const spikes = useMemo(
    () =>
      days.map((day, i) => {
        const t = (i + 0.5) / count;
        const length = day.distance_m > 0 ? 5 + (day.distance_m / longest) * (spikeMax - 5) : 0;
        const a = pointAt(stadium, t, 4);
        const b = pointAt(stadium, t, 4 + length);
        return { day, a, b, length };
      }),
    [days, count, longest, spikeMax, stadium],
  );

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

  useEffect(() => {
    setPinned(null);
    setHover(null);
  }, [year]);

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

  const todayIndex = days.findIndex((d) => d.day === today);

  function step(delta: number) {
    const from = pinned?.kind === "day" ? pinned.index : todayIndex >= 0 ? todayIndex : 0;
    const next = pinned?.kind === "day" ? from + delta : from;
    setPinned({ kind: "day", index: Math.max(0, Math.min(count - 1, next)) });
  }

  const activeIndex = spot?.kind === "day" ? spot.index : -1;
  const reveal = spikeMax + surface;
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
      activeDay.count ? `${formatKmShort(activeDay.distance_m)}, ${formatTimeSpent(activeDay.duration_s)}` : "no activity"
    }`;
  } else {
    label = `${year}: ${formatKmShort(heatmap.total_distance_m)}`;
  }

  return (
    <div
      className="year-track"
      ref={ref}
      style={{ ["--infield-size" as string]: `${valueSize}px` }}
    >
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
          if (e.pointerType !== "mouse" || pinned) return;
          const next = spotAt(e.clientX, e.clientY);
          setHover((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
        }}
        onPointerLeave={() => setHover(null)}
        onClick={(e) => setPinned(spotAt(e.clientX, e.clientY))}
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
        <defs>
          <mask id="lap-mask" maskUnits="userSpaceOnUse" x="0" y="0" width={width} height={height}>
            <path
              key={year}
              className="lap-reveal"
              d={arcPath(stadium, 0, 1, 0)}
              pathLength={1}
              fill="none"
              stroke="#fff"
              strokeWidth={reveal * 2.4}
            />
          </mask>
        </defs>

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

        <g mask="url(#lap-mask)">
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
          {spikes.map(({ day, a, b, length }, i) =>
            day.count > 0 ? (
              length > 0 ? (
                <line
                  key={day.day}
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  stroke={i === activeIndex ? "var(--mark-run)" : "var(--ink)"}
                  strokeWidth={i === activeIndex ? 5 : upright ? 2 : 3}
                  strokeLinecap="round"
                />
              ) : (
                <circle key={day.day} cx={a.x} cy={a.y} r={upright ? 1.5 : 2.2} fill="var(--ink)" />
              )
            ) : null,
          )}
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
          <circle
            cx={spikes[activeIndex].b.x}
            cy={spikes[activeIndex].b.y}
            r={6}
            fill="var(--mark-run)"
          />
        ) : null}

        {todayIndex >= 0 && spikes[todayIndex] ? (
          <circle
            cx={pointAt(stadium, (todayIndex + 0.5) / count, 0).x}
            cy={pointAt(stadium, (todayIndex + 0.5) / count, 0).y}
            r={upright ? 6 : 8}
            fill="var(--mark-run)"
            stroke="var(--track-line)"
            strokeWidth={2.5}
          />
        ) : null}
      </svg>

      <div className="infield">
        {spot?.kind === "month" ? (
          <>
            <p>
              {longMonth.format(new Date(spot.year, spot.month, 1))} {spot.year}
            </p>
            <p className="infield-value num">
              {Math.round(lapOf(spot.year)?.months[spot.month] ?? 0)}
              <small>km</small>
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
              ) : activeDay.distance_m > 0 ? (
                <>
                  {formatKmShort(activeDay.distance_m).replace(" km", "")}
                  <small>km</small>
                </>
              ) : (
                <>
                  {Math.round(activeDay.duration_s / 60)}
                  <small>min</small>
                </>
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
                    ? formatTimeSpent(activeDay.duration_s)
                    : "\u00a0"}
              </p>
            )}
          </>
        ) : (
          <>
            <p>{year}</p>
            <p className="infield-value num">
              {Math.round(heatmap.total_distance_m / 1000).toLocaleString()}
              <small>km</small>
            </p>
            <p>
              {heatmap.total_activities} {heatmap.total_activities === 1 ? "activity" : "activities"}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
