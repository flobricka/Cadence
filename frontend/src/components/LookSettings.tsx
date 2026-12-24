import type { InterfaceSettings, Kit, MotionLevel } from "../api/types";
import { ThemeToggle } from "../layout/ThemeToggle";
import { useSettings } from "../lib/settings";
import { Choice } from "./Choice";

const KITS: Array<{ value: Kit; label: string; colours: [string, string, string, string] }> = [
  { value: "munich", label: "Munich", colours: ["#9bd2ee", "#1f63b5", "#e8501f", "#ffcf3f"] },
  { value: "lilac", label: "Lilac", colours: ["#cdbcf0", "#5a3fa3", "#ee4f1b", "#ffd766"] },
  { value: "tartan", label: "Tartan", colours: ["#f7cdbf", "#b03e2c", "#1f63b5", "#fbd27a"] },
  { value: "cinder", label: "Cinder", colours: ["#cfe0b2", "#35683a", "#e8501f", "#f5d76c"] },
];

const MOTION: Array<{ value: MotionLevel; label: string }> = [
  { value: "full", label: "Full" },
  { value: "calm", label: "Calm" },
  { value: "off", label: "Off" },
];
const MOTION_COPY: Record<MotionLevel, string> = {
  full: "The opening lap, lane changes and the finish tape play by themselves.",
  calm: "Only what you start moves: replays, syncs and drags.",
  off: "Nothing moves.",
};

const UNITS = [
  { value: "km", label: "Kilometres" },
  { value: "mi", label: "Miles" },
] as const;

export function LookSettings({ onError }: { onError: (message: string) => void }) {
  const { settings, save } = useSettings();
  const { kit, motion, unit } = settings.interface;
  const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

  function change(patch: Partial<InterfaceSettings>) {
    save({ interface: patch }).catch((err: unknown) => {
      onError(err instanceof Error ? err.message : "Could not save that. Your last choice is back.");
    });
  }

  return (
    <div className="setting-body looks">
      <div>
        <h3 id="look-kit">Kit</h3>
        <div className="kits" role="radiogroup" aria-labelledby="look-kit">
          {KITS.map((k) => (
            <label key={k.value} className="kit" style={{ background: k.colours[0] }}>
              <input type="radio" name="kit" value={k.value} checked={kit === k.value} onChange={() => change({ kit: k.value })} />
              <svg viewBox="0 0 120 64" aria-hidden="true">
                <rect x="13" y="13" width="94" height="38" rx="19" fill="none" stroke={k.colours[1]} strokeWidth="14" />
                <rect x="13" y="13" width="94" height="38" rx="19" fill="none" stroke="#fff" strokeWidth="1.5" />
                <path d="M82 44v14" stroke={k.colours[3]} strokeWidth="4" />
                <circle cx="38" cy="13" r="7" fill={k.colours[2]} stroke="#fff" strokeWidth="2.5" />
              </svg>
              <span>{k.label}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="look-rows">
        <div>
          <h3>Light</h3>
          <ThemeToggle variant="choice" />
          <p className="soft">Each kit has a floodlit version for the dark.</p>
        </div>
        <div>
          <h3>Motion</h3>
          <Choice label="Motion" options={MOTION} value={motion} onChange={(v) => change({ motion: v })} />
          <p className="soft">
            {reduced ? "This device asks for less motion, so nothing moves here." : MOTION_COPY[motion]}
          </p>
        </div>
        <div>
          <h3>Distances</h3>
          <Choice label="Distances" options={UNITS} value={unit} onChange={(v) => change({ unit: v })} />
          <p className="soft">{unit === "km" ? "Climb is in metres." : "Climb is in feet."}</p>
        </div>
      </div>
    </div>
  );
}
