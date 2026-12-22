export const NAV_ITEMS = [
  { to: "/", label: "Overview", key: "overview", end: true },
  { to: "/kpis", label: "Races", key: "races", end: false },
  { to: "/activities", label: "Activities", key: "activities", end: false },
  { to: "/plan", label: "Plan", key: "plan", end: false },
  { to: "/sync", label: "Settings", key: "settings", end: false },
] as const;

export type SectionKey = (typeof NAV_ITEMS)[number]["key"];

export function sectionFor(pathname: string): (typeof NAV_ITEMS)[number] {
  return NAV_ITEMS.find((item) => !item.end && pathname.startsWith(item.to)) ?? NAV_ITEMS[0];
}
