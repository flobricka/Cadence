import { useEffect, useMemo, useState } from "react";

import { api } from "../api/client";
import type { ActivityDetail, ActivitySummary, Rivals } from "../api/types";
import { formatDate, formatDuration } from "./format";
import { evenGhost, gapToGhost } from "./ghost";
import { raceNear } from "./races";
import { readStream, type RunSample } from "./runStream";
import { useSettings } from "./settings";

export type RivalKey = "none" | "last" | "best" | "goal";

export interface Ghost {
  marks: Array<Pick<RunSample, "d" | "s">>;
  gap: Array<number | null>;
  /** Who it is, for the chart heading. */
  name: string;
}

/** Loads who this run can be raced against, and the one that is picked. */
export function useGhost(activity: ActivityDetail, samples: RunSample[]) {
  const { settings, ready } = useSettings();
  const [rivals, setRivals] = useState<Rivals | null>(null);
  const [picked, setPicked] = useState<RivalKey>("none");
  const [marks, setMarks] = useState<{ id: number; samples: RunSample[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  const comparable = (activity.distance_m ?? 0) > 0 && samples.length > 1;
  useEffect(() => {
    if (!comparable) return;
    let cancelled = false;
    api
      .getRivals(activity.id)
      .then((r) => {
        if (!cancelled) setRivals(r);
      })
      .catch(() => {
        /* The replay works without anyone to race. */
      });
    return () => {
      cancelled = true;
    };
  }, [activity.id, comparable]);

  const race = activity.sport.toLowerCase().includes("run") && ready ? raceNear(activity.distance_m) : undefined;
  const goal = race ? settings.goals[race.label].target_time_s : null;

  const options = useMemo(() => {
    const list: Array<{ value: RivalKey; label: string }> = [{ value: "none", label: "No one" }];
    if (rivals?.last) list.push({ value: "last", label: "Last time" });
    if (rivals?.best && rivals.best.id !== rivals.last?.id) list.push({ value: "best", label: "Old best" });
    if (goal) list.push({ value: "goal", label: "Goal pace" });
    return list;
  }, [rivals, goal]);

  const rival: ActivitySummary | null =
    picked === "last" ? (rivals?.last ?? null) : picked === "best" ? (rivals?.best ?? null) : null;

  useEffect(() => {
    if (!rival || marks?.id === rival.id) return;
    let cancelled = false;
    setError(null);
    api
      .getActivity(rival.id)
      .then((a) => {
        if (!cancelled) setMarks({ id: rival.id, samples: readStream(a.stream, a) });
      })
      .catch(() => {
        if (cancelled) return;
        setError("Could not load that run. Pick it again to retry.");
        setPicked("none");
      });
    return () => {
      cancelled = true;
    };
  }, [rival, marks]);

  const ghost: Ghost | null = useMemo(() => {
    if (picked === "goal" && goal && race) {
      const even = evenGhost(Math.max(race.metres, samples.at(-1)?.d ?? 0), goal * Math.max(1, (samples.at(-1)?.d ?? 0) / race.metres));
      return {
        marks: even,
        gap: gapToGhost(samples, even),
        name: `your ${race.name} goal, ${formatDuration(goal)}`,
      };
    }
    if (!rival || marks?.id !== rival.id || marks.samples.length < 2) return null;
    return {
      marks: marks.samples,
      gap: gapToGhost(samples, marks.samples),
      name: `${rival.title ?? "that run"}, ${formatDate(rival.start_time)}`,
    };
  }, [picked, goal, race, rival, marks, samples]);

  return { options, picked, pick: setPicked, ghost, waiting: picked !== "none" && !ghost, error };
}
