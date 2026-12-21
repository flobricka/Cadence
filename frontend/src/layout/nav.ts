export const NAV_ITEMS = [
  {
    to: "/",
    label: "Dashboard",
    shortLabel: "Dashboard",
    navKey: "dashboard",
    end: true,
  },
  {
    to: "/kpis",
    label: "KPIs & PRs",
    shortLabel: "KPIs",
    navKey: "kpis",
    end: false,
  },
  {
    to: "/activities",
    label: "Activity",
    shortLabel: "Activity",
    navKey: "activity",
    end: false,
  },
  {
    to: "/plan",
    label: "Training plan",
    shortLabel: "Plan",
    navKey: "plan",
    end: false,
  },
  {
    to: "/sync",
    label: "Sync & settings",
    shortLabel: "Sync",
    navKey: "sync",
    end: false,
  },
] as const;

export type NavKey = (typeof NAV_ITEMS)[number]["navKey"];
