import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";

import { ApiError, api } from "../api/client";
import type { AiProposal, GarminPushConnectionStatus, RaceLabel, TrainingPlan, TrainingPlanSession } from "../api/types";
import { Problem, Skeleton, Toast, type ToastMessage } from "../components/Feedback";
import { PlanCalendar } from "../components/PlanCalendar";
import { WatchSend } from "../components/WatchSend";
import { CheckIcon } from "../layout/icons";
import { parseDay } from "../lib/dates";
import { dayName, formatDate, formatDay, formatDistance, formatDuration, formatPace } from "../lib/format";
import { movesOnRequest } from "../lib/motion";
import { planPosition, sessionDate, type PlanPosition } from "../lib/planCalendar";
import { moveSession, newHardPairs, pendingMoves, whyNot, type HardPair, type Spot } from "../lib/planMoves";
import { groupWeeks, type Week } from "../lib/planWeeks";
import { raceFor } from "../lib/races";
import { useSettings } from "../lib/settings";
import { useLoad } from "../lib/useLoad";

interface Leg {
  name: string;
  goal: string;
  week: string;
  race: RaceLabel;
  test: string;
}

const LEGS: Leg[] = [
  { name: "5K block", goal: "Speed endurance", week: "Intervals and tempo in Z3–Z5, long run held.", race: "5K", test: "5K tune-up, if one fits" },
  { name: "10K block", goal: "Threshold work", week: "Cruise intervals in Z3–Z4, steady long run.", race: "10K", test: "10K tune-up, if one fits" },
  { name: "Half marathon block", goal: "Holding pace", week: "Progressions in Z2–Z3, long runs with a pace finish.", race: "Half Marathon", test: "Goal half marathon" },
];

/** The blocks between now and the half, with the goals and dates set on Races. */
function Road() {
  const { settings, ready } = useSettings();
  const half = settings.goals["Half Marathon"].race_date;
  return (
    <section className="band">
      <div className="band-head">
        <h2>{ready && half ? `The road to the ${half.slice(0, 4)} half` : "The road to the half"}</h2>
        <Link to="/kpis">Change goals</Link>
      </div>
      <ol className="road" style={{ listStyle: "none", margin: 0, padding: 0 }}>
        <li>
          <h3>Base</h3>
          <p>Aerobic volume and easy consistency.</p>
          <p className="soft">Four or five easy runs and one long run, in Z2.</p>
        </li>
        {LEGS.map((leg) => {
          const goal = settings.goals[leg.race];
          return (
            <li key={leg.name} data-kind="race">
              <h3>{leg.name}</h3>
              <p className="num">{ready ? `${leg.goal} for ${formatDuration(goal.target_time_s)}.` : `${leg.goal}.`}</p>
              <p className="soft">{leg.week}</p>
              <p className="num">
                <strong>
                  {ready && goal.race_date
                    ? `${raceFor(leg.race)?.short} race, ${formatDay(goal.race_date)}`
                    : leg.test}
                </strong>
              </p>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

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
    if (key === "planned_distance_m") return formatDistance(value);
    if (key === "planned_duration_s") return formatDuration(value);
    if (key === "day_of_week") return dayName(value);
    if (key === "target_pace_s_per_km") return formatPace(value);
  }
  if (key === "scheduled_date" && typeof value === "string") return formatDay(value);
  return String(value);
}

function Ramp({ weeks, position }: { weeks: Week[]; position: PlanPosition }) {
  const max = Math.max(1, ...weeks.map((w) => w.planned));
  return (
    <div className="ramp" role="img" aria-label={`Planned distance by week: ${weeks.map((w) => `week ${w.number}, ${formatDistance(w.planned)}`).join("; ")}`}>
      {weeks.map((w) => {
        const height = Math.max(4, (w.planned / max) * 82);
        const now = position.phase === "active" && w.number === position.week;
        return (
          <div className="ramp-week" key={w.number} data-now={now}>
            <div className="ramp-slot">
              <b className="num" style={{ bottom: `calc(${height}% + 4px)` }}>
                {formatDistance(w.planned)}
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
  flipped,
  onAccept,
  onReject,
}: {
  proposal: AiProposal;
  plan: TrainingPlan | null;
  busy: boolean;
  working: boolean;
  /** Accepted a moment ago: its changes turn over before the list refreshes. */
  flipped: boolean;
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
            <div key={change.session_id} className="flip" data-flipped={flipped}>
              <div className="flip-front">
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
              {flipped ? (
                <div className="flip-back num" aria-hidden="true">
                  <span className="state" data-tone="good">
                    <CheckIcon />
                    {sessionName(plan, change.session_id)}
                  </span>
                  {rows.map(({ key }, i) =>
                    i === 0 ? (
                      <b className="big" key={key}>{formatDiffValue(key, change.after[key])}</b>
                    ) : (
                      <span key={key}>{formatDiffValue(key, change.after[key])}</span>
                    ),
                  )}
                </div>
              ) : null}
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

function clashText([a, b]: HardPair): string {
  const day = (s: TrainingPlanSession) => dayName(s.day_of_week);
  const same = a.week_number === b.week_number && a.day_of_week === b.day_of_week;
  return same
    ? `Two hard sessions on ${day(a)}: ${a.focus} and ${b.focus}.`
    : `Hard days back to back: ${a.focus} on ${day(a)}, then ${b.focus} on ${day(b)}.`;
}

export function TrainingPlanPage() {
  const loadPlans = useCallback(() => api.listTrainingPlans(), []);
  const loadProposals = useCallback(() => api.listProposals(), []);
  const plans = useLoad(loadPlans, "Could not load your plan.");
  const proposals = useLoad(loadProposals, "Could not load coaching suggestions.");
  const [actingId, setActingId] = useState<number | null>(null);
  const [generating, setGenerating] = useState(false);
  const [flippedId, setFlippedId] = useState<number | null>(null);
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
  // Moving sessions about: `sessions` is the plan on screen, nothing is saved yet.
  const [steps, setSteps] = useState<TrainingPlanSession[][] | null>(null);
  const [saving, setSaving] = useState(false);
  const sessions = steps?.at(-1) ?? active?.sessions ?? [];
  const shown = active && steps ? { ...active, sessions } : active;
  const moves = active && steps ? pendingMoves(active.sessions, sessions) : [];
  const movedIds = new Set(moves.map((m) => m.session_id));
  const clashes = active && steps ? newHardPairs(active.sessions, sessions) : [];
  const resend = moves
    .map((m) => sessions.find((s) => s.id === m.session_id))
    .filter((s): s is TrainingPlanSession => s?.garmin_pushed_at != null);
  const canMove =
    active != null &&
    active.sessions.some((s) =>
      weeks.some((w) => [1, 2, 3, 4, 5, 6, 7].some((day) => whyNot(active, s.id, { week: w.number, day }) == null)),
    );

  function onMove(id: number, to: Spot) {
    if (!shown || !steps) return;
    const next = moveSession(shown, id, to);
    if (next === shown.sessions) return;
    setSteps([...steps, next]);
    // The card is redrawn in its new day; keep the keyboard on it.
    window.requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`.grip[data-session="${id}"]`)?.focus({ preventScroll: true }),
    );
  }

  async function saveMoves() {
    if (!active) return;
    setSaving(true);
    try {
      await api.moveSessions(active.id, moves);
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : "Could not move those sessions.", tone: "bad" });
      setSaving(false);
      return;
    }
    const count = `${moves.length} ${moves.length === 1 ? "session" : "sessions"} moved.`;
    if (!pushConnected || !resend.length) {
      setToast({ text: count, tone: "good" });
    } else {
      setToast({ text: `${count} Updating Garmin…`, tone: "busy", visual: <WatchSend sent={null} /> });
      const failed: Record<number, string> = {};
      for (const s of resend) {
        try {
          const result = await api.pushSessionToGarmin(s.id);
          if (!result.ok) failed[s.id] = result.error ?? "Push failed";
        } catch (err) {
          failed[s.id] = err instanceof Error ? err.message : "Could not send to Garmin.";
        }
      }
      const missed = Object.keys(failed).length;
      setSessionErrors((prev) => ({ ...prev, ...failed }));
      setToast(
        missed
          ? { text: `${count} Garmin did not take ${missed}: retry from the calendar.`, tone: "bad" }
          : { text: `${count} Garmin is up to date.`, tone: "good", visual: <WatchSend sent={resend.length} /> },
      );
    }
    plans.reload();
    setSteps(null);
    setSaving(false);
  }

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
    setToast({ text: "Sending to your watch…", tone: "busy", visual: <WatchSend sent={null} /> });
    try {
      const result = await api.pushSessionToGarmin(sessionId);
      plans.reload();
      if (result.ok) {
        const msg = result.detail ?? "Sent to Garmin.";
        setToast({ text: msg, tone: "good", visual: <WatchSend sent={1} /> });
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
    setToast({ text: `Sending week ${weekNumber}…`, tone: "busy", visual: <WatchSend sent={null} /> });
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
      setToast({
        text: msg,
        tone: result.failed ? "bad" : "good",
        visual: result.failed ? undefined : <WatchSend sent={result.pushed} />,
      });
      announce(msg);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : "Could not send week to Garmin.";
      setToast({ text: msg, tone: "bad" });
      announce(msg);
    } finally {
      setBusyWeek(null);
    }
  }

  async function act(id: number, work: () => Promise<unknown>, done: string, touchesPlan: boolean, flip = false) {
    setActingId(id);
    try {
      await work();
      if (flip && movesOnRequest()) {
        setFlippedId(id);
        await new Promise((resolve) => window.setTimeout(resolve, 1300));
      }
      proposals.reload();
      if (touchesPlan) plans.reload();
      setToast({ text: done, tone: "good" });
    } catch (err) {
      setToast({ text: err instanceof Error ? err.message : "That did not work. Try again.", tone: "bad" });
    } finally {
      setActingId(null);
      setFlippedId(null);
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
              {from && to ? `, ${shortDate.format(from)} to ${shortDate.format(to)}` : ""}.
              {active.description ? ` ${active.description}` : ""}
            </p>
          ) : plans.data ? (
            <p className="lede">No plan yet.</p>
          ) : plans.loading ? (
            <div aria-busy="true" aria-label="Loading plan">
              <Skeleton shape="text" height="1.25rem" width="18em" style={{ marginTop: 14 }} />
              <Skeleton shape="block" height={190} style={{ marginTop: 28 }} />
            </div>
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
              <p className="soft" style={{ minHeight: "1.4em" }}>
                {proposals.loading && !proposals.data ? (
                  <Skeleton shape="text" width="12em" height="1em" />
                ) : pending.length ? (
                  "Your plan changes only if you accept."
                ) : proposals.data ? (
                  "Nothing waiting."
                ) : null}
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
              flipped={flippedId === p.id}
              onAccept={() => void act(p.id, () => api.acceptProposal(p.id), "Accepted. The plan is updated.", true, true)}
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
              <div>
                <h2>{steps ? "Move sessions" : "Every session"}</h2>
                <p className="num">
                  {steps
                    ? "Drag a session to another day, or use its arrows. Whatever is there swaps places."
                    : `${active.sessions.filter((s) => s.completed_activity_id != null).length} of ${active.sessions.length} done`}
                </p>
              </div>
              {!steps && canMove ? (
                <button type="button" className="btn" onClick={() => {
                    setToast(null);
                    setSteps([active.sessions]);
                  }}>
                  Move sessions
                </button>
              ) : null}
            </div>
            <PlanCalendar
              plan={shown ?? active}
              weeks={steps && shown ? groupWeeks(shown, weeks.map((w) => w.number)) : weeks}
              position={position}
              pushConnected={pushConnected}
              busySessionId={busySessionId}
              busyWeek={busyWeek}
              sessionErrors={sessionErrors}
              onPushSession={(id) => void onPushSession(id)}
              onPushWeek={(n) => void onPushWeek(n)}
              onMove={steps ? onMove : undefined}
              moved={movedIds}
            />
            {steps ? (
              <div className="move-bar">
                <div role="status">
                  <strong className="num">
                    {moves.length
                      ? `${moves.length} ${moves.length === 1 ? "session" : "sessions"} moved`
                      : "Nothing moved yet"}
                  </strong>
                  {clashes.map((pair) => (
                    <p key={pair.map((s) => s.id).join("-")} className="clash">
                      {clashText(pair)}
                    </p>
                  ))}
                </div>
                <div className="btn-row">
                  <button type="button" className="btn" disabled={saving || steps.length < 2} onClick={() => setSteps(steps.slice(0, -1))}>
                    Undo
                  </button>
                  <button type="button" className="btn" disabled={saving} onClick={() => setSteps(null)}>
                    Cancel
                  </button>
                  <button type="button" className="btn btn-primary" disabled={saving || !moves.length} onClick={() => void saveMoves()}>
                    {saving ? "Saving…" : pushConnected && resend.length ? "Save and update Garmin" : "Save"}
                  </button>
                </div>
              </div>
            ) : null}
          </section>
        ) : null}

        <Road />
      </div>
      <Toast toast={toast} onClose={closeToast} />
    </>
  );
}

function formatStart(plan: TrainingPlan | null): string {
  const start = parseDay(plan?.start_date);
  return start ? shortDate.format(start) : "soon";
}
