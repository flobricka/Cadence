import { useEffect, useState } from "react";
import { NavLink, Outlet } from "react-router-dom";

import { formatLastSyncLabel, readLastSync } from "../lib/syncMeta";
import { NAV_ITEMS } from "./nav";
import { ThemeToggle } from "./ThemeToggle";

export function AppShell() {
  const [syncLabel, setSyncLabel] = useState("Never synced");

  useEffect(() => {
    const refresh = () => setSyncLabel(formatLastSyncLabel(readLastSync()));
    refresh();
    window.addEventListener("cadence:sync", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("cadence:sync", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  return (
    <div className="app-shell">
      <aside className="app-rail" aria-label="Primary">
        <div className="app-brand">Cadence</div>
        <nav className="app-nav" aria-label="Main">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              data-nav={item.navKey}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="rail-footer">
          <p className="muted metric">{syncLabel}</p>
          <ThemeToggle />
        </div>
      </aside>

      <main className="app-main" id="main">
        <div className="app-canvas">
          <Outlet />
        </div>
      </main>

      <nav className="mobile-tabs" aria-label="Mobile">
        {NAV_ITEMS.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            data-nav={item.navKey}
          >
            {item.shortLabel}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
