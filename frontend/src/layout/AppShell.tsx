import { NavLink, Outlet } from "react-router-dom";

import { useAuth } from "../auth/AuthContext";
import { NAV_ITEMS } from "./nav";

export function AppShell() {
  const { user } = useAuth();

  return (
    <div className="app-shell">
      <aside className="app-rail" aria-label="Primary">
        <div>
          <div className="app-brand">Cadence</div>
          <p className="muted" style={{ marginTop: "0.25rem" }}>
            {user?.display_name ?? user?.username}
          </p>
        </div>
        <nav className="app-nav" aria-label="Main">
          {NAV_ITEMS.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end}>
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div style={{ marginTop: "auto" }}>
          <p className="muted" style={{ fontSize: "0.8125rem" }}>
            Operate mode
          </p>
        </div>
      </aside>

      <main className="app-main">
        <div className="app-canvas">
          <Outlet />
        </div>
      </main>

      <nav className="mobile-tabs" aria-label="Mobile">
        {NAV_ITEMS.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end}>
            {item.label.split(/[&]/)[0]?.trim()}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
