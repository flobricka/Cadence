import { useEffect, useLayoutEffect, useState } from "react";
import { Link, NavLink, Outlet, useLocation } from "react-router-dom";

import { api } from "../api/client";
import { formatLastSyncLabel, readLastSync, writeLastSync } from "../lib/syncMeta";
import { BrandMark, NAV_ICONS } from "./icons";
import { NAV_ITEMS, sectionFor } from "./nav";
import { ThemeToggle } from "./ThemeToggle";

export function AppShell() {
  const { pathname } = useLocation();
  const section = sectionFor(pathname);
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

  return (
    <>
      <a className="skip" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="wrap">
          <Link className="brand" to="/">
            <BrandMark />
            Cadence
          </Link>
          <nav className="topnav" aria-label="Main">
            {NAV_ITEMS.map((item) => (
              <NavLink key={item.to} to={item.to} end={item.end}>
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
        <Outlet />
      </main>

      <nav className="tabs" aria-label="Main, mobile">
        {NAV_ITEMS.map((item) => (
          <NavLink key={item.to} to={item.to} end={item.end}>
            {NAV_ICONS[item.key]}
            {item.label}
          </NavLink>
        ))}
      </nav>
    </>
  );
}
