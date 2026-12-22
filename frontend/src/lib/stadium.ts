/**
 * Geometry of a running track: two straights joined by two half-circle bends.
 *
 * `t` runs from 0 to 1 around one lap. As on a real track, a lap starts at the
 * finish line (the end of the home straight) and goes anticlockwise. In a tall
 * box the whole track is turned a quarter, so it still fills the space.
 */
export interface Stadium {
  width: number;
  height: number;
  /** Length of each straight. */
  straight: number;
  /** Bend radius of the reference line. */
  radius: number;
  upright: boolean;
}

export interface TrackPoint {
  x: number;
  y: number;
  /** Unit vector pointing away from the infield. */
  nx: number;
  ny: number;
}

export function makeStadium(width: number, height: number, margin: number): Stadium {
  const long = Math.max(width, height) - margin * 2;
  const short = Math.min(width, height) - margin * 2;
  return {
    width,
    height,
    straight: Math.max(0, long - short),
    radius: Math.max(1, short / 2),
    upright: height > width,
  };
}

export function pointAt(s: Stadium, t: number, offset = 0): TrackPoint {
  const { straight: L, radius: R } = s;
  const bend = Math.PI * R;
  let d = (((t % 1) + 1) % 1) * (2 * L + 2 * bend);
  let u: number;
  let v: number;
  let nu: number;
  let nv: number;
  if (d < bend) {
    const a = Math.PI / 2 - d / R;
    nu = Math.cos(a);
    nv = Math.sin(a);
    u = L / 2 + R * nu;
    v = R * nv;
  } else if ((d -= bend) < L) {
    nu = 0;
    nv = -1;
    u = L / 2 - d;
    v = -R;
  } else if ((d -= L) < bend) {
    const a = -Math.PI / 2 - d / R;
    nu = Math.cos(a);
    nv = Math.sin(a);
    u = -L / 2 + R * nu;
    v = R * nv;
  } else {
    d -= bend;
    nu = 0;
    nv = 1;
    u = -L / 2 + d;
    v = R;
  }
  u += nu * offset;
  v += nv * offset;
  const cx = s.width / 2;
  const cy = s.height / 2;
  return s.upright
    ? { x: cx - v, y: cy + u, nx: -nv, ny: nu }
    : { x: cx + u, y: cy + v, nx: nu, ny: nv };
}

/** SVG path along the track from `t0` to `t1`, `offset` px outside the reference line. */
export function arcPath(s: Stadium, t0: number, t1: number, offset = 0): string {
  const steps = Math.max(2, Math.ceil((t1 - t0) * 160));
  let d = "";
  for (let i = 0; i <= steps; i += 1) {
    // Stop a hair short of a full lap so the end does not wrap to the start.
    const t = Math.min(t0 + ((t1 - t0) * i) / steps, 0.99999);
    const p = pointAt(s, t, offset);
    d += `${i === 0 ? "M" : "L"}${p.x.toFixed(2)} ${p.y.toFixed(2)}`;
  }
  return d;
}

export function ringPath(s: Stadium, offset = 0): string {
  return `${arcPath(s, 0, 1, offset)}Z`;
}

/** Nearest lap position to a point, and its signed distance from the reference line. */
export function locate(s: Stadium, x: number, y: number): { t: number; offset: number } {
  let best = Infinity;
  let bestT = 0;
  for (let i = 0; i < 732; i += 1) {
    const t = i / 732;
    const p = pointAt(s, t);
    const dist = (p.x - x) ** 2 + (p.y - y) ** 2;
    if (dist < best) {
      best = dist;
      bestT = t;
    }
  }
  const p = pointAt(s, bestT);
  return { t: bestT, offset: (x - p.x) * p.nx + (y - p.y) * p.ny };
}
