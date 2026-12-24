import { useEffect, useState } from "react";

import { movesOnRequest } from "../lib/motion";

const EACH = 260;

/**
 * A watch that shows what a send is doing: the bezel turns while Garmin is
 * asked, then one card per workout drops onto the dial.
 */
export function WatchSend({ sent }: { sent: number | null }) {
  const [landed, setLanded] = useState(0);
  const cards = Math.min(sent ?? 0, 6);

  useEffect(() => {
    if (!sent || !movesOnRequest()) {
      setLanded(sent ?? 0);
      return;
    }
    setLanded(0);
    let n = 0;
    const timer = window.setInterval(() => {
      n += 1;
      setLanded(n >= cards ? sent : n);
      if (n >= cards) window.clearInterval(timer);
    }, EACH);
    return () => window.clearInterval(timer);
  }, [sent, cards]);

  return (
    <svg className="watch" data-busy={sent == null} viewBox="0 0 96 96" width={96} height={96} aria-hidden="true">
      <rect x={34} y={0} width={28} height={96} rx={7} fill="currentColor" opacity={0.35} />
      <circle cx={48} cy={48} r={33} fill="#fff" />
      <circle className="watch-ring" cx={48} cy={48} r={33} pathLength={1} />
      <text x={48} y={49} fill="#12263a" fontSize={26} fontWeight={680} textAnchor="middle" dominantBaseline="central">
        {sent == null ? "" : landed}
      </text>
      {Array.from({ length: cards }, (_, i) => (
        <rect
          key={i}
          className="watch-card"
          x={35}
          y={41}
          width={26}
          height={14}
          rx={3}
          style={{ animationDelay: `${i * EACH}ms`, ["--from" as string]: i % 2 ? "-58px" : "58px" }}
        />
      ))}
    </svg>
  );
}
