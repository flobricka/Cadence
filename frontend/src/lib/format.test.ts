import { describe, expect, it } from "vitest";

import {
  formatDuration,
  formatGapSeconds,
  formatDistanceExact,
  formatPace,
  formatPaceGap,
} from "./format";

describe("format helpers", () => {
  it("formats distance and duration", () => {
    expect(formatDistanceExact(5020)).toBe("5.02 km");
    expect(formatDuration(1140)).toBe("19:00");
    expect(formatDuration(5400)).toBe("1:30:00");
  });

  it("formats pace and gaps", () => {
    expect(formatPace(288)).toBe("4:48/km");
    expect(formatGapSeconds(45)).toBe("+0:45");
    expect(formatGapSeconds(-12)).toBe("−0:12");
    expect(formatPaceGap(3.4)).toBe("+3.4 s/km");
    expect(formatPaceGap(11.1)).toBe("+11.1 s/km");
    expect(formatPaceGap(11.96)).toBe("+12.0 s/km");
    expect(formatPaceGap(-2.25)).toBe("−2.3 s/km");
  });
});
