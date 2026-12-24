import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { ApiError, api } from "../api/client";
import type {
  AiProposal,
  GarminPushConnectionStatus,
  TrainingPlan,
  TrainingPlanSession,
} from "../api/types";
import { Problem, Toast, type ToastMessage } from "../components/Feedback";
import { GarminPushButton } from "../components/GarminPushButton";
import { CheckIcon } from "../layout/icons";
import { addDays, dayKey, parseDay, startOfWeek } from "../lib/dates";
import { dayName, formatDate, formatDuration, formatKmShort, formatPace } from "../lib/format";
import { pushStateForSession } from "../lib/garminPush";
import { planPosition, sessionDate, type PlanPosition } from "../lib/planCalendar";
import { sortPlanSessions } from "../lib/planSessions";
import { useLoad } from "../lib/useLoad";

const ROAD = [
  { name: "Base", goal: "Aerobic volume and easy consistency.", week: "Four or five easy runs and one long run, in Z2.", race: null },
  { name: "5K block", goal: "Speed endurance for a sub-19.", week: "Intervals and tempo in Z3–Z5, long run held.", race: "5K tune-up, if one fits" },
  { name: "10K block", goal: "Threshold work for a sub-40.", week: "Cruise intervals in Z3–Z4, steady long run.", race: "10K tune-up, if one fits" },
  { name: "Half marathon block", goal: "Holding pace for a sub-1:30.", week: "Progressions in Z2–Z3, long runs with a pace finish.", race: "Goal half marathon" },
] as const;

const DIFF_FIELDS: Array<{ key: string; label: string }> = [
  { key: "focus", label: "Session" },
  { key: "planned_distance_m", label: "Distance" },
  { key: "planned_duration_s", label: "Time" },
  { key: "zones", label: "Zones" },
  { key: "target_pace_s_per_km", label: "Pace" },
  { key: "day_of_week", label: "Day" },
  { key: "scheduled_date", label: "Date" },
  { key: "notes", label: "Notes" },
];

const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

function formatDiffValue(key: string, value: unknown): string {
  if (value == null || value === "") return "none";
  if (typeof value === "number") {
    if (key === "planned_distance_m") return formatKmShort(value);
    if (key === "planned_duration_s") return formatDuration(value);
    if (key === "day_of_week") return dayName(value);
    if (key === "target_pace_s_per_km") return formatPace(value);
  }
  return String(value);
}

interface Week {
  number: number;
  planned: number;
  completed: number;
  sessions: TrainingPlanSession[];
}

function groupWeeks(plan: TrainingPlan): Week[] {
  const weeks = new Map<number, Week>();
  for (const s of sortPlanSessions(plan.sessions)) {
    const week = weeks.get(s.week_number) ?? {
      number: s.week_number,
      planned: 0,
      completed: 0,
      sessions: [],
    };
    week.sessions.push(s);
    week.planned += s.planned_distance_m ?? 0;
    if (s.completed_activity_id != null) week.completed += s.planned_distance_m ?? 0;
    weeks.set(s.week_number, week);
  }
  return [...weeks.values()];
}

function Ramp({ weeks, position }: { weeks: Week[]; position: PlanPosition }) {
  const max = Math.max(1, ...weeks.map((w) => w.planned));
  return (
    <div className="ramp" role="img" aria-label={`Planned distance by week: ${weeks.map((w) => `week ${w.number}, ${formatKmShort(w.planned)}`).join("; ")}`}>
      {weeks.map((w) => {
        const height = Math.max(4, (w.planned / max) * 82);
        const now = position.phase === "active" && w.number === position.week;
        return (
          <div className="ramp-week" key={w.number} data-now={now}>
            <div className="ramp-slot">
              <b className="num" style={{ bottom: `calc(${height}% + 4px)` }}>
                {formatKmShort(w.planned)}
              </b>
              <div style={{ height: `${height}%` }}>
                <i style={{ height: `${w.planned ? (w.completed / w.planned) * 100 : 0}%` }} />
              </div>
            </div>
            <span>
              {weeks.length > 8 ? w.number : `Week ${w.number}`}
              {now ? <small>, this week</small> : null}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function Calendar({
  plan,
  weeks,
  position,
  pushConnected,
  busySessionId,
  busyWeek,
  sessionErrors,
  onPushSession,
  onPushWeek,
}: {
  plan: TrainingPlan;
  weeks: Week[];
  position: PlanPosition;
  pushConnected: boolean;
  busySessionId: number | null;
  busyWeek: number | null;
  sessionErrors: Record<number, string>;
  onPushSession: (sessionId: number) => void;
  onPushWeek: (weekNumber: number) => void;
}) {
  const start = parseDay(plan.start_date);
  const today = dayKey(new Date());
  const loose = weeks.some((w) => w.sessions.some((s) => s.day_of_week == null));
  const columns = [1, 2, 3, 4, 5, 6, 7, ...(loose ? [null] : [])];

  return (
    <>
      {!pushConnected ? (
        <p className="garmin-push-banner soft">
          <Link to="/sync">Connect Garmin Workout Push in Sync &amp; settings</Link>
          {" to send workouts."}
        </p>
      ) : null}
      <table className="calendar">
        <caption className="sr-only">{plan.name}, sessions by week and day</caption>
        <colgroup>
          <col className="week-col" />
          {columns.map((d) => (
            <col key={d ?? "any"} />
          ))}
        </colgroup>
        <thead>
          <tr>
            <th scope="col">
              <span className="sr-only">Week</span>
            </th>
            {columns.map((d) => (
              <th scope="col" key={d ?? "any"}>
                {d ? dayName(d) : "Any day"}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => {
            const monday = start ? addDays(startOfWeek(start), (week.number - 1) * 7) : null;
            const weekBusy = busyWeek === week.number;
            const weekState = !pushConnected
              ? "disabled"
              : weekBusy
                ? "sending"
                : "ready";
            return (
              <tr key={week.number}>
                <th scope="row">
                  <div className="week-head">
                    <div>
                      Week {week.number}
                      <small className="num">{formatKmShort(week.planned)}</small>
                      {position.phase === "active" && week.number === position.week ? (
                        <small>
                          <strong>This week</strong>
                        </small>
                      ) : null}
                    </div>
                    <GarminPushButton
                      state={weekState}
                      labelReady="Send week"
                      onClick={() => onPushWeek(week.number)}
                      className="week-push"
                    />
                  </div>
                </th>
                {columns.map((d) => {
                  const sessions = week.sessions.filter((s) => s.day_of_week === d);
                  const date = monday && d ? addDays(monday, d - 1) : null;
                  const isToday = date != null && dayKey(date) === today;
                  const stamp = date ? `${isToday ? "Today, " : ""}${shortDate.format(date)}` : null;
                  if (!sessions.length) {
                    return (
                      <td key={d ?? "any"} data-state="rest" data-today={isToday}>
                        {isToday ? <small>Today, rest</small> : null}
                      </td>
                    );
                  }
                  const done = sessions.every((s) => s.completed_activity_id != null);
                  const past = date != null && dayKey(date) < today;
                  return (
                    <td
                      key={d ?? "any"}
                      data-state={done ? "done" : past ? "missed" : "planned"}
                      data-today={isToday}
                    >
                      {stamp ? <small className="num">{stamp}</small> : null}
                      {sessions.map((s) => (
                        <Session
                          key={s.id}
                          session={s}
                          past={past}
                          pushConnected={pushConnected}
                          busy={busySessionId === s.id || weekBusy}
                          localError={sessionErrors[s.id]}
                          onPush={() => onPushSession(s.id)}
                        />
                      ))}
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="sr-only" aria-live="polite" id="garmin-push-live" />
    </>
  );
}

function Session({
  session: s,
  past,
  pushConnected,
  busy,
  localError,
  onPush,
}: {
  session: TrainingPlanSession;
  past: boolean;
  pushConnected: boolean;
  busy: boolean;
  localError?: string;
  onPush: () => void;
}) {
  const pushState = pushStateForSession(s, {
    connected: pushConnected,
    busy,
    localError,
  });
  const errorText = localError || s.garmin_push_error || null;

  return (
    <>
      <span className="session-km num">
        {s.planned_distance_m != null
          ? formatKmShort(s.planned_distance_m)
          : formatDuration(s.planned_duration_s)}
      </span>
      <span className="session-focus" title={s.notes ?? undefined}>
        {s.focus ?? "Session"}
      </span>
      <span className="session-foot">
        {s.completed_activity_id != null ? (
          <Link className="state" data-tone="good" to={`/activities/${s.completed_activity_id}`}>
            <CheckIcon />
            Done
          </Link>
        ) : past ? (
          <span className="soft">Not run</span>
        ) : (
          <span className="soft">{s.zones}</span>
        )}
        <GarminPushButton
          state={pushState}
          labelReady="Send to Garmin"
          pushedAt={s.garmin_pushed_at}
          errorReason={errorText}
          onClick={onPush}
        />
      </span>
      {pushState === "error" && errorText ? (
        <p className="garmin-push-error soft" role="status">
          {errorText}
        </p>
      ) : null}
    </>
  );
}

function sessionName(plan: TrainingPlan | null, id: number): string {
  const s = plan?.sessions.find((x) => x.id === id);
  if (!plan || !s) return "Session";
  const date = sessionDate(plan, s);
  return `Week ${s.week_number}, ${date ? `${dayName(s.day_of_week)} ${shortDate.format(date)}` : dayName(s.day_of_week)}`;
}

function Suggestion({
  proposal: p,
  plan,
  busy,
  working,
  onAccept,
  onReject,
}: {
  proposal: AiProposal;
  plan: TrainingPlan | null;
  busy: boolean;
  working: boolean;
  onAccept: () => void;
  onReject: () => void;
}) {
  return (
    <article className="suggestion">
      <div>
        <h3>{p.title}</h3>
        <p>{p.reason}</p>
        {p.evidence.length ? (
          <div className="signals" role="group" aria-label="Evidence">
            {p.evidence.map((e, i) => (
              <div key={i} title={e.detail ?? undefined}>
                {e.value != null ? <b className="num">{e.detail && typeof e.value === "number" ? e.detail : String(e.value)}</b> : null}
                <span className="small">{e.label}</span>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <div className="changes">
        {p.proposed_changes.length === 0 ? <p className="soft">Advice only, no session changes.</p> : null}
        {p.proposed_changes.map((change) => {
          const rows = DIFF_FIELDS.filter(
            ({ key }) =>
              (change.before[key] !== undefined || change.after[key] !== undefined) &&
              change.before[key] !== change.after[key],
          );
          return (
            <div key={change.session_id}>
              <strong>{sessionName(plan, change.session_id)}</strong>
              <ul className="change-list num">
                {rows.map(({ key, label }) => (
                  <li key={key}>
                    <span className="soft">{label}</span>
                    <del>{formatDiffValue(key, change.before[key])}</del>
                    <ins>{formatDiffValue(key, change.after[key])}</ins>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      <div className="btn-row">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={onAccept}>
          {working ? "Working…" : "Accept"}
        </button>
        <button type="button" className="btn" disabled={busy} onClick={onReject}>
          Reject
        </button>
      </div>
    </article>
  );
}

export function TrainingPlanPage() {
  const loadPlans = useCallback(() => api.listTrainingPlans(), []);
  const loadProposals = useCallback(() => api.listProposals(), []);
  const plans = useLoad(loadPlans, "Could not load your plan.");
  const proposals = useLoad(loadProposals, "Could not load coaching suggestions.");
  const [actingId, setActingId] = useState<number | null>(null);
  const [generating, setGenerating] = useState(false);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [pushStatus, setPushStatus] = useState<GarminPushConnectionStatus | null>(null);
  const [busySessionId, setBusySessionId] = useState<number | null>(null);
  const [busyWeek, setBusyWeek] = useState<number | null>(null);
  const [sessionErrors, setSessionErrors] = useState<Record<number, string>>({});
  const closeToast = useCallback(() => setToast(null), []);

  useEffect(() => {
    let cancelled = false;
    void api
      .garminPushStatus()
      .then((status) => {
        if (!cancelled) setPushStatus(status);
      })
      .catch(() => {
        if (!cancelled) {
          setPushStatus({
            status: "disconnected",
            source: null,
            expires_at: null,
            updated_at: null,
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const items = plans.data?.items;
  const active = useMemo(
    () => items?.find((p) => p.status === "active") ?? items?.[0] ?? null,
    [items],
  );
  const weeks = useMemo(() => (active ? groupWeeks(active) : []), [active]);
  const position = useMemo(() => (active ? planPosition(active) : null), [active]);
  const pending = (proposals.data?.items ?? []).filter((p) => p.status === "pending");
  const accepted = (proposals.data?.items ?? []).filter((p) => p.status === "accepted");
  const pushConnected = pushStatus?.status === "connected";

  function announce(text: string) {
    const live = document.getElementById("garmin-push-live");
    if (live) live.textContent = text;
  }

  async function onPushSession(sessionId: number) {
    setBusySessionId(sessionId);
    setSessionErrors((prev) => {
      const next = { ...prev };
      delete next[sessionId];
      return next;
    });
    try {
      const result = await api.pushSessionToGarmin(sessionId);
      plans.reload();
      if (result.ok) {
        const msg = result.detail ?? "Sent to Garmin.";
        setToast({ text: msg, tone: "good" });
        announce(msg);
      } else {
        const err = result.error ?? "Push failed";
        setSessionErrors((prev) => ({ ...prev, [sessionId]: err }));
        setToast({ text: err, tone: "bad" });
        announce(err);
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Could not send to Garmin.";
      setSessionErrors((prev) => ({ ...prev, [sessionId]: msg }));
      setToast({ text: msg, tone: "bad" });
      announce(msg);
    } finally {
      setBusySessionId(null);
    }
  }

  async function onPushWeek(weekNumber: number) {
    if (!active) return;
    setBusyWeek(weekNumber);
    try {
      const result = await api.pushWeekToGarmin(active.id, weekNumber);
      plans.reload();
      const failed = result.results.filter((r) => !r.ok);
      for (const r of failed) {
        if (r.error) {
          setSessionErrors((prev) => ({ ...prev, [r.session_id]: r.error! }));
        }
      }
      const msg =
        result.failed === 0
          ? `Week ${weekNumber}: ${result.pushed} sent to Garmin.`
          : `Week ${weekNumber}: ${result.pushed} sent, ${result.failed} failed.`;
      setToast({ text: msg, tone: result.failed ? "bad" : "good" });
      announce(msg);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Could not send week to Garmin.";
      setToast({ text: msg, tone: "bad" });
      announce(msg);
    } finally {
      setBusyWeek(null);
    }
  }

  async function act(id: number, work: () => Promise<unknown>, done: string, touchesPlan: boolean) {
    setActingId(id);
    try {
      await work();
      proposals.reload();
      if (touchesPlan) plans.reload();
      setToast({ text: done, tone: "good" });
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : "That did not work. Try again.", tone: "bad" });
    } finally {
      setActingId(null);
    }
  }

  async function generate() {
    setGenerating(true);
    try {
      const result = await api.generateProposals();
      proposals.reload();
      setToast({
        text: result.created
          ? `${result.created} new ${result.created === 1 ? "suggestion" : "suggestions"}.`
          : "Nothing to change. The plan fits your recent training.",
        tone: "good",
      });
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : "Could not check your training.", tone: "bad" });
    } finally {
      setGenerating(false);
    }
  }

  const title = !position
    ? "Training plan"
    : position.phase === "upcoming"
      ? `Starts ${formatStart(active)}`
      : position.phase === "finished"
        ? "Plan complete"
        : `Week ${position.week} of ${position.totalWeeks}`;
  const from = parseDay(active?.start_date);
  const to = parseDay(active?.end_date);

  return (
    <>
      <section className="field" aria-label="Training plan">
        <div className="wrap">
          <h1>{title}</h1>
          {active ? (
            <p className="lede">
              {active.name}
              {from && to ? `, ${shortDate.format(from)} to ${shortDate.format(to)}` : ""}.{" "}
              {active.description ?? ""}
            </p>
          ) : plans.data ? (
            <p className="lede">
              No plan yet. Plans are added on the server; as soon as one is active, its weeks appear
              here.
            </p>
          ) : null}
          {position && weeks.length ? <Ramp weeks={weeks} position={position} /> : null}
        </div>
      </section>

      <div className="wrap">
        {plans.error ? <Problem message={plans.error} onRetry={plans.reload} /> : null}

        <section className="band" aria-label="Coaching proposals">
          <div className="band-head">
            <div>
              <h2>
                {pending.length
                  ? `${pending.length} coaching ${pending.length === 1 ? "suggestion" : "suggestions"}`
                  : "Coaching suggestions"}
              </h2>
              <p className="soft">
                {pending.length
                  ? "Your plan changes only if you accept."
                  : proposals.data
                    ? "Nothing waiting. Check again after a few more runs."
                    : "\u00a0"}
              </p>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => void generate()}
              disabled={generating || actingId != null}
            >
              {generating ? "Checking…" : "Check for suggestions"}
            </button>
          </div>
          {proposals.error ? <Problem message={proposals.error} onRetry={proposals.reload} /> : null}
          {pending.map((p) => (
            <Suggestion
              key={p.id}
              proposal={p}
              plan={active}
              busy={actingId != null}
              working={actingId === p.id}
              onAccept={() => void act(p.id, () => api.acceptProposal(p.id), "Accepted. The plan is updated.", true)}
              onReject={() => void act(p.id, () => api.rejectProposal(p.id), "Rejected. The plan stays as it was.", false)}
            />
          ))}
          {accepted.map((p) => (
            <div className="accepted" key={p.id}>
              <p>
                <strong>{p.title}</strong>{" "}
                <span className="soft">
                  accepted{p.reviewed_at ? ` ${formatDate(p.reviewed_at)}` : ""}
                </span>
              </p>
              <button
                type="button"
                className="btn"
                disabled={actingId != null}
                onClick={() => void act(p.id, () => api.undoProposal(p.id), "Undone. The earlier sessions are back.", true)}
              >
                {actingId === p.id ? "Working…" : "Undo"}
              </button>
            </div>
          ))}
        </section>

        {active && position && weeks.length ? (
          <section className="band" aria-label="Sessions">
            <div className="band-head">
              <h2>Every session</h2>
              <p className="num">
                {active.sessions.filter((s) => s.completed_activity_id != null).length} of{" "}
                {active.sessions.length} done
              </p>
            </div>
            <Calendar
              plan={active}
              weeks={weeks}
              position={position}
              pushConnected={pushConnected}
              busySessionId={busySessionId}
              busyWeek={busyWeek}
              sessionErrors={sessionErrors}
              onPushSession={(id) => void onPushSession(id)}
              onPushWeek={(n) => void onPushWeek(n)}
            />
          </section>
        ) : null}

        <section className="band">
          <div className="band-head">
            <h2>The road to the 2027 half</h2>
          </div>
          <ol className="road" style={{ listStyle: "none", margin: 0, padding: 0 }}>
            {ROAD.map((leg) => (
              <li key={leg.name} data-kind={leg.race ? "race" : undefined}>
                <h3>{leg.name}</h3>
                <p>{leg.goal}</p>
                <p className="soft">{leg.week}</p>
                {leg.race ? (
                  <p>
                    <strong>{leg.race}</strong>
                  </p>
                ) : null}
              </li>
            ))}
          </ol>
        </section>
      </div>
      <Toast toast={toast} onClose={closeToast} />
    </>
  );
}

function formatStart(plan: TrainingPlan | null): string {
  const start = parseDay(plan?.start_date);
  return start ? shortDate.format(start) : "soon";
}
