import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { UserSettings } from "../api/types";
import { DEFAULT_OVERVIEW, SettingsProvider, useSettings } from "./settings";
import { currentUnit, setUnit } from "./units";

const { getSettings, saveSettings } = vi.hoisted(() => ({ getSettings: vi.fn(), saveSettings: vi.fn() }));
vi.mock("../api/client", () => ({ api: { getSettings, saveSettings } }));

const saved: UserSettings = {
  goals: {
    "5K": { target_time_s: 1140, race_date: null },
    "10K": { target_time_s: 2400, race_date: null },
    "Half Marathon": { target_time_s: 5400, race_date: null },
  },
  interface: { kit: "munich", motion: "off", unit: "km", overview: DEFAULT_OVERVIEW, seen_bests: null },
};

let value: ReturnType<typeof useSettings>;
function Probe() {
  value = useSettings();
  return <p>{value.settings.interface.kit}</p>;
}

describe("SettingsProvider", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    setUnit("km");
    getSettings.mockResolvedValue(saved);
  });

  it("applies a change at once and puts it back when saving fails", async () => {
    render(<SettingsProvider><Probe /></SettingsProvider>);
    await waitFor(() => expect(value.ready).toBe(true));

    saveSettings.mockResolvedValueOnce({ ...saved, interface: { ...saved.interface, unit: "mi", kit: "lilac" } });
    await act(() => value.save({ interface: { unit: "mi", kit: "lilac" } }));
    expect(currentUnit()).toBe("mi");
    expect(document.documentElement.dataset.kit).toBe("lilac");

    saveSettings.mockRejectedValueOnce(new Error("offline"));
    await act(() => value.save({ interface: { kit: "tartan" } }).catch(() => undefined));
    expect(screen.getByText("lilac")).toBeInTheDocument();
    expect(document.documentElement.dataset.kit).toBe("lilac");
  });
});
