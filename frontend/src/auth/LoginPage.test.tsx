import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "./AuthContext";
import { LoginPage } from "./LoginPage";

const { ApiErrorMock, apiMock } = vi.hoisted(() => {
  class ApiErrorMock extends Error {
    status: number;
    constructor(status: number, message: string) {
      super(message);
      this.name = "ApiError";
      this.status = status;
    }
  }
  return {
    ApiErrorMock,
    apiMock: {
      me: vi.fn(async () => {
        throw new ApiErrorMock(401, "Authentication required");
      }),
      login: vi.fn(async () => ({
        id: 1,
        username: "florian",
        display_name: "Florian",
        created_at: "2025-01-01T00:00:00Z",
      })),
      logout: vi.fn(async () => ({ detail: "Logged out" })),
    },
  };
});

vi.mock("../api/client", () => ({
  ApiError: ApiErrorMock,
  api: apiMock,
}));

describe("LoginPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiMock.me.mockImplementation(async () => {
      throw new ApiErrorMock(401, "Authentication required");
    });
  });

  it("renders the Cadence sign-in form", async () => {
    render(
      <MemoryRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { name: "Cadence" })).toBeInTheDocument();
    expect(screen.getByLabelText("Username")).toBeInTheDocument();
    expect(screen.getByLabelText("Password")).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Username"), "florian");
    await userEvent.type(screen.getByLabelText("Password"), "secret");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  });
});
