import { useEffect, useState } from "react";

import { applyTheme, initTheme, toggleTheme, type ThemeMode } from "../lib/theme";
import { MoonIcon, SunIcon } from "./icons";

const CHANGED = "cadence:theme";

export function ThemeToggle({ variant = "icon" }: { variant?: "icon" | "choice" }) {
  const [mode, setMode] = useState<ThemeMode>("light");

  // The header and the settings page both show a toggle; keep them in step.
  useEffect(() => {
    const refresh = () => setMode(initTheme());
    refresh();
    window.addEventListener(CHANGED, refresh);
    return () => window.removeEventListener(CHANGED, refresh);
  }, []);

  function choose(next: ThemeMode) {
    applyTheme(next);
    setMode(next);
    window.dispatchEvent(new Event(CHANGED));
  }

  if (variant === "choice") {
    return (
      <div className="choice" role="group" aria-label="Appearance">
        <button type="button" aria-pressed={mode === "light"} onClick={() => choose("light")}>
          Light
        </button>
        <button type="button" aria-pressed={mode === "dark"} onClick={() => choose("dark")}>
          Dark
        </button>
      </div>
    );
  }

  const label = mode === "dark" ? "Use light mode" : "Use dark mode";
  return (
    <button
      type="button"
      className="icon-btn"
      onClick={() => choose(toggleTheme(mode))}
      aria-label={label}
      title={label}
      aria-pressed={mode === "dark"}
    >
      {mode === "dark" ? <SunIcon /> : <MoonIcon />}
    </button>
  );
}
