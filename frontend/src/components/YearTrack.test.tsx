import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Heatmap } from "../api/types";
import { YearTrack } from "./YearTrack";

vi.mock("../api/client", () => ({ api: { listActivities: vi.fn(async () => ({ items: [], total: 0 })) } }));

function heatmap(year: number, metres: number): Heatmap {
  const days = Array.from({ length: 365 }, (_, i) => {
    const d = new Date(year, 0, i + 1);
    const day = `${year}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { day, distance_m: metres, duration_s: 600, elevation_m: 10, count: 1 };
  });
  return {
    year,
    days,
    current_streak: 0,
    longest_streak: 0,
    quiet_weeks: 0,
    total_distance_m: metres * 365,
    total_duration_s: 0,
    total_activities: 365,
  };
}

const show = (lens?: "climb") =>
  render(
    <MemoryRouter>
      <YearTrack heatmap={heatmap(2023, 2000)} previous={heatmap(2022, 1000)} lens={lens} laps={[]} onYear={() => undefined} />
    </MemoryRouter>,
  );

afterEach(() => {
  document.documentElement.dataset.motion = "off";
});

describe("YearTrack", () => {
  it("rewinds to a day and compares it with the year before", () => {
    show();
    expect(screen.getByText("730")).toBeInTheDocument();
    expect(screen.getByText("365 km ahead of 2022")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Rewind the year"), { target: { value: "10" } });
    expect(screen.getByText("20")).toBeInTheDocument();
    expect(screen.getByText("10 km ahead of 2022")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Whole year" }));
    expect(screen.getByText("730")).toBeInTheDocument();
  });

  it("shows climb through the climb lens", () => {
    show("climb");
    expect(screen.getByText("3,650")).toBeInTheDocument();
  });

  it("starts on the line when motion is on", () => {
    document.documentElement.dataset.motion = "full";
    show();
    expect(screen.queryByText("730")).not.toBeInTheDocument();
  });
});
