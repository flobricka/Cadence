import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { api } from "../api/client";
import type { ActivityDetail } from "../api/types";
import { Choice } from "../components/Choice";
import { Problem, Skeleton } from "../components/Feedback";
import { GapStrip } from "../components/GapStrip";
import { RouteMap } from "../components/RouteMap";
import { RunStrips } from "../components/RunStrips";
import { PauseIcon, PlayIcon } from "../layout/icons";
import { aerobicTeLabel } from "../lib/analytics";
import {
  formatClimb,
  formatDistance,
  formatDistanceExact,
  formatDuration,
  formatPace,
  formatPaceClock,
  formatPaceGap,
  isRun,
  sportLabel,
  stepsPerMinute,
} from "../lib/format";
import { readStream, ZONE_LIMITS, zoneShares, type RunSample } from "../lib/runStream";
import { distanceAt, gapWords } from "../lib/ghost";
import { currentUnit, paceInUnit, toUnit } from "../lib/units";
import { useGhost } from "../lib/useGhost";
import { useLoad } from "../lib/useLoad";

interface SplitRow {
  index: number;
  distance_m: number | null;
  duration_s: number | null;
  pace: number | null;
  hr: number | null;
  climb: number | null;
}

const field = (split: Record<string, unknown>, ...keys: string[]): number | null => {
  for (const key of keys) if (typeof split[key] === "number") return split[key] as number;
  return null;
};

const longDate = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

const ZONES = ["Easy", "Steady", "Moderate", "Hard", "Flat out"];
const zoneFill = (i: number) =>
  `color-mix(in srgb, var(--mark-ride) ${[22, 40, 60, 80, 100][i]}%, var(--ground))`;

/** Mean pace over full kilometres only, weighted by distance. */
function meanPace(rows: SplitRow[]): number | null {
  let time = 0;
  let km = 0;
  for (const r of rows) {
    if (r.pace == null) continue;
    const d = (r.distance_m ?? 1000) / 1000;
    time += r.pace * d;
    km += d;
  }
  return km ? time / km : null;
}

function halvesTitle(rows: SplitRow[]): string {
  const paced = rows.filter((r) => r.pace != null);
  if (paced.length < 4) return "Lap by lap";
  const mid = Math.floor(paced.length / 2);
  const first = meanPace(paced.slice(0, mid));
  const second = meanPace(paced.slice(mid));
  if (first == null || second == null) return "Lap by lap";
  const diff = first - second;
  if (Math.abs(Math.round(paceInUnit(diff))) < 3) return "Even from start to finish";
  const gap = formatPaceGap(Math.abs(diff)).replace(/^\+/, "");
  return diff > 0 ? `Second half ${gap} faster` : `Second half ${gap} slower`;
}

/** Playback, scrubbing and hover all move the same sample index. */
function Replay({ activity, samples }: { activity: ActivityDetail; samples: RunSample[] }) {
  const last = samples.length - 1;
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(false);
  const frame = useRef(0);
  const total = samples[last]?.s || 1;

  useEffect(() => {
    if (!playing) return;
    // A whole activity plays in 15 to 40 seconds, whatever its length.
    const speed = total / Math.min(40, Math.max(15, total / 120));
    let clock = 0;
    let at = 0;
    let before: number | null = null;
    setIndex((i) => {
      at = i >= last ? 0 : i;
      clock = samples[at]?.s ?? 0;
      return at;
    });
    const tick = (now: number) => {
      clock += before == null ? 0 : ((now - before) / 1000) * speed;
      before = now;
      while (at < last && (samples[at + 1]?.s ?? Infinity) <= clock) at += 1;
      setIndex(at);
      if (at >= last) setPlaying(false);
      else frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [playing, samples, last, total]);

  const pick = useCallback((i: number) => {
    setPlaying(false);
    setIndex(i);
  }, []);

  const now = samples[index];
  const steps = stepsPerMinute(activity.sport, now?.cadence);
  const run = isRun(activity.sport);
  const race = useGhost(activity, samples);
  const gap = race.ghost?.gap[index] ?? null;
  const hasRoute = samples.some((s) => s.lat != null);

  return (
    <>
      <section className="field" aria-label="Activity">
        <div className={hasRoute ? "wrap run-hero" : "wrap"}>
          <Summary activity={activity} />
          <RouteMap
            samples={samples}
            index={index}
            playing={playing}
            cadence={steps}
            ghostAt={race.ghost ? distanceAt(race.ghost.marks, now?.s ?? 0) : null}
          />
        </div>
      </section>

      <div className="player">
        <div className="wrap">
          <button type="button" className="btn btn-primary" onClick={() => setPlaying((p) => !p)} aria-label={playing ? "Pause" : "Replay"}>
            {playing ? <PauseIcon /> : <PlayIcon />}
            <span>{playing ? "Pause" : "Replay"}</span>
          </button>
          <div className="readout num">
            <div>
              <b>{toUnit(now?.d ?? 0).toFixed(2)}</b>
              <span>{currentUnit()}</span>
            </div>
            <div>
              <b>{formatDuration(now?.s)}</b>
              <span>elapsed</span>
            </div>
            {now?.pace != null ? (
              <div>
                <b>{formatPaceClock(now.pace)}</b>
                <span>per {currentUnit()}</span>
              </div>
            ) : null}
            {now?.hr != null ? (
              <div>
                <b>{Math.round(now.hr)}</b>
                <span>bpm</span>
              </div>
            ) : null}
            {steps != null ? (
              <div>
                <b>{steps}</b>
                <span>{run ? "Steps a minute" : "rpm"}</span>
              </div>
            ) : null}
          </div>
          {race.options.length > 1 ? (
            <div className="race-pick">
              <span aria-hidden="true">Race against</span>
              <Choice label="Race against" options={race.options} value={race.picked} onChange={race.pick} />
              <b className="num" data-lead={gap == null ? undefined : gap >= 0}>
                {race.waiting ? "Loading…" : race.ghost ? gapWords(gap) : (race.error ?? "")}
              </b>
            </div>
          ) : null}
          <input
            type="range"
            className="scrub"
            min={0}
            max={last}
            value={index}
            onChange={(e) => pick(Number(e.target.value))}
            aria-label="Point in the activity"
            aria-valuetext={[formatDistanceExact(now?.d ?? 0), formatDuration(now?.s), race.ghost ? gapWords(gap) : ""]
              .filter(Boolean)
              .join(", ")}
          />
        </div>
      </div>

      <section className="wrap" style={{ paddingTop: 36 }} aria-label="Charts">
        <RunStrips
          samples={samples}
          index={index}
          avgPace={activity.avg_pace_s_per_km}
          showPace
          onIndex={pick}
          lead={({ width, pad }) =>
            race.ghost ? (
              <GapStrip samples={samples} gap={race.ghost.gap} name={race.ghost.name} index={index} width={width} pad={pad} />
            ) : null
          }
        />
      </section>
    </>
  );
}

function Summary({ activity: a }: { activity: ActivityDetail }) {
  const steps = stepsPerMinute(a.sport, a.avg_cadence);
  const te = aerobicTeLabel(a.raw_summary);
  const facts: Array<[string, string]> = [];
  if (a.distance_m) facts.push(["Distance", formatDistanceExact(a.distance_m)]);
  facts.push(["Time", formatDuration(a.duration_s)]);
  if (a.avg_pace_s_per_km) facts.push(["Average pace", formatPace(a.avg_pace_s_per_km)]);
  if (a.avg_hr != null) {
    facts.push([
      a.max_hr != null ? "Average / max bpm" : "Average bpm",
      `${Math.round(a.avg_hr)}${a.max_hr != null ? ` / ${Math.round(a.max_hr)}` : ""}`,
    ]);
  }
  if (a.elevation_gain_m != null) facts.push(["Climb", formatClimb(a.elevation_gain_m)]);
  if (steps != null) facts.push([isRun(a.sport) ? "Steps a minute" : "Cadence", String(steps)]);
  if (te !== "—") facts.push(["Aerobic training effect", te]);
  if (a.calories != null && facts.length % 2 === 1) facts.push(["Calories", String(Math.round(a.calories))]);

  return (
    <div>
      <Link className="back" to="/activities">
        All activities
      </Link>
      <h1>{a.title ?? sportLabel(a.sport)}</h1>
      <p className="lede">
        {sportLabel(a.sport)}, {longDate.format(new Date(a.start_time))}
      </p>
      <dl className="facts">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="big">{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function ActivityDetailPage() {
  const activityId = Number(useParams().id);
  const load = useCallback(
    () =>
      Number.isFinite(activityId)
        ? api.getActivity(activityId)
        : Promise.reject(new Error("That activity does not exist.")),
    [activityId],
  );
  const { data: activity, error, reload } = useLoad(load, "Could not load this activity.");

  const samples = useMemo(
    () => (activity ? readStream(activity.stream, activity) : []),
    [activity],
  );
  const zones = useMemo(() => zoneShares(activity?.stream?.series?.hr ?? []), [activity]);
  const splits: SplitRow[] = useMemo(
    () =>
      (activity?.stream?.splits ?? []).map((split, i) => ({
        index: i + 1,
        distance_m: field(split, "distance_m"),
        duration_s: field(split, "duration_s"),
        pace: field(split, "pace_s_per_km"),
        hr: field(split, "avg_hr"),
        climb: field(split, "elevation_gain_m", "elevation_m"),
      })),
    [activity],
  );

  if (!activity) {
    return (
      <>
        <section className="field" aria-label="Activity" aria-busy={!error}>
          <div className="wrap" style={{ minHeight: 300 }}>
            <Link className="back" to="/activities">
              All activities
            </Link>
            {error ? (
              <h1>Activity not available</h1>
            ) : (
              <div aria-hidden="true">
                <Skeleton shape="text" height="2.5rem" width="55%" />
                <Skeleton shape="text" height="1.25rem" width="30%" style={{ marginTop: 12 }} />
                <div className="facts" style={{ marginTop: 32 }}>
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i}>
                      <Skeleton shape="text" height="0.9rem" width="4em" />
                      <Skeleton shape="text" height="2rem" width="5em" style={{ marginTop: 6 }} />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
        {error ? (
          <div className="wrap">
            <Problem message={error} onRetry={reload} />
          </div>
        ) : null}
      </>
    );
  }

  const average = meanPace(splits);
  const maxDiff = Math.max(
    5,
    ...splits.map((s) => (s.pace != null && average != null ? Math.abs(s.pace - average) : 0)),
  );
  const paced = splits.filter((s) => s.pace != null && (s.distance_m ?? 1000) >= 400);
  const fastest = paced.length > 1 ? paced.reduce((a, b) => (a.pace! <= b.pace! ? a : b)) : null;
  const top = zones ? zones.indexOf(Math.max(...zones)) : 0;

  return (
    <>
      {samples.length > 1 ? (
        <Replay key={activity.id} activity={activity} samples={samples} />
      ) : (
        <section className="field" aria-label="Activity">
          <div className="wrap">
            <Summary activity={activity} />
          </div>
        </section>
      )}

      <div className="wrap">
        {zones ? (
          <section className="band" aria-label="Heart rate zones">
            <h2>
              {Math.round((zones[top] ?? 0) * 100)}% of the time in zone {top + 1}
            </h2>
            <div className="zones" aria-hidden="true">
              {zones.map((z, i) =>
                z > 0.002 ? <i key={i} style={{ flex: z, background: zoneFill(i) }} /> : null,
              )}
            </div>
            <ul className="zone-list num">
              {zones.map((z, i) => (
                <li key={i} style={{ ["--zone" as string]: zoneFill(i) }}>
                  <strong>
                    <span className="hide-s">Zone </span>
                    <span className="only-s">Z</span>
                    {i + 1}
                  </strong>
                  <div>{Math.round(z * 100)}%</div>
                  <div className="soft small hide-s">
                    {ZONES[i]},{" "}
                    {i === 0
                      ? `under ${ZONE_LIMITS[0]}`
                      : i === 4
                        ? `${ZONE_LIMITS[3]} and up`
                        : `${ZONE_LIMITS[i - 1]} to ${(ZONE_LIMITS[i] ?? 0) - 1}`}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {splits.length > 0 ? (
          <section className="band" aria-label="Splits">
            <div className="band-head">
              <div>
                <h2>{halvesTitle(splits)}</h2>
                <p className="soft num">
                  Bars show each lap against the average of {formatPace(average)}.
                  {fastest ? ` Quickest: lap ${fastest.index}, ${formatPace(fastest.pace)}.` : ""}
                </p>
              </div>
              <div className="legend">
                <span>
                  <i style={{ background: "var(--mark-ride)" }} />
                  Slower
                </span>
                <span>
                  <i style={{ background: "var(--mark-run)" }} />
                  Faster
                </span>
              </div>
            </div>
            <table className="data">
              <thead>
                <tr>
                  <th scope="col">Lap</th>
                  <th scope="col" className="hide-s">
                    Distance
                  </th>
                  <th scope="col">Pace</th>
                  <th scope="col">Against average</th>
                  <th scope="col" className="right">
                    Heart rate
                  </th>
                  <th scope="col" className="right hide-s">
                    Climb
                  </th>
                </tr>
              </thead>
              <tbody>
                {splits.map((split) => {
                  const diff = split.pace != null && average != null ? average - split.pace : 0;
                  const w = (Math.abs(diff) / maxDiff) * 50;
                  return (
                    <tr key={split.index}>
                      <th scope="row">{split.index}</th>
                      <td className="hide-s">{formatDistance(split.distance_m)}</td>
                      <td>
                        <strong>{formatPace(split.pace)}</strong>
                      </td>
                      <td>
                        <div className="diverge">
                          <i
                            style={{
                              left: diff > 0 ? "50%" : `${50 - w}%`,
                              width: `${w}%`,
                              background: diff > 0 ? "var(--mark-run)" : "var(--mark-ride)",
                              borderRadius: diff > 0 ? "0 3px 3px 0" : "3px 0 0 3px",
                            }}
                          />
                          <span className="sr-only">
                            {Math.abs(Math.round(diff))} seconds {diff > 0 ? "faster" : "slower"}
                          </span>
                        </div>
                      </td>
                      <td className="right">{split.hr != null ? Math.round(split.hr) : "—"}</td>
                      <td className="right hide-s">
                        {formatClimb(split.climb)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        ) : null}

        {samples.length < 2 && splits.length === 0 && isRun(activity.sport) ? (
          <section className="band">
            <div className="empty">
              <h3>No recording for this one</h3>
              <p>Add its FIT file to see the route, pace, heart rate and splits.</p>
              <Link className="btn" to="/sync">
                Add a FIT file
              </Link>
            </div>
          </section>
        ) : null}
      </div>
    </>
  );
}
