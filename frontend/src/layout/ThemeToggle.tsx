import { useEffect, useState } from "react";

import { initTheme, toggleTheme, type ThemeMode } from "../lib/theme";

export function ThemeToggle({ variant = "rail" }: { variant?: "rail" | "segmented" }) {
  const [mode, setMode] = useState<ThemeMode>("light");

  useEffect(() => {
    setMode(initTheme());
  }, []);

  if (variant === "segmented") {
    return (
      <div className="segmented" role="group" aria-label="Appearance">
        <button
          type="button"
          aria-pressed={mode === "light"}
          onClick={() => {
            setMode("light");
            document.documentElement.setAttribute("data-theme", "light");
            localStorage.setItem("cadence-theme", "light");
          }}
        >
          Light
        </button>
        <button
          type="button"
          aria-pressed={mode === "dark"}
          onClick={() => {
            setMode("dark");
            document.documentElement.setAttribute("data-theme", "dark");
            localStorage.setItem("cadence-theme", "dark");
          }}
        >
          Dark
        </button>
      </div>
    );
  }

  const label = mode === "dark" ? "Use light mode" : "Use dark mode";

  return (
    <button
      type="button"
      className="pill"
      style={{
        background: "color-mix(in srgb, #ffffff 12%, transparent)",
        color: "var(--rail-text)",
        borderColor: "color-mix(in srgb, #ffffff 22%, transparent)",
        width: "100%",
      }}
      onClick={() => setMode((prev) => toggleTheme(prev))}
      aria-label={label}
      aria-pressed={mode === "dark"}
    >
      {label}
    </button>
  );
}
