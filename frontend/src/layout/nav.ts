export const NAV_ITEMS = [
  { to: "/", label: "Dashboard", end: true },
  { to: "/kpis", label: "KPIs & PRs", end: false },
  { to: "/plan", label: "Training Plan", end: false },
  { to: "/sync", label: "Sync & Settings", end: false },
] as const;
