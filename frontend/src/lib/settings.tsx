import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { api } from "../api/client";
import type { InterfaceSettings, OverviewBlock, UserSettings, UserSettingsPatch } from "../api/types";
import { setUnit } from "./units";

const CACHE_KEY = "cadence-interface";

export const DEFAULT_OVERVIEW: OverviewBlock[] = [
  { id: "week", wide: false, hidden: false },
  { id: "twelve", wide: false, hidden: false },
  { id: "goals", wide: true, hidden: false },
  { id: "latest", wide: true, hidden: false },
  { id: "beats", wide: true, hidden: false },
  { id: "archive", wide: true, hidden: false },
];

const DEFAULTS: UserSettings = {
  goals: {
    "5K": { target_time_s: 1140, race_date: null },
    "10K": { target_time_s: 2400, race_date: null },
    "Half Marathon": { target_time_s: 5400, race_date: null },
  },
  interface: {
    kit: "munich",
    motion: "full",
    unit: "km",
    overview: DEFAULT_OVERVIEW,
    seen_bests: null,
  },
};

function apply(look: InterfaceSettings) {
  const root = document.documentElement;
  root.dataset.kit = look.kit;
  root.dataset.motion = look.motion;
  setUnit(look.unit);
}

function readCache(): InterfaceSettings {
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) return { ...DEFAULTS.interface, ...(JSON.parse(raw) as Partial<InterfaceSettings>) };
  } catch {
    /* Private mode or an old shape: start from the defaults. */
  }
  return DEFAULTS.interface;
}

/** Uses this browser's last known look before the first paint, sign-in page included. */
export function initInterface(): void {
  apply(readCache());
}

interface SettingsValue {
  settings: UserSettings;
  /** False until the saved settings have arrived from the server. */
  ready: boolean;
  /** Shows the change at once and saves it. Puts it back and throws if saving fails. */
  save: (patch: UserSettingsPatch) => Promise<void>;
}

const SettingsContext = createContext<SettingsValue>({
  settings: DEFAULTS,
  ready: false,
  save: () => Promise.resolve(),
});

function merge(current: UserSettings, patch: UserSettingsPatch): UserSettings {
  return {
    goals: { ...current.goals, ...patch.goals } as UserSettings["goals"],
    interface: { ...current.interface, ...patch.interface },
  };
}

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<UserSettings>(() => ({
    ...DEFAULTS,
    interface: readCache(),
  }));
  const [ready, setReady] = useState(false);
  const latest = useRef(settings);
  const saves = useRef(0);

  const show = useCallback((next: UserSettings) => {
    latest.current = next;
    // Before React draws, so distances come out in the new unit straight away.
    apply(next.interface);
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(next.interface));
    } catch {
      /* Only a cache. */
    }
    setSettings(next);
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .getSettings()
      .then((saved) => {
        if (cancelled || saves.current > 0) return;
        show(saved);
        setReady(true);
      })
      .catch(() => {
        /* Keep the cached look; goals still arrive with the race times. */
      });
    return () => {
      cancelled = true;
    };
  }, [show]);

  const save = useCallback(
    async (patch: UserSettingsPatch) => {
      const before = latest.current;
      saves.current += 1;
      const mine = saves.current;
      show(merge(before, patch));
      try {
        const saved = await api.saveSettings(patch);
        // A later change is already on screen; its own answer will settle things.
        if (mine === saves.current) show(saved);
        setReady(true);
      } catch (err) {
        if (mine === saves.current) show(before);
        throw err;
      }
    },
    [show],
  );

  const value = useMemo(() => ({ settings, ready, save }), [settings, ready, save]);
  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}

export function useSettings(): SettingsValue {
  return useContext(SettingsContext);
}
