import type { ReactNode } from "react";

function Icon({ children, size = 24 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

/** The mark: two lanes of a track, with a runner coming off the bend. */
export function BrandMark() {
  return (
    <svg width="38" height="26" viewBox="0 0 38 26" fill="none" aria-hidden="true">
      <rect x="1.5" y="1.5" width="35" height="23" rx="11.5" stroke="currentColor" strokeWidth="3" />
      <rect x="8" y="8" width="22" height="10" rx="5" stroke="currentColor" strokeWidth="2.5" />
      <circle cx="29.5" cy="4.6" r="4.6" fill="var(--mark-run)" />
    </svg>
  );
}

export const NAV_ICONS = {
  overview: (
    <Icon>
      <rect x="2" y="5" width="20" height="14" rx="7" />
      <rect x="7" y="10" width="10" height="4" rx="2" />
    </Icon>
  ),
  races: (
    <Icon>
      <path d="M5 21V4h13l-3 4.5 3 4.5H5" />
    </Icon>
  ),
  activities: (
    <Icon>
      <path d="M4 19c0-6 8-3 8-8s7-1 7-6" />
      <circle cx="4" cy="19" r="1.5" />
      <circle cx="19" cy="5" r="1.5" />
    </Icon>
  ),
  plan: (
    <Icon>
      <path d="M4 20v-6M9.3 20V10M14.6 20V5M20 20v-8" strokeWidth="3" />
    </Icon>
  ),
  settings: (
    <Icon>
      <path d="M3 7h9M18 7h3M3 17h3M12 17h9" />
      <circle cx="15" cy="7" r="3" />
      <circle cx="9" cy="17" r="3" />
    </Icon>
  ),
} as const;

export const SunIcon = () => (
  <Icon size={22}>
    <circle cx="12" cy="12" r="4.5" />
    <path d="M12 2v2.5M12 19.5V22M2 12h2.5M19.5 12H22M5 5l1.7 1.7M17.3 17.3 19 19M5 19l1.7-1.7M17.3 6.7 19 5" />
  </Icon>
);
export const MoonIcon = () => (
  <Icon size={22}>
    <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z" />
  </Icon>
);
export const ChevronLeft = () => (
  <Icon size={22}>
    <path d="m14.5 5-7 7 7 7" />
  </Icon>
);
export const ChevronRight = () => (
  <Icon size={22}>
    <path d="m9.5 5 7 7-7 7" />
  </Icon>
);
export const ChevronUp = () => (
  <Icon size={22}>
    <path d="m5 14.5 7-7 7 7" />
  </Icon>
);
export const ChevronDown = () => (
  <Icon size={22}>
    <path d="m5 9.5 7 7 7-7" />
  </Icon>
);
export const GripIcon = () => (
  <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
    {[3, 9, 15].flatMap((y) => [6, 12].map((x) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.7" />))}
  </svg>
);
export const LinkIcon = () => (
  <Icon size={20}>
    <path d="M10 14a4.5 4.5 0 0 0 6.4 0l3-3A4.5 4.5 0 0 0 13 4.6l-1 1M14 10a4.5 4.5 0 0 0-6.4 0l-3 3A4.5 4.5 0 0 0 11 19.4l1-1" />
  </Icon>
);
export const CheckIcon = () => (
  <Icon size={18}>
    <path d="m4 12.5 5.5 5.5L20 6.5" strokeWidth="3" />
  </Icon>
);
export const CloseIcon = () => (
  <Icon size={18}>
    <path d="M5 5l14 14M19 5 5 19" />
  </Icon>
);
export const PlayIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M3 1.5v13l11-6.5z" />
  </svg>
);
export const PauseIcon = () => (
  <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M3 2h3.5v12H3zM9.5 2H13v12H9.5z" />
  </svg>
);
