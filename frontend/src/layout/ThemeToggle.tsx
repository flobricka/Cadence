import { useEffect, useState } from "react";

import { applyTheme, initTheme, type ThemeMode } from "../lib/theme";

const OPTIONS: Array<{ value: ThemeMode; label: string }> = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

export function ThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>("system");

  useEffect(() => {
    setMode(initTheme());
  }, []);

  return (
    <div className="field" style={{ minWidth: "10rem" }}>
      <label htmlFor="theme-mode">Theme</label>
      <select
        id="theme-mode"
        value={mode}
        onChange={(e) => {
          const next = e.target.value as ThemeMode;
          setMode(next);
          applyTheme(next);
        }}
        aria-label="Color theme"
      >
        {OPTIONS.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}
