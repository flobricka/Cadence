/**
 * Kilometres or miles. The API always speaks metres and seconds per kilometre;
 * everything shown goes through here. The choice is one value for the whole
 * app, and AppShell redraws the page when it changes.
 */
export type Unit = "km" | "mi";

const METRES: Record<Unit, number> = { km: 1000, mi: 1609.344 };

let unit: Unit = "km";

export function currentUnit(): Unit {
  return unit;
}

export function setUnit(next: Unit): void {
  unit = next;
}

/** Metres in one kilometre or mile. */
export function unitMetres(): number {
  return METRES[unit];
}

export function toUnit(metres: number): number {
  return metres / METRES[unit];
}

/** Seconds per kilometre to seconds per chosen unit. */
export function paceInUnit(secondsPerKm: number): number {
  return secondsPerKm * (METRES[unit] / 1000);
}

/** Heights: metres with kilometres, feet with miles. */
export function heightUnit(): "m" | "ft" {
  return unit === "km" ? "m" : "ft";
}

export function toHeight(metres: number): number {
  return unit === "km" ? metres : metres / 0.3048;
}
