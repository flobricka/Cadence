import { useEffect, useId, useState } from "react";

import type { Effort, RaceGoal, RaceLabel } from "../api/types";
import { dayKey, parseDay } from "../lib/dates";
import { formatDuration, formatPace } from "../lib/format";
import { parseTime, RACES } from "../lib/races";
import { Choice } from "./Choice";

export type Goals = Record<RaceLabel, RaceGoal>;

const WEEK = 7 * 86_400_000;
/** The server's limits: anything outside is a typing slip, not a goal. */
const PACE_LIMITS = [140, 900] as const;

interface GoalEditorProps {
  race: RaceLabel;
  onRace: (race: RaceLabel) => void;
  goals: Goals;
  efforts: Effort[];
  saving: boolean;
  onChange: (race: RaceLabel, goal: RaceGoal) => void;
  onSave: () => void;
  onCancel: () => void;
}

/** Race, time and date. The lanes below move with every change. */
export function GoalEditor({ race, onRace, goals, efforts, saving, onChange, onSave, onCancel }: GoalEditorProps) {
  const id = useId();
  const info = RACES.find((r) => r.label === race)!;
  const goal = goals[race];
  const best = efforts.find((e) => e.label === race)?.best_time_s ?? null;
  const [text, setText] = useState(formatDuration(goal.target_time_s));
  const [bad, setBad] = useState(false);

  // The slider, another race or a saved goal rewrites the box; typing does not.
  useEffect(() => {
    setText(formatDuration(goal.target_time_s));
    setBad(false);
  }, [race, goal.target_time_s]);

  function read(value: string) {
    setText(value);
    const seconds = parseTime(value);
    const pace = seconds == null ? 0 : seconds / (info.metres / 1000);
    const ok = seconds != null && pace >= PACE_LIMITS[0] && pace <= PACE_LIMITS[1];
    setBad(!ok);
    return ok ? seconds : null;
  }

  const gap = best == null ? null : best - goal.target_time_s;
  const date = parseDay(goal.race_date);
  const weeks = date ? Math.ceil((date.getTime() - Date.now()) / WEEK) : null;
  const facts: Array<[string, string]> = [
    ["Goal pace", formatPace(goal.target_time_s / (info.metres / 1000))],
    ["To find", gap == null ? "No time yet" : gap <= 0 ? "Beaten" : formatDuration(gap)],
  ];
  if (weeks != null && weeks > 0) {
    facts.push(["Weeks to go", String(weeks)]);
    if (gap != null && gap > 0) {
      const each = gap / weeks;
      facts.push(["A week", `${each < 10 ? each.toFixed(1) : Math.round(each)} s`]);
    }
  }

  return (
    <form
      className="goal-editor"
      aria-label="Change goals"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!bad) onSave();
      }}
    >
      <Choice label="Race" options={RACES.map((r) => ({ value: r.label, label: r.short }))} value={race} onChange={onRace} />
      <div className="goal-fields">
        <label className="input" htmlFor={`${id}-time`}>
          <span>Goal time</span>
          <input
            id={`${id}-time`}
            className="num goal-time"
            value={text}
            autoComplete="off"
            aria-invalid={bad}
            aria-describedby={bad ? `${id}-bad` : undefined}
            onChange={(e) => read(e.target.value)}
            onBlur={(e) => {
              const seconds = read(e.target.value);
              if (seconds != null) onChange(race, { ...goal, target_time_s: seconds });
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              const seconds = read(e.currentTarget.value);
              // Enter first applies what was typed; a second one saves.
              if (seconds !== goal.target_time_s) e.preventDefault();
              if (seconds != null) onChange(race, { ...goal, target_time_s: seconds });
            }}
          />
        </label>
        <input
          type="range"
          aria-label={`Goal time for the ${info.name}`}
          min={Math.min(info.range[0], goal.target_time_s)}
          max={Math.max(info.range[1], goal.target_time_s)}
          step={5}
          value={goal.target_time_s}
          aria-valuetext={formatDuration(goal.target_time_s)}
          onChange={(e) => onChange(race, { ...goal, target_time_s: Number(e.target.value) })}
        />
        <label className="input" htmlFor={`${id}-date`}>
          <span>Race day</span>
          <input
            id={`${id}-date`}
            type="date"
            min={dayKey(new Date())}
            value={goal.race_date ?? ""}
            onChange={(e) => onChange(race, { ...goal, race_date: e.target.value || null })}
          />
        </label>
      </div>
      <p
        id={`${id}-bad`}
        className="field-error"
        role="alert"
        aria-live="polite"
      >
        {bad ? `Type a ${info.name} time such as ${formatDuration(info.range[0] + 300)}.` : null}
      </p>
      <dl className="goal-facts num">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="big">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="btn-row">
        <button type="submit" className="btn btn-primary" disabled={saving || bad}>
          {saving ? "Saving…" : "Save goals"}
        </button>
        <button type="button" className="btn" disabled={saving} onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
