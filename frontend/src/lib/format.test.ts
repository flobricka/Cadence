import { describe, expect, it } from "vitest";

import {
  formatDuration,
  formatGapSeconds,
  formatKm,
  formatPace,
  formatPaceGap,
} from "./format";

describe("format helpers", () => {
  it("formats distance and duration", () => {
    expect(formatKm(5020)).toBe("5.02 km");
    expect(formatDuration(1140)).toBe("19:00");
    expect(formatDuration(5400)).toBe("1:30:00");
  });

  it("formats pace and gaps", () => {
    expect(formatPace(288)).toBe("4:48/km");
    expect(formatGapSeconds(45)).toBe("+0:45");
    expect(formatGapSeconds(-12)).toBe("−0:12");
    expect(formatPaceGap(3.4)).toMatch(/\+3\.4 s\/km/);
  });
});
