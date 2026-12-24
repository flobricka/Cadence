import { flushSync } from "react-dom";

import { easeInOut, movesByItself } from "./motion";

const LANES = 5;
const MS = 640;
const FRAMES = 24;

/** How far lane `i` has got, 0 to 1, when the whole change is at `k`. */
function reach(i: number, k: number): number {
  const delay = [0.16, 0, 0.24, 0.08, 0.3][i] ?? 0;
  return easeInOut(Math.max(0, Math.min(1, (k - delay) / (1 - 0.3))));
}

/** The part of the screen the next page covers: one step per lane. */
export function laneClip(k: number, backwards = false): string {
  const at = (x: number) => `${((backwards ? 1 - x : x) * 100).toFixed(2)}%`;
  const points = [`${at(0)} 0%`];
  for (let i = 0; i < LANES; i += 1) {
    const x = at(reach(i, k));
    points.push(`${x} ${(i / LANES) * 100}%`, `${x} ${((i + 1) / LANES) * 100}%`);
  }
  points.push(`${at(0)} 100%`);
  return `polygon(${points.join(", ")})`;
}

/**
 * Changes section the way runners change ends: the next page comes in along
 * five lanes, one a little ahead of the other. Browsers without view
 * transitions, and anyone who wants less motion, get a plain page change.
 */
export function laneChange(update: () => void, backwards = false): void {
  if (!document.startViewTransition || !movesByItself()) {
    update();
    return;
  }
  const lines = document.createElement("div");
  lines.className = "lane-lines";
  lines.setAttribute("aria-hidden", "true");
  for (let i = 0; i < LANES; i += 1) lines.append(document.createElement("i"));

  const root = document.documentElement;
  root.classList.add("lane-changing");
  const transition = document.startViewTransition(() => {
    flushSync(update);
    document.body.append(lines);
  });
  transition.ready
    .then(() => {
      const steps = Array.from({ length: FRAMES + 1 }, (_, n) => n / FRAMES);
      root.animate(
        { clipPath: steps.map((k) => laneClip(k, backwards)) },
        { duration: MS, pseudoElement: "::view-transition-new(root)" },
      );
      [...lines.children].forEach((line, i) => {
        line.animate(
          {
            transform: steps.map((k) => {
              const x = reach(i, k) * 100;
              return `translateX(${backwards ? 100 - x : x}vw)`;
            }),
          },
          { duration: MS, fill: "both" },
        );
      });
    })
    .catch(() => {
      /* Interrupted by the next change; the page itself is already there. */
    });
  void transition.finished.finally(() => {
    lines.remove();
    root.classList.remove("lane-changing");
  });
}
