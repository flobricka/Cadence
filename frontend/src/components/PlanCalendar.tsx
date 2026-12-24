import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Link } from "react-router-dom";

import type { TrainingPlan, TrainingPlanSession } from "../api/types";
import { CheckIcon, ChevronLeft, ChevronRight, GripIcon } from "../layout/icons";
import { addDays, dayKey, parseDay, startOfWeek } from "../lib/dates";
import { dayName, formatDistance, formatDuration } from "../lib/format";
import { pushStateForSession } from "../lib/garminPush";
import type { PlanPosition } from "../lib/planCalendar";
import { isStaleOnGarmin, nextSpot, whyNot, type Spot } from "../lib/planMoves";
import type { Week } from "../lib/planWeeks";
import { GarminPushButton } from "./GarminPushButton";

const shortDate = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });

interface PlanCalendarProps {
  plan: TrainingPlan;
  weeks: Week[];
  position: PlanPosition;
  pushConnected: boolean;
  busySessionId: number | null;
  busyWeek: number | null;
  sessionErrors: Record<number, string>;
  onPushSession: (sessionId: number) => void;
  onPushWeek: (weekNumber: number) => void;
  /** Set while sessions are being moved about. */
  onMove?: (sessionId: number, to: Spot) => void;
  /** Sessions that are somewhere else than in the saved plan. */
  moved?: ReadonlySet<number>;
}

interface Drag {
  id: number;
  x: number;
  y: number;
  dx: number;
  dy: number;
  over: Spot | null;
  /** The day under the pointer will take the session. */
  ok: boolean;
}

function spotUnder(x: number, y: number): Spot | null {
  const cell = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-week][data-day]");
  return cell ? { week: Number(cell.dataset.week), day: Number(cell.dataset.day) } : null;
}

export function PlanCalendar({
  plan,
  weeks,
  position,
  pushConnected,
  busySessionId,
  busyWeek,
  sessionErrors,
  onPushSession,
  onPushWeek,
  onMove,
  moved,
}: PlanCalendarProps) {
  const editing = onMove != null;
  const start = parseDay(plan.start_date);
  const today = dayKey(new Date());
  const loose = weeks.some((w) => w.sessions.some((s) => s.day_of_week == null));
  const columns = [1, 2, 3, 4, 5, 6, 7, ...(loose ? [null] : [])];
  const [drag, setDrag] = useState<Drag | null>(null);
  const live = useRef<Drag | null>(null);
  const set = (next: Drag | null) => {
    live.current = next;
    setDrag(next);
  };

  /** Where a dragged card can land decides what the day under it says. */
  const grab = (id: number) => ({
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      const target = e.target as Element;
      if (e.button !== 0 || target.closest("button:not(.grip)")) return;
      // A finger anywhere else on the card scrolls the page.
      if (e.pointerType !== "mouse" && !target.closest(".grip")) return;
      e.preventDefault();
      e.currentTarget.querySelector<HTMLElement>(".grip")?.focus({ preventScroll: true });
      e.currentTarget.setPointerCapture(e.pointerId);
      set({ id, x: e.clientX, y: e.clientY, dx: 0, dy: 0, over: null, ok: false });
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const d = live.current;
      if (!d || d.id !== id) return;
      const over = spotUnder(e.clientX, e.clientY);
      set({
        ...d,
        dx: e.clientX - d.x,
        dy: e.clientY - d.y,
        over,
        ok: over != null && whyNot(plan, id, over) == null,
      });
    },
    onPointerUp: () => {
      const d = live.current;
      set(null);
      if (d?.over && d.ok) onMove?.(id, d.over);
    },
    onPointerCancel: () => set(null),
  });

  return (
    <>
      {!pushConnected && !editing ? (
        <p className="garmin-push-banner soft">
          <Link to="/sync">Connect Garmin Workout Push in Sync &amp; settings</Link>
          {" to send workouts."}
        </p>
      ) : null}
      <table className="calendar" data-editing={editing} data-dragging={drag != null}>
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
            const weekState = !pushConnected ? "disabled" : weekBusy ? "sending" : "ready";
            const open = week.sessions.some((s) => s.completed_activity_id == null);
            return (
              <tr key={week.number}>
                <th scope="row">
                  <div className="week-head">
                    <div>
                      Week {week.number}
                      <small className="num">{formatDistance(week.planned)}</small>
                      {position.phase === "active" && week.number === position.week ? (
                        <small>
                          <strong>This week</strong>
                        </small>
                      ) : null}
                    </div>
                    {open && !editing ? (
                      <GarminPushButton
                        state={weekState}
                        labelReady="Send week"
                        onClick={() => onPushWeek(week.number)}
                        className="week-push"
                      />
                    ) : null}
                  </div>
                </th>
                {columns.map((d) => {
                  const sessions = week.sessions.filter((s) => s.day_of_week === d);
                  const date = monday && d ? addDays(monday, d - 1) : null;
                  const isToday = date != null && dayKey(date) === today;
                  const past = date != null && dayKey(date) < today;
                  const stamp = date ? `${isToday ? "Today, " : ""}${shortDate.format(date)}` : null;
                  const over = drag?.over != null && drag.over.week === week.number && drag.over.day === d;
                  const cell = {
                    "data-today": isToday,
                    ...(d ? { "data-week": week.number, "data-day": d } : {}),
                    ...(over ? { "data-over": drag.ok ? "yes" : "no" } : {}),
                  };
                  if (!sessions.length) {
                    return (
                      <td key={d ?? "any"} data-state="rest" data-open={editing && !past} {...cell}>
                        {editing && !past && stamp ? (
                          <small className="num">{stamp}</small>
                        ) : isToday ? (
                          <small>Today, rest</small>
                        ) : null}
                      </td>
                    );
                  }
                  const done = sessions.every((s) => s.completed_activity_id != null);
                  return (
                    <td key={d ?? "any"} data-state={done ? "done" : past ? "missed" : "planned"} {...cell}>
                      {stamp ? <small className="num">{stamp}</small> : null}
                      {sessions.map((s) =>
                        editing && s.completed_activity_id == null ? (
                          <Movable
                            key={s.id}
                            session={s}
                            plan={plan}
                            moved={moved?.has(s.id) ?? false}
                            drag={drag?.id === s.id ? drag : null}
                            grab={grab(s.id)}
                            onMove={onMove}
                          />
                        ) : (
                          <Session
                            key={s.id}
                            session={s}
                            past={past}
                            stale={isStaleOnGarmin(plan, s)}
                            pushConnected={pushConnected}
                            busy={busySessionId === s.id || weekBusy}
                            localError={sessionErrors[s.id]}
                            onPush={() => onPushSession(s.id)}
                          />
                        ),
                      )}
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

/** Drag by the card with a mouse, by its grip on a touch screen, or use the arrows. */
function Movable({
  session: s,
  plan,
  moved,
  drag,
  grab,
  onMove,
}: {
  session: TrainingPlanSession;
  plan: TrainingPlan;
  moved: boolean;
  drag: Drag | null;
  grab: Record<string, (e: PointerEvent<HTMLElement>) => void>;
  onMove: (id: number, to: Spot) => void;
}) {
  const earlier = nextSpot(plan, s.id, -1);
  const later = nextSpot(plan, s.id, 1);
  const name = `${s.focus ?? "session"}${s.day_of_week ? `, ${dayName(s.day_of_week)} week ${s.week_number}` : ""}`;

  function onKeyDown(e: KeyboardEvent) {
    const day = s.day_of_week ?? 1;
    const to =
      e.key === "ArrowLeft"
        ? earlier
        : e.key === "ArrowRight"
          ? later
          : e.key === "ArrowUp"
            ? { week: s.week_number - 1, day }
            : e.key === "ArrowDown"
              ? { week: s.week_number + 1, day }
              : null;
    if (!e.key.startsWith("Arrow")) return;
    e.preventDefault();
    if (to && !whyNot(plan, s.id, to)) onMove(s.id, to);
  }

  return (
    <div
      className="movable"
      data-moved={moved}
      data-dragging={drag != null}
      style={drag ? { transform: `translate(${drag.dx}px, ${drag.dy}px)` } : undefined}
      {...grab}
    >
      <span className="session-km num">
        {s.planned_distance_m != null ? formatDistance(s.planned_distance_m) : formatDuration(s.planned_duration_s)}
      </span>
      <span className="session-focus">{s.focus ?? "Session"}</span>
      <span className="move-tools">
        <button
          type="button"
          aria-label={`Move ${name} earlier`}
          disabled={!earlier}
          onClick={() => earlier && onMove(s.id, earlier)}
        >
          <ChevronLeft />
        </button>
        <button
          type="button"
          className="grip"
          data-session={s.id}
          aria-label={`Drag ${name}, or use the arrow keys`}
          onKeyDown={onKeyDown}
        >
          <GripIcon />
        </button>
        <button
          type="button"
          aria-label={`Move ${name} later`}
          disabled={!later}
          onClick={() => later && onMove(s.id, later)}
        >
          <ChevronRight />
        </button>
      </span>
    </div>
  );
}

function Session({
  session: s,
  past,
  stale,
  pushConnected,
  busy,
  localError,
  onPush,
}: {
  session: TrainingPlanSession;
  past: boolean;
  /** Garmin has it on another day. */
  stale: boolean;
  pushConnected: boolean;
  busy: boolean;
  localError?: string;
  onPush: () => void;
}) {
  const sent = pushStateForSession(s, { connected: pushConnected, busy, localError });
  const pushState = stale && sent === "synced" ? "ready" : sent;
  const errorText = localError || s.garmin_push_error || null;
  const done = s.completed_activity_id != null;

  return (
    <>
      <span className="session-km num">
        {s.planned_distance_m != null ? formatDistance(s.planned_distance_m) : formatDuration(s.planned_duration_s)}
      </span>
      <span className="session-focus" title={s.notes ?? undefined}>
        {s.focus ?? "Session"}
      </span>
      <span className="session-foot">
        {done ? (
          <Link className="state" data-tone="good" to={`/activities/${s.completed_activity_id}`}>
            <CheckIcon />
            Done
          </Link>
        ) : past ? (
          <span className="soft">Not run</span>
        ) : (
          <span className="soft">{s.zones}</span>
        )}
        {done ? null : (
          <GarminPushButton
            state={pushState}
            labelReady={stale ? "Update on Garmin" : "Send to Garmin"}
            pushedAt={s.garmin_pushed_at}
            errorReason={errorText}
            onClick={onPush}
          />
        )}
      </span>
      <p
        className="garmin-push-error field-error soft"
        role="alert"
        aria-live="polite"
      >
        {!done && pushState === "error" && errorText ? errorText : null}
      </p>
    </>
  );
}
