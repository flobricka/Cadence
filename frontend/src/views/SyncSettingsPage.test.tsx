import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { GarminStatus } from "../api/types";
import { AuthProvider } from "../auth/AuthContext";
import { SyncSettingsPage } from "./SyncSettingsPage";

const disconnectedStatus: GarminStatus = {
  connection: "disconnected",
  key_expires_at: null,
  key_set_at: null,
  token_cached: false,
  token_expires_at: null,
  last_sync_at: null,
  last_sync_status: "never",
  last_sync: null,
  archive_count: 12,
  archive_distance_m: 42000,
  health: [
    {
      key: "vo2max",
      label: "VO2max series",
      state: "unavailable",
      detail: "Connect a Garmin Personal API key to sync this metric.",
      last_day: null,
      age_days: null,
    },
  ],
  sync_in_progress: false,
};

const connectedPending: GarminStatus = {
  connection: "connected",
  key_expires_at: "2027-03-21T00:00:00Z",
  key_set_at: "2026-12-21T00:00:00Z",
  token_cached: true,
  token_expires_at: "2026-12-22T00:00:00Z",
  last_sync_at: null,
  last_sync_status: "never",
  last_sync: null,
  archive_count: 12,
  archive_distance_m: 42000,
  health: [
    {
      key: "vo2max",
      label: "VO2max series",
      state: "pending",
      detail: "Waiting on the next Garmin pull for this metric.",
      last_day: null,
      age_days: null,
    },
  ],
  sync_in_progress: false,
};

const connectedSynced: GarminStatus = {
  connection: "connected",
  key_expires_at: null,
  key_set_at: "2026-12-21T00:00:00Z",
  token_cached: true,
  token_expires_at: null,
  last_sync_at: "2026-12-21T13:52:00Z",
  last_sync_status: "succeeded",
  last_sync: {
    id: 1,
    status: "succeeded",
    started_at: "2026-12-21T13:50:00Z",
    finished_at: "2026-12-21T13:52:00Z",
    activities_fetched: 2,
    activities_created: 1,
    activities_upgraded: 1,
    health_days_synced: 3,
    error_summary: null,
    lookback_days: 14,
  },
  archive_count: 14,
  archive_distance_m: 50000,
  health: [
    {
      key: "sleep",
      label: "Sleep summary",
      state: "confirmed",
      detail: "Confirmed from last successful pull.",
      last_day: "2026-12-21",
      age_days: 0,
    },
  ],
  sync_in_progress: false,
};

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
      me: vi.fn(async () => ({
        id: 1,
        username: "florian",
        display_name: "Florian",
        created_at: "2025-01-01T00:00:00Z",
      })),
      login: vi.fn(),
      logout: vi.fn(async () => ({ detail: "Logged out" })),
      garminStatus: vi.fn(),
      storeGarminKey: vi.fn(),
      deleteGarminKey: vi.fn(),
      syncGarmin: vi.fn(),
      listActivities: vi.fn(),
      importCsv: vi.fn(),
      importFit: vi.fn(),
      exportJson: vi.fn(),
      getHeatmap: vi.fn(),
      listPasskeys: vi.fn(async () => ({
        items: [] as Array<{
          id: number;
          label: string | null;
          created_at: string;
          last_used_at: string | null;
        }>,
      })),
      revokePasskey: vi.fn(async () => undefined),
      passkeyRegisterOptions: vi.fn(),
      passkeyRegisterVerify: vi.fn(),
      listMcpTokens: vi.fn(async () => ({
        items: [] as Array<{
          id: number;
          label: string;
          token_prefix: string;
          scopes: string[];
          created_at: string;
          last_used_at: string | null;
          expires_at: string | null;
          revoked_at: string | null;
        }>,
      })),
      createMcpToken: vi.fn(),
      revokeMcpToken: vi.fn(),
      garminPushStatus: vi.fn(),
      garminPushConnect: vi.fn(),
      garminPushVerifyMfa: vi.fn(),
      garminPushImportToken: vi.fn(),
      garminPushDisconnect: vi.fn(),
    },
  };
});

const passkeyLib = vi.hoisted(() => ({
  passkeysSupported: vi.fn(() => true),
  describePasskeyError: vi.fn((err: unknown) =>
    err instanceof Error ? err.message : "Passkey failed",
  ),
  registerPasskey: vi.fn(),
  authenticateWithPasskey: vi.fn(),
}));

vi.mock("../api/client", () => ({
  ApiError: ApiErrorMock,
  api: apiMock,
}));

vi.mock("../lib/passkeys", () => passkeyLib);

describe("SyncSettingsPage Garmin flows", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    passkeyLib.passkeysSupported.mockReturnValue(true);
    apiMock.listPasskeys.mockResolvedValue({ items: [] });
    apiMock.listMcpTokens.mockResolvedValue({ items: [] });
    apiMock.garminPushStatus.mockResolvedValue({
      status: "disconnected",
      source: null,
      expires_at: null,
      updated_at: null,
    });
    apiMock.garminStatus.mockResolvedValue(disconnectedStatus);
    apiMock.storeGarminKey.mockResolvedValue({
      detail: "Garmin Personal API key stored encrypted at rest.",
      connection: "connected",
      key_expires_at: "2027-03-21T00:00:00Z",
      validated: true,
    });
    apiMock.deleteGarminKey.mockResolvedValue({
      detail: "Garmin Personal API key and cached bearer token wiped.",
      connection: "disconnected",
      key_expires_at: null,
      validated: false,
    });
    apiMock.syncGarmin.mockResolvedValue({
      detail: "Synced 2 activities (1 created, 1 upgraded); 3 health days.",
      run: connectedSynced.last_sync,
    });
  });

  function renderPage() {
    return render(
      <MemoryRouter>
        <AuthProvider>
          <SyncSettingsPage />
        </AuthProvider>
      </MemoryRouter>,
    );
  }

  it("connects a Personal API key without echoing it back", async () => {
    apiMock.storeGarminKey.mockImplementation(async () => {
      apiMock.garminStatus.mockResolvedValue(connectedPending);
      return {
        detail: "Garmin Personal API key stored encrypted at rest.",
        connection: "connected" as const,
        key_expires_at: "2027-03-21T00:00:00Z",
        validated: true,
      };
    });

    renderPage();
    expect(await screen.findByText("Garmin Personal API")).toBeInTheDocument();

    const keyInput = screen.getByLabelText("Garmin Personal API key");
    await userEvent.type(keyInput, "super-secret-garmin-key");
    const personal = screen.getByLabelText(/^Garmin$/i);
    await userEvent.click(within(personal).getByRole("button", { name: "Connect" }));

    await waitFor(() => {
      expect(apiMock.storeGarminKey).toHaveBeenCalledWith(
        "super-secret-garmin-key",
        null,
      );
    });
    expect(screen.queryByDisplayValue("super-secret-garmin-key")).not.toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Disconnect" })).toBeInTheDocument();
    expect(screen.getAllByText(/Key stored encrypted/i).length).toBeGreaterThan(0);
  });

  it("deletes the Garmin key only after a second click", async () => {
    apiMock.garminStatus.mockResolvedValue(connectedPending);
    renderPage();

    await userEvent.click(await screen.findByRole("button", { name: "Disconnect" }));
    expect(apiMock.deleteGarminKey).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Keep" }));
    await userEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await userEvent.click(screen.getByRole("button", { name: "Delete the key" }));
    await waitFor(() => expect(apiMock.deleteGarminKey).toHaveBeenCalledTimes(1));
  });

  it("runs Sync now and updates the hero timestamp from the sync result", async () => {
    apiMock.garminStatus
      .mockResolvedValueOnce({
        ...connectedPending,
        key_expires_at: null,
        health: [],
      } satisfies GarminStatus)
      .mockResolvedValue(connectedSynced);

    renderPage();
    const syncButtons = await screen.findAllByRole("button", { name: "Sync now" });
    expect(syncButtons.length).toBeGreaterThan(0);
    await userEvent.click(syncButtons[0]!);

    await waitFor(() => {
      expect(apiMock.syncGarmin).toHaveBeenCalled();
    });
    expect(await screen.findByText(/Synced 2 activities/i)).toBeInTheDocument();
    expect((await screen.findAllByText("Up to date")).length).toBeGreaterThan(0);
  });

  it("registers and revokes a passkey with a confirmation step", async () => {
    passkeyLib.registerPasskey.mockImplementation(async () => {
      apiMock.listPasskeys.mockResolvedValue({
        items: [
          {
            id: 9,
            label: "iPhone Face ID",
            created_at: "2026-12-21T12:00:00Z",
            last_used_at: null,
          },
        ],
      });
      return {
        id: 9,
        label: "iPhone Face ID",
        created_at: "2026-12-21T12:00:00Z",
        last_used_at: null,
      };
    });
    apiMock.revokePasskey.mockImplementation(async () => {
      apiMock.listPasskeys.mockResolvedValue({ items: [] });
    });

    renderPage();
    expect(
      await screen.findByRole("heading", { name: "Passkeys" }),
    ).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("Passkey device label"), "iPhone Face ID");
    await userEvent.click(screen.getByRole("button", { name: "Register passkey" }));

    await waitFor(() => {
      expect(passkeyLib.registerPasskey).toHaveBeenCalledWith("iPhone Face ID");
    });
    expect(await screen.findByText("iPhone Face ID")).toBeInTheDocument();
    expect(screen.getByText(/Passkey registered/i)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Revoke" }));
    expect(apiMock.revokePasskey).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Revoke passkey" }));
    await waitFor(() => {
      expect(apiMock.revokePasskey).toHaveBeenCalledWith(9);
    });
    expect(await screen.findByText(/Passkey revoked/i)).toBeInTheDocument();
    expect(screen.getByText(/No passkeys registered yet/i)).toBeInTheDocument();
  });

  it("creates an MCP token once, copies it, then revokes from the list", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    apiMock.createMcpToken.mockImplementation(async () => {
      apiMock.listMcpTokens.mockResolvedValue({
        items: [
          {
            id: 3,
            label: "Claude desktop",
            token_prefix: "cad_mcp_Ab12",
            scopes: ["read:activities", "read:prs"],
            created_at: "2026-12-21T12:00:00Z",
            last_used_at: null,
            expires_at: null,
            revoked_at: null,
          },
        ],
      });
      return {
        id: 3,
        label: "Claude desktop",
        token_prefix: "cad_mcp_Ab12",
        scopes: ["read:activities", "read:prs"],
        created_at: "2026-12-21T12:00:00Z",
        last_used_at: null,
        expires_at: null,
        revoked_at: null,
        token: "cad_mcp_Ab12secret-token-value",
      };
    });
    apiMock.revokeMcpToken.mockImplementation(async () => {
      apiMock.listMcpTokens.mockResolvedValue({
        items: [
          {
            id: 3,
            label: "Claude desktop",
            token_prefix: "cad_mcp_Ab12",
            scopes: ["read:activities", "read:prs"],
            created_at: "2026-12-21T12:00:00Z",
            last_used_at: null,
            expires_at: null,
            revoked_at: "2026-12-21T13:00:00Z",
          },
        ],
      });
      return {
        id: 3,
        label: "Claude desktop",
        token_prefix: "cad_mcp_Ab12",
        scopes: ["read:activities", "read:prs"],
        created_at: "2026-12-21T12:00:00Z",
        last_used_at: null,
        expires_at: null,
        revoked_at: "2026-12-21T13:00:00Z",
      };
    });

    renderPage();
    expect(
      await screen.findByRole("heading", { name: "Read-only MCP access" }),
    ).toBeInTheDocument();

    await userEvent.type(screen.getByLabelText("MCP token label"), "Claude desktop");
    await userEvent.click(screen.getByLabelText("PRs & pace gaps"));
    await userEvent.click(screen.getByRole("button", { name: "Create token" }));

    await waitFor(() => {
      expect(apiMock.createMcpToken).toHaveBeenCalledWith({
        label: "Claude desktop",
        scopes: ["read:activities", "read:prs"],
        expires_at: null,
      });
    });

    expect(await screen.findByText("cad_mcp_Ab12secret-token-value")).toBeInTheDocument();
    expect(
      screen.getByText(/Copy this token now\. It will not be shown again/i),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Copy" }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith("cad_mcp_Ab12secret-token-value");
    });
    expect(await screen.findByRole("button", { name: "Copied" })).toBeInTheDocument();

    expect(screen.getByText(/Claude desktop/)).toBeInTheDocument();
    expect(screen.getByText(/cad_mcp_Ab12…/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Revoke" }));
    await userEvent.click(screen.getByRole("button", { name: "Revoke token" }));
    await waitFor(() => {
      expect(apiMock.revokeMcpToken).toHaveBeenCalledWith(3);
    });
    expect(await screen.findByText(/MCP token revoked/i)).toBeInTheDocument();
    expect(screen.getByText("Revoked")).toBeInTheDocument();
  });
});

describe("SyncSettingsPage Garmin Workout Push", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    passkeyLib.passkeysSupported.mockReturnValue(true);
    apiMock.listPasskeys.mockResolvedValue({ items: [] });
    apiMock.listMcpTokens.mockResolvedValue({ items: [] });
    apiMock.garminStatus.mockResolvedValue(disconnectedStatus);
    apiMock.garminPushStatus.mockResolvedValue({
      status: "disconnected",
      source: null,
      expires_at: null,
      updated_at: null,
    });
  });

  function renderPage() {
    return render(
      <MemoryRouter>
        <AuthProvider>
          <SyncSettingsPage />
        </AuthProvider>
      </MemoryRouter>,
    );
  }

  it("connects with inline MFA", async () => {
    const user = userEvent.setup();
    apiMock.garminPushConnect.mockResolvedValue({
      status: "pending_mfa",
      source: "credentials",
      expires_at: null,
      mfa_ticket: "ticket-abc",
    });
    apiMock.garminPushVerifyMfa.mockResolvedValue({
      status: "connected",
      source: "credentials",
      expires_at: null,
    });
    apiMock.garminPushStatus
      .mockResolvedValueOnce({
        status: "disconnected",
        source: null,
        expires_at: null,
        updated_at: null,
      })
      .mockResolvedValue({
        status: "connected",
        source: "credentials",
        expires_at: null,
        updated_at: "2026-12-24T00:00:00Z",
      });

    renderPage();
    const section = await screen.findByLabelText(/Garmin Workout Push/i);
    await user.click(within(section).getByRole("button", { name: "Connect" }));
    await user.type(screen.getByLabelText("Garmin account email"), "flo@example.com");
    await user.type(screen.getByLabelText("Garmin account password"), "secret-pass");
    await user.click(screen.getByRole("button", { name: "Continue" }));

    await waitFor(() => {
      expect(apiMock.garminPushConnect).toHaveBeenCalledWith("flo@example.com", "secret-pass");
    });

    await user.type(screen.getByLabelText("Garmin MFA code"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify" }));
    await waitFor(() => {
      expect(apiMock.garminPushVerifyMfa).toHaveBeenCalledWith("ticket-abc", "123456");
    });
    expect(await screen.findByText(/Garmin Workout Push connected/i)).toBeInTheDocument();
  });

  it("imports a token bundle without echoing secrets", async () => {
    const user = userEvent.setup();
    const secret = '{"di_token":"super-secret-token","di_refresh_token":"r","di_client_id":"c"}';
    apiMock.garminPushImportToken.mockResolvedValue({
      status: "connected",
      source: "token_bundle",
      expires_at: "2027-01-01T00:00:00Z",
    });
    apiMock.garminPushStatus
      .mockResolvedValueOnce({
        status: "disconnected",
        source: null,
        expires_at: null,
        updated_at: null,
      })
      .mockResolvedValue({
        status: "connected",
        source: "token_bundle",
        expires_at: "2027-01-01T00:00:00Z",
        updated_at: "2026-12-24T00:00:00Z",
      });

    renderPage();
    await screen.findByLabelText(/Garmin Workout Push/i);
    await user.click(screen.getByRole("button", { name: /OVH IP blocked/i }));
    const bundleInput = screen.getByLabelText("Garmin token bundle");
    // userEvent.type treats `{` as special keyboard syntax; fire change for JSON paste.
    fireEvent.change(bundleInput, { target: { value: secret } });
    await user.click(screen.getByRole("button", { name: "Import bundle" }));

    await waitFor(() => {
      expect(apiMock.garminPushImportToken).toHaveBeenCalledWith(secret);
    });
    await waitFor(() => {
      expect(apiMock.garminPushStatus.mock.calls.length).toBeGreaterThan(1);
    });
    const section = screen.getByLabelText(/Garmin Workout Push/i);
    expect(await within(section).findByText(/^Connected$/)).toBeInTheDocument();
    expect(within(section).getByText(/Token bundle active/i)).toBeInTheDocument();
    expect(screen.queryByText("super-secret-token")).not.toBeInTheDocument();
  });
});

