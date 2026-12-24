import type {
  AuthenticationResponseJSON,
  PublicKeyCredentialCreationOptionsJSON,
  PublicKeyCredentialRequestOptionsJSON,
  RegistrationResponseJSON,
} from "@simplewebauthn/browser";

import type {
  ActivityDetail,
  ActivityList,
  AiProposal,
  AiProposalGenerateResult,
  AiProposalList,
  ApiErrorBody,
  DashboardArchive,
  GarminKeyStored,
  GarminPushConnectResult,
  GarminPushConnectionStatus,
  GarminPushSessionResult,
  GarminPushWeekResult,
  GarminStatus,
  GarminSyncResult,
  Heatmap,
  ImportResult,
  McpScope,
  McpToken,
  McpTokenCreated,
  McpTokenList,
  Passkey,
  PasskeyList,
  PRReport,
  Rivals,
  SessionMove,
  TrainingPlan,
  TrainingPlanList,
  User,
  UserSettings,
  UserSettingsPatch,
} from "./types";

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

function detailMessage(body: ApiErrorBody | null, fallback: string): string {
  if (!body?.detail) return fallback;
  if (typeof body.detail === "string") return body.detail;
  if (Array.isArray(body.detail) && body.detail[0]?.msg) return String(body.detail[0].msg);
  return fallback;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }

  const response = await fetch(path, {
    ...init,
    headers,
    credentials: "include",
  });

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text) as unknown;
    } catch {
      payload = text;
    }
  }

  if (!response.ok) {
    const message = detailMessage(
      (payload && typeof payload === "object" ? (payload as ApiErrorBody) : null),
      response.statusText || "Request failed",
    );
    throw new ApiError(response.status, message);
  }

  return payload as T;
}

export const api = {
  me(): Promise<User> {
    return request<User>("/api/v1/auth/me");
  },

  login(username: string, password: string): Promise<User> {
    return request<User>("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
  },

  logout(): Promise<{ detail: string }> {
    return request("/api/v1/auth/logout", { method: "POST" });
  },

  listActivities(params: {
    page?: number;
    page_size?: number;
    sport?: string;
    date_from?: string;
    date_to?: string;
  } = {}): Promise<ActivityList> {
    const query = new URLSearchParams();
    if (params.page) query.set("page", String(params.page));
    if (params.page_size) query.set("page_size", String(params.page_size));
    if (params.sport) query.set("sport", params.sport);
    if (params.date_from) query.set("date_from", params.date_from);
    if (params.date_to) query.set("date_to", params.date_to);
    const suffix = query.toString() ? `?${query}` : "";
    return request<ActivityList>(`/api/v1/activities${suffix}`);
  },

  getActivity(id: number): Promise<ActivityDetail> {
    return request<ActivityDetail>(`/api/v1/activities/${id}`);
  },

  getRivals(id: number): Promise<Rivals> {
    return request<Rivals>(`/api/v1/activities/${id}/rivals`);
  },

  getSettings(): Promise<UserSettings> {
    return request<UserSettings>("/api/v1/settings");
  },

  saveSettings(patch: UserSettingsPatch): Promise<UserSettings> {
    return request<UserSettings>("/api/v1/settings", {
      method: "PATCH",
      body: JSON.stringify(patch),
    });
  },

  getPRs(): Promise<PRReport> {
    return request<PRReport>("/api/v1/prs");
  },

  getHeatmap(year: number, sport?: string): Promise<Heatmap> {
    const suffix = sport ? `&sport=${encodeURIComponent(sport)}` : "";
    return request<Heatmap>(`/api/v1/analytics/heatmap?year=${year}${suffix}`);
  },

  getDashboardArchive(params: {
    year_from?: number;
    year_to?: number;
    sport?: string;
  } = {}): Promise<DashboardArchive> {
    const query = new URLSearchParams();
    if (params.year_from != null) query.set("year_from", String(params.year_from));
    if (params.year_to != null) query.set("year_to", String(params.year_to));
    if (params.sport) query.set("sport", params.sport);
    const suffix = query.toString() ? `?${query}` : "";
    return request<DashboardArchive>(`/api/v1/dashboard/archive${suffix}`);
  },

  listTrainingPlans(status?: string): Promise<TrainingPlanList> {
    const suffix = status ? `?status=${encodeURIComponent(status)}` : "";
    return request<TrainingPlanList>(`/api/v1/training-plans${suffix}`);
  },

  getTrainingPlan(id: number): Promise<TrainingPlan> {
    return request<TrainingPlan>(`/api/v1/training-plans/${id}`);
  },

  moveSessions(planId: number, moves: SessionMove[]): Promise<TrainingPlan> {
    return request<TrainingPlan>(`/api/v1/training-plans/${planId}/sessions`, {
      method: "PATCH",
      body: JSON.stringify({ moves }),
    });
  },

  listProposals(status?: string): Promise<AiProposalList> {
    const suffix = status ? `?status=${encodeURIComponent(status)}` : "";
    return request<AiProposalList>(`/api/v1/coaching/proposals${suffix}`);
  },

  generateProposals(): Promise<AiProposalGenerateResult> {
    return request<AiProposalGenerateResult>("/api/v1/coaching/proposals/generate", {
      method: "POST",
    });
  },

  acceptProposal(id: number): Promise<AiProposal> {
    return request<AiProposal>(`/api/v1/coaching/proposals/${id}/accept`, {
      method: "POST",
    });
  },

  rejectProposal(id: number, rejectionNote?: string | null): Promise<AiProposal> {
    return request<AiProposal>(`/api/v1/coaching/proposals/${id}/reject`, {
      method: "POST",
      body: JSON.stringify({ rejection_note: rejectionNote || null }),
    });
  },

  undoProposal(id: number): Promise<AiProposal> {
    return request<AiProposal>(`/api/v1/coaching/proposals/${id}/undo`, {
      method: "POST",
    });
  },

  importCsv(file: File): Promise<ImportResult> {
    const body = new FormData();
    body.append("file", file);
    return request<ImportResult>("/api/v1/imports/csv", { method: "POST", body });
  },

  importFit(file: File, garminActivityId?: string): Promise<ImportResult> {
    const body = new FormData();
    body.append("file", file);
    if (garminActivityId) body.append("garmin_activity_id", garminActivityId);
    return request<ImportResult>("/api/v1/imports/fit", { method: "POST", body });
  },

  async exportJson(): Promise<Blob> {
    const response = await fetch("/api/v1/export/json", { credentials: "include" });
    if (!response.ok) {
      let message = response.statusText || "Export failed";
      try {
        const body = (await response.json()) as ApiErrorBody;
        message = detailMessage(body, message);
      } catch {
        /* ignore */
      }
      throw new ApiError(response.status, message);
    }
    return response.blob();
  },

  garminStatus(): Promise<GarminStatus> {
    return request<GarminStatus>("/api/v1/integrations/garmin/status");
  },

  storeGarminKey(apiKey: string, keyExpiresAt?: string | null): Promise<GarminKeyStored> {
    return request<GarminKeyStored>("/api/v1/integrations/garmin/key", {
      method: "POST",
      body: JSON.stringify({
        api_key: apiKey,
        key_expires_at: keyExpiresAt || null,
        validate_token: true,
      }),
    });
  },

  deleteGarminKey(): Promise<GarminKeyStored> {
    return request<GarminKeyStored>("/api/v1/integrations/garmin/key", {
      method: "DELETE",
    });
  },

  syncGarmin(days?: number): Promise<GarminSyncResult> {
    return request<GarminSyncResult>("/api/v1/integrations/garmin/sync", {
      method: "POST",
      body: JSON.stringify(days != null ? { days } : {}),
    });
  },

  garminPushStatus(): Promise<GarminPushConnectionStatus> {
    return request<GarminPushConnectionStatus>("/api/v1/garmin-push/status");
  },

  garminPushConnect(email: string, password: string): Promise<GarminPushConnectResult> {
    return request<GarminPushConnectResult>("/api/v1/garmin-push/connect", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    });
  },

  garminPushVerifyMfa(mfaTicket: string, mfaCode: string): Promise<GarminPushConnectResult> {
    return request<GarminPushConnectResult>("/api/v1/garmin-push/verify-mfa", {
      method: "POST",
      body: JSON.stringify({ mfa_ticket: mfaTicket, mfa_code: mfaCode }),
    });
  },

  garminPushImportToken(bundle: string): Promise<GarminPushConnectResult> {
    return request<GarminPushConnectResult>("/api/v1/garmin-push/import-token", {
      method: "POST",
      body: JSON.stringify({ bundle }),
    });
  },

  garminPushDisconnect(): Promise<{ status: "disconnected"; detail: string }> {
    return request("/api/v1/garmin-push/connection", { method: "DELETE" });
  },

  pushSessionToGarmin(sessionId: number): Promise<GarminPushSessionResult> {
    return request<GarminPushSessionResult>(
      `/api/v1/plans/sessions/${sessionId}/push-garmin`,
      { method: "POST" },
    );
  },

  pushWeekToGarmin(planId: number, weekNumber: number): Promise<GarminPushWeekResult> {
    return request<GarminPushWeekResult>(
      `/api/v1/plans/${planId}/weeks/${weekNumber}/push-garmin`,
      { method: "POST" },
    );
  },

  passkeyRegisterOptions(): Promise<PublicKeyCredentialCreationOptionsJSON> {
    return request("/api/v1/auth/passkeys/register/options", { method: "POST" });
  },

  passkeyRegisterVerify(
    credential: RegistrationResponseJSON,
    label?: string | null,
  ): Promise<Passkey> {
    return request<Passkey>("/api/v1/auth/passkeys/register/verify", {
      method: "POST",
      body: JSON.stringify({ credential, label: label || null }),
    });
  },

  passkeyLoginOptions(): Promise<PublicKeyCredentialRequestOptionsJSON> {
    return request("/api/v1/auth/passkeys/login/options", { method: "POST" });
  },

  passkeyLoginVerify(credential: AuthenticationResponseJSON): Promise<User> {
    return request<User>("/api/v1/auth/passkeys/login/verify", {
      method: "POST",
      body: JSON.stringify({ credential }),
    });
  },

  listPasskeys(): Promise<PasskeyList> {
    return request<PasskeyList>("/api/v1/auth/passkeys");
  },

  revokePasskey(id: number): Promise<void> {
    return request<void>(`/api/v1/auth/passkeys/${id}`, { method: "DELETE" });
  },

  listMcpTokens(): Promise<McpTokenList> {
    return request<McpTokenList>("/api/v1/mcp/tokens");
  },

  createMcpToken(body: {
    label: string;
    scopes: McpScope[];
    expires_at?: string | null;
  }): Promise<McpTokenCreated> {
    return request<McpTokenCreated>("/api/v1/mcp/tokens", {
      method: "POST",
      body: JSON.stringify(body),
    });
  },

  revokeMcpToken(id: number): Promise<McpToken> {
    return request<McpToken>(`/api/v1/mcp/tokens/${id}`, { method: "DELETE" });
  },
};
