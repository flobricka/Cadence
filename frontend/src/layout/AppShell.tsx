import { useEffect, useLayoutEffect, useState, type MouseEvent } from "react";
import { Link, NavLink, Outlet, useLocation, useNavigate } from "react-router-dom";

import { api } from "../api/client";
import { RecordTape } from "../components/RecordTape";
import { laneChange } from "../lib/laneChange";
import { useSettings } from "../lib/settings";
import { formatLastSyncLabel, readLastSync, writeLastSync } from "../lib/syncMeta";
import { BrandMark, NAV_ICONS } from "./icons";
import { NAV_ITEMS, sectionFor } from "./nav";
import { ThemeToggle } from "./ThemeToggle";

export function AppShell() {
  const { pathname } = useLocation();
  const section = sectionFor(pathname);
  const navigate = useNavigate();
  const { settings } = useSettings();
  const [syncLabel, setSyncLabel] = useState("");

  useEffect(() => {
    const refresh = () => {
      const last = readLastSync();
      setSyncLabel(last ? formatLastSyncLabel(last) : "");
    };
    refresh();
    // Scheduled syncs run on the server, so ask it rather than this browser.
    api
      .garminStatus()
      .then((status) => {
        if (status.last_sync_at) writeLastSync(status.last_sync_at);
        refresh();
      })
      .catch(() => {
        /* Keep the last time this browser knew about. */
      });
    window.addEventListener("cadence:sync", refresh);
    window.addEventListener("storage", refresh);
    return () => {
      window.removeEventListener("cadence:sync", refresh);
      window.removeEventListener("storage", refresh);
    };
  }, []);

  // Before paint, so a page never flashes in the previous section's colour.
  useLayoutEffect(() => {
    document.documentElement.setAttribute("data-section", section.key);
    document.title = `${section.label} | Cadence`;
  }, [section]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  /** Left clicks change lanes; new tabs, middle clicks and the current page stay ordinary. */
  function changeSection(event: MouseEvent<HTMLAnchorElement>, to: string) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    if (to === pathname) return;
    event.preventDefault();
    const order = NAV_ITEMS.findIndex((item) => item.key === sectionFor(to).key);
    laneChange(() => navigate(to), order < NAV_ITEMS.indexOf(section));
  }

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="wrap">
          <Link className="brand" to="/" onClick={(e) => changeSection(e, "/")}>
            <BrandMark />
            Cadence
          </Link>
          <nav className="topnav" aria-label="Main">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={(e) => changeSection(e, item.to)}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="topbar-end">
            {syncLabel ? <span className="small sync-note">{syncLabel}</span> : null}
            <ThemeToggle />
          </div>
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        {/* A new unit redraws every distance. Settings redraws itself, and keeps what is typed. */}
        <Outlet key={section.key === "settings" ? "settings" : settings.interface.unit} />
      </main>
      <RecordTape />

      <nav className="tabs" aria-label="Main, mobile">
        {NAV_ITEMS.map((item) => (
          <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                onClick={(e) => changeSection(e, item.to)}
              >
            {NAV_ICONS[item.key]}
            {item.label}
          </NavLink>
        ))}
      </nav>
    </>
  );
}
