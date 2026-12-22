import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { AiProposal, TrainingPlan } from "../api/types";
import { AuthProvider } from "../auth/AuthContext";
import { TrainingPlanPage } from "./TrainingPlanPage";

const basePlan: TrainingPlan = {
  id: 1,
  name: "5-week rebuild",
  description: "Aerobic base",
  start_date: "2025-10-06",
  end_date: "2025-11-09",
  status: "active",
  created_at: "2025-10-01T00:00:00Z",
  updated_at: "2025-10-01T00:00:00Z",
  sessions: [
    {
      id: 10,
      week_number: 1,
      day_of_week: 1,
      focus: "Easy aerobic",
      planned_distance_m: 8000,
      planned_duration_s: 2700,
      zones: "Z2",
      notes: null,
      completed_activity_id: null,
      created_at: "2025-10-01T00:00:00Z",
    },
  ],
};

const pendingProposal: AiProposal = {
  id: 42,
  user_id: 1,
  training_plan_id: 1,
  status: "pending",
  title: "Temper the volume spike",
  summary: "Volume is up.",
  reason: "A sudden >20% weekly volume jump raises injury risk.",
  evidence: [
    {
      type: "weekly_volume_delta",
      label: "Weekly volume jump",
      value: 0.25,
      detail: "+25%",
    },
  ],
  proposed_changes: [
    {
      session_id: 10,
      before: { planned_distance_m: 8000, zones: "Z2", focus: "Easy aerobic" },
      after: {
        planned_distance_m: 6800,
        zones: "Z1–Z2",
        focus: "Easy recovery (volume control)",
      },
    },
  ],
  previous_snapshot: null,
  rejection_note: null,
  created_at: "2026-12-21T12:00:00Z",
  reviewed_at: null,
  undone_at: null,
};

const acceptedProposal: AiProposal = {
  ...pendingProposal,
  id: 43,
  status: "accepted",
  title: "Dial back for elevated fatigue",
  reviewed_at: "2026-12-20T12:00:00Z",
  previous_snapshot: {
    sessions: [{ id: 10, planned_distance_m: 8000, focus: "Easy aerobic", zones: "Z2" }],
  },
};

const { apiMock } = vi.hoisted(() => ({
  apiMock: {
    me: vi.fn(async () => ({
      id: 1,
      username: "florian",
      display_name: "Florian",
      created_at: "2025-01-01T00:00:00Z",
    })),
    login: vi.fn(),
    logout: vi.fn(async () => ({ detail: "Logged out" })),
    listTrainingPlans: vi.fn(),
    listProposals: vi.fn(),
    generateProposals: vi.fn(),
    acceptProposal: vi.fn(),
    rejectProposal: vi.fn(),
    undoProposal: vi.fn(),
  },
}));

vi.mock("../api/client", () => ({
  api: apiMock,
  ApiError: class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.status = status;
    }
  },
}));

function renderPage() {
  return render(
    <MemoryRouter>
      <AuthProvider>
        <TrainingPlanPage />
      </AuthProvider>
    </MemoryRouter>,
  );
}

describe("TrainingPlanPage proposals", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.listTrainingPlans.mockResolvedValue({ items: [basePlan], total: 1 });
    apiMock.listProposals.mockResolvedValue({
      items: [pendingProposal, acceptedProposal],
      total: 2,
    });
    apiMock.generateProposals.mockResolvedValue({
      items: [pendingProposal],
      created: 1,
      detail: "Created 1 pending proposal(s)",
    });
    apiMock.acceptProposal.mockResolvedValue({
      ...pendingProposal,
      status: "accepted",
      reviewed_at: "2026-12-21T13:00:00Z",
      previous_snapshot: {
        sessions: [{ id: 10, planned_distance_m: 8000 }],
      },
    });
    apiMock.rejectProposal.mockResolvedValue({
      ...pendingProposal,
      status: "rejected",
      reviewed_at: "2026-12-21T13:00:00Z",
    });
    apiMock.undoProposal.mockResolvedValue({
      ...acceptedProposal,
      status: "undone",
      undone_at: "2026-12-21T14:00:00Z",
    });
  });

  it("loads proposals and shows pending diffs", async () => {
    renderPage();
    const section = await screen.findByLabelText("Coaching proposals");
    expect(within(section).getByRole("heading", { name: "1 coaching suggestion" })).toBeInTheDocument();
    expect(within(section).getByText("Temper the volume spike")).toBeInTheDocument();
    expect(within(section).getByLabelText("Evidence")).toHaveTextContent("Weekly volume jump");
    expect(within(section).getByText("8 km")).toBeInTheDocument();
    expect(within(section).getByText("6.8 km")).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Accept" })).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Reject" })).toBeInTheDocument();
    expect(within(section).getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("opens on the calendar's current week, not always the first", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date(2025, 9, 22, 9) });
    try {
      apiMock.listTrainingPlans.mockResolvedValue({
        items: [
          {
            ...basePlan,
            sessions: [1, 2, 3, 4, 5].map((week) => ({
              ...basePlan.sessions[0]!,
              id: week,
              week_number: week,
            })),
          },
        ],
        total: 1,
      });
      renderPage();
      expect(await screen.findByRole("heading", { name: "Week 3 of 5" })).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("generates suggestions on click", async () => {
    const user = userEvent.setup();
    apiMock.listProposals
      .mockResolvedValueOnce({ items: [], total: 0 })
      .mockResolvedValueOnce({ items: [pendingProposal], total: 1 });

    renderPage();
    expect(await screen.findByText(/Nothing waiting/i)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Check for suggestions" }));
    await waitFor(() => expect(apiMock.generateProposals).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Temper the volume spike")).toBeInTheDocument();
  });

  it("accepts a proposal and refreshes the plan", async () => {
    const user = userEvent.setup();
    const updatedPlan: TrainingPlan = {
      ...basePlan,
      sessions: [
        {
          id: 10,
          week_number: 1,
          day_of_week: 1,
          focus: "Easy recovery (volume control)",
          planned_distance_m: 6800,
          planned_duration_s: 2700,
          zones: "Z1–Z2",
          notes: null,
          completed_activity_id: null,
          created_at: "2025-10-01T00:00:00Z",
        },
      ],
    };
    apiMock.listTrainingPlans.mockImplementation(async () => {
      if (apiMock.acceptProposal.mock.calls.length > 0) {
        return { items: [updatedPlan], total: 1 };
      }
      return { items: [basePlan], total: 1 };
    });
    apiMock.listProposals.mockImplementation(async () => {
      if (apiMock.acceptProposal.mock.calls.length > 0) {
        return {
          items: [
            {
              ...pendingProposal,
              status: "accepted" as const,
              reviewed_at: "2026-12-21T13:00:00Z",
            },
          ],
          total: 1,
        };
      }
      return { items: [pendingProposal], total: 1 };
    });

    renderPage();
    await screen.findByText("Temper the volume spike");
    expect(screen.getByRole("button", { name: "Accept" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Accept" }));

    await waitFor(() => expect(apiMock.acceptProposal).toHaveBeenCalledWith(42));
    await waitFor(() => {
      expect(screen.queryByRole("button", { name: "Accept" })).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
    const sessionTable = screen.getAllByRole("table").at(-1);
    expect(sessionTable).toBeTruthy();
    expect(within(sessionTable as HTMLElement).getByText("Easy recovery (volume control)")).toBeInTheDocument();
  });

  it("rejects without mutating via accept", async () => {
    const user = userEvent.setup();
    apiMock.listProposals
      .mockResolvedValueOnce({ items: [pendingProposal], total: 1 })
      .mockResolvedValueOnce({ items: [], total: 0 });

    renderPage();
    await screen.findByText("Temper the volume spike");
    await user.click(screen.getByRole("button", { name: "Reject" }));

    await waitFor(() => expect(apiMock.rejectProposal).toHaveBeenCalledWith(42));
    expect(apiMock.acceptProposal).not.toHaveBeenCalled();
    expect(await screen.findByText(/Nothing waiting/i)).toBeInTheDocument();
  });

  it("undos an accepted proposal and refreshes the plan", async () => {
    const user = userEvent.setup();
    apiMock.listProposals.mockResolvedValue({
      items: [acceptedProposal],
      total: 1,
    });

    renderPage();
    const undo = await screen.findByRole("button", { name: "Undo" });
    const row = undo.closest(".accepted");
    expect(row).not.toBeNull();
    expect(within(row as HTMLElement).getByText(/Dial back for elevated fatigue/i)).toBeInTheDocument();

    await user.click(undo);
    await waitFor(() => expect(apiMock.undoProposal).toHaveBeenCalledWith(43));
    await waitFor(() => expect(apiMock.listTrainingPlans).toHaveBeenCalledTimes(2));
  });
});
