import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthProvider } from "./AuthContext";
import { LoginPage } from "./LoginPage";

const { ApiErrorMock, apiMock, passkeyMocks } = vi.hoisted(() => {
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
      passkeyLoginOptions: vi.fn(),
      passkeyLoginVerify: vi.fn(),
    },
    passkeyMocks: {
      passkeysSupported: vi.fn(() => true),
      describePasskeyError: vi.fn(() => "Passkey ceremony was cancelled or timed out."),
      authenticateWithPasskey: vi.fn(),
    },
  };
});

vi.mock("../api/client", () => ({
  ApiError: ApiErrorMock,
  api: apiMock,
}));

vi.mock("../lib/passkeys", () => ({
  passkeysSupported: passkeyMocks.passkeysSupported,
  describePasskeyError: passkeyMocks.describePasskeyError,
  authenticateWithPasskey: passkeyMocks.authenticateWithPasskey,
  registerPasskey: vi.fn(),
}));

describe("LoginPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    passkeyMocks.passkeysSupported.mockReturnValue(true);
    apiMock.me.mockImplementation(async () => {
      throw new ApiErrorMock(401, "Authentication required");
    });
  });

  it("renders the Cadence sign-in form with passkey button", async () => {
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
    expect(screen.getByRole("button", { name: "Sign in with passkey" })).toBeEnabled();

    await userEvent.type(screen.getByLabelText("Username"), "florian");
    await userEvent.type(screen.getByLabelText("Password"), "secret");
    expect(screen.getByRole("button", { name: "Sign in" })).toBeEnabled();
  });

  it("signs in with a passkey and surfaces cancellation errors", async () => {
    passkeyMocks.authenticateWithPasskey.mockRejectedValueOnce(
      new DOMException("The operation was aborted.", "NotAllowedError"),
    );

    render(
      <MemoryRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    await userEvent.click(
      await screen.findByRole("button", { name: "Sign in with passkey" }),
    );

    await waitFor(() => {
      expect(passkeyMocks.authenticateWithPasskey).toHaveBeenCalled();
    });
    expect(
      await screen.findByText(/Passkey ceremony was cancelled or timed out/i),
    ).toBeInTheDocument();
  });

  it("hides the passkey button when WebAuthn is unsupported", async () => {
    passkeyMocks.passkeysSupported.mockReturnValue(false);

    render(
      <MemoryRouter>
        <AuthProvider>
          <LoginPage />
        </AuthProvider>
      </MemoryRouter>,
    );

    expect(await screen.findByRole("heading", { name: "Cadence" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Sign in with passkey" })).not.toBeInTheDocument();
    expect(screen.getByText(/Passkeys are not supported/i)).toBeInTheDocument();
  });
});
