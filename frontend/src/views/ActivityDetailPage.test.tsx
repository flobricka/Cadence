import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ActivityDetail } from "../api/types";
import { ActivityDetailPage } from "./ActivityDetailPage";

const { getActivity, getRivals } = vi.hoisted(() => ({ getActivity: vi.fn(), getRivals: vi.fn() }));
vi.mock("../api/client", () => ({ api: { getActivity, getRivals } }));

const base: ActivityDetail = {
  id: 7,
  garmin_activity_id: null,
  sport: "strength",
  title: "Strength, core",
  start_time: "2026-11-14T07:00:00Z",
  duration_s: 2938,
  moving_time_s: 2900,
  distance_m: null,
  elevation_gain_m: null,
  elevation_loss_m: null,
  avg_hr: 101,
  max_hr: 125,
  avg_pace_s_per_km: null,
  avg_cadence: null,
  max_cadence: null,
  best_pace_s_per_km: null,
  calories: 240,
  source: "csv",
  has_streams: false,
  notes: null,
  raw_summary: null,
  stream: null,
};

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/activities/7"]}>
      <Routes>
        <Route path="/activities/:id" element={<ActivityDetailPage />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe("ActivityDetailPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getRivals.mockResolvedValue({ last: null, best: null });
  });

  it("claims nothing about zones or splits it has no data for", async () => {
    getActivity.mockResolvedValue(base);
    renderPage();
    expect(await screen.findByRole("heading", { name: "Strength, core" })).toBeInTheDocument();
    expect(screen.queryByText(/zone/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/half/i)).not.toBeInTheDocument();
  });

  it("writes its headings from the recording", async () => {
    const lap = (pace: number) => ({ distance_m: 1000, duration_s: pace, pace_s_per_km: pace });
    getActivity.mockResolvedValue({
      ...base,
      sport: "running",
      title: "Easy run",
      distance_m: 4000,
      avg_pace_s_per_km: 320,
      stream: {
        splits: [lap(330), lap(330), lap(310), lap(310)],
        sample_count: 4,
        series: { distance: [0, 1300, 2600, 4000], hr: [130, 132, 135, 158], pace: [330, 330, 310, 310] },
      },
    });
    renderPage();
    expect(
      await screen.findByRole("heading", { name: "Second half 20 s per km faster" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "75% of the time in zone 2" })).toBeInTheDocument();
  });

  it("offers a retry when loading fails", async () => {
    getActivity.mockRejectedValueOnce(new Error("Server is away")).mockResolvedValueOnce(base);
    renderPage();
    expect(await screen.findByText("Server is away")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByRole("heading", { name: "Strength, core" })).toBeInTheDocument();
  });
});
