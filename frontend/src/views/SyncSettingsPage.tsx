import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";

import { ApiError, api } from "../api/client";
import type {
  GarminPushConnectionStatus,
  GarminStatus,
  HealthMetricStatus,
  ImportResult,
  McpScope,
  McpToken,
  Passkey,
  SyncRunStatus,
} from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ConfirmButton, State, Toast, type Tone } from "../components/Feedback";
import { LookSettings } from "../components/LookSettings";
import { SyncLap } from "../components/SyncLap";
import { formatDate, formatDistanceWhole } from "../lib/format";
import { describePasskeyError, passkeysSupported, registerPasskey } from "../lib/passkeys";
import {
  formatLastSyncLabel,
  readLastSync,
  writeLastSync,
} from "../lib/syncMeta";

const MCP_SCOPE_OPTIONS: Array<{ value: McpScope; label: string }> = [
  { value: "read:activities", label: "Activities & heatmap" },
  { value: "read:prs", label: "PRs & pace gaps" },
  { value: "read:plans", label: "Training plans" },
  { value: "read:health", label: "Daily health" },
  { value: "write:activities", label: "Update activities" },
  { value: "write:plans", label: "Write plans / Garmin push" },
  { value: "write:coaching", label: "Create coaching proposals" },
];

const PUSH_STATUS: Record<
  GarminPushConnectionStatus["status"],
  { tone: Tone; label: string }
> = {
  connected: { tone: "good", label: "Connected" },
  pending_mfa: { tone: "warn", label: "Pending MFA" },
  expired: { tone: "warn", label: "Session expired" },
  disconnected: { tone: "off", label: "Not connected" },
};

function resultSummary(result: ImportResult): string {
  const parts = [
    result.created ? `${result.created} new` : "",
    result.upgraded ? `${result.upgraded} filled in` : "",
    result.updated ? `${result.updated} updated` : "",
    result.skipped ? `${result.skipped} already here` : "",
    result.errors.length ? `${result.errors.length} could not be read` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(", ") : "nothing new";
}

function notifySync() {
  window.dispatchEvent(new Event("cadence:sync"));
}

const HEALTH: Record<HealthMetricStatus["state"], { tone: Tone; label: string }> = {
  confirmed: { tone: "good", label: "Up to date" },
  pending: { tone: "warn", label: "Waiting" },
  stale: { tone: "warn", label: "Out of date" },
  unavailable: { tone: "off", label: "Not available" },
};

const SYNC: Record<SyncRunStatus, { tone: Tone; label: string }> = {
  succeeded: { tone: "good", label: "Up to date" },
  running: { tone: "warn", label: "Syncing" },
  failed: { tone: "bad", label: "Failed" },
  skipped: { tone: "off", label: "Skipped" },
  never: { tone: "off", label: "Not synced yet" },
};

function scopeLabel(scope: string): string {
  return MCP_SCOPE_OPTIONS.find((o) => o.value === scope)?.label ?? scope;
}

/** A file target that takes a click, a drop or the keyboard. */
function Drop({
  title,
  children,
  accept,
  label,
  busy,
  result,
  onFile,
}: {
  title: string;
  children: ReactNode;
  accept: string;
  label: string;
  busy: boolean;
  result: string | null;
  onFile: (file: File | null) => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <div
      className="drop"
      data-over={over}
      onDragEnter={() => setOver(true)}
      onDragLeave={() => setOver(false)}
      onDrop={() => setOver(false)}
    >
      <h3>{title}</h3>
      <p className="soft">{children}</p>
      <p aria-live="polite">
        <strong>{busy ? "Importing…" : result ? `Imported: ${result}` : "Drop a file or choose one"}</strong>
      </p>
      <input
        type="file"
        accept={accept}
        aria-label={label}
        disabled={busy}
        onChange={(e) => {
          onFile(e.target.files?.[0] ?? null);
          // Lets the same file be chosen again after a failed import.
          e.target.value = "";
        }}
      />
    </div>
  );
}

export function SyncSettingsPage() {
  const { user, logout } = useAuth();
  const [csvResult, setCsvResult] = useState<ImportResult | null>(null);
  const [fitResult, setFitResult] = useState<ImportResult | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);
  const [fitBusy, setFitBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [arrived, setArrived] = useState<number | null>(null);
  const [keyBusy, setKeyBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [status, setStatus] = useState<GarminStatus | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [keyExpiresAt, setKeyExpiresAt] = useState("");
  const [hiddenMetrics, setHiddenMetrics] = useState<Set<string>>(new Set());
  const [passkeys, setPasskeys] = useState<Passkey[]>([]);
  const [passkeyLabel, setPasskeyLabel] = useState("");
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const canUsePasskey = passkeysSupported();
  const [mcpTokens, setMcpTokens] = useState<McpToken[]>([]);
  const [mcpLabel, setMcpLabel] = useState("");
  const [mcpScopes, setMcpScopes] = useState<McpScope[]>(["read:activities"]);
  const [mcpExpiresAt, setMcpExpiresAt] = useState("");
  const [mcpBusy, setMcpBusy] = useState(false);
  const [createdMcpToken, setCreatedMcpToken] = useState<string | null>(null);
  const [copiedMcp, setCopiedMcp] = useState(false);
  const [pushStatus, setPushStatus] = useState<GarminPushConnectionStatus | null>(null);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushConnecting, setPushConnecting] = useState(false);
  const [pushEmail, setPushEmail] = useState("");
  const [pushPassword, setPushPassword] = useState("");
  const [pushMfaTicket, setPushMfaTicket] = useState<string | null>(null);
  const [pushMfaCode, setPushMfaCode] = useState("");
  const [pushInlineError, setPushInlineError] = useState<string | null>(null);
  const [tokenBundle, setTokenBundle] = useState("");
  const [tokenImportOpen, setTokenImportOpen] = useState(false);

  const refreshStatus = useCallback(async () => {
    const next = await api.garminStatus();
    setStatus(next);
    if (next.last_sync_at) {
      writeLastSync(next.last_sync_at);
      setLastSync(next.last_sync_at);
    } else {
      setLastSync(readLastSync());
    }
    return next;
  }, []);

  const refreshPushStatus = useCallback(async () => {
    const next = await api.garminPushStatus();
    setPushStatus(next);
    return next;
  }, []);

  const refreshPasskeys = useCallback(async () => {
    const listed = await api.listPasskeys();
    setPasskeys(listed.items);
  }, []);

  const refreshMcpTokens = useCallback(async () => {
    const listed = await api.listMcpTokens();
    setMcpTokens(listed.items);
  }, []);

  useEffect(() => {
    setLastSync(readLastSync());
    void refreshStatus().catch(() => {
      /* ignore bootstrap errors */
    });
    void refreshPushStatus().catch(() => {
      /* ignore bootstrap errors */
    });
    void refreshPasskeys().catch(() => {
      /* ignore bootstrap errors */
    });
    void refreshMcpTokens().catch(() => {
      /* ignore bootstrap errors */
    });
  }, [refreshStatus, refreshPushStatus, refreshPasskeys, refreshMcpTokens]);

  async function onCsv(file: File | null) {
    if (!file) return;
    setCsvBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.importCsv(file);
      setCsvResult(result);
      const iso = writeLastSync();
      setLastSync(iso);
      notifySync();
      setMessage(`CSV imported: ${resultSummary(result)}.`);
      await refreshStatus();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "CSV import failed");
    } finally {
      setCsvBusy(false);
    }
  }

  async function onFit(file: File | null) {
    if (!file) return;
    setFitBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.importFit(file);
      setFitResult(result);
      const iso = writeLastSync();
      setLastSync(iso);
      notifySync();
      setMessage(`FIT imported: ${resultSummary(result)}.`);
      await refreshStatus();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "FIT import failed");
    } finally {
      setFitBusy(false);
    }
  }

  async function onExport() {
    setExportBusy(true);
    setError(null);
    try {
      const blob = await api.exportJson();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `cadence-export-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setMessage("Export downloaded.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Export failed");
    } finally {
      setExportBusy(false);
    }
  }

  async function onSyncNow() {
    setSyncBusy(true);
    setArrived(null);
    setError(null);
    setMessage(null);
    try {
      if (status?.connection !== "connected") {
        await refreshStatus();
        setMessage("Connect Garmin before syncing.");
        return;
      }
      const result = await api.syncGarmin();
      const finished = result.run.finished_at ?? result.run.started_at;
      setArrived(result.run.activities_created);
      writeLastSync(finished);
      setLastSync(finished);
      notifySync();
      setMessage(result.detail);
      await refreshStatus();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sync failed");
    } finally {
      setSyncBusy(false);
    }
  }

  async function onSaveKey(event: FormEvent) {
    event.preventDefault();
    if (!apiKey.trim()) return;
    setKeyBusy(true);
    setError(null);
    setMessage(null);
    try {
      const stored = await api.storeGarminKey(
        apiKey.trim(),
        keyExpiresAt ? new Date(keyExpiresAt).toISOString() : null,
      );
      setApiKey("");
      setMessage(stored.detail);
      await refreshStatus();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not store Garmin key");
    } finally {
      setKeyBusy(false);
    }
  }

  async function onDisconnect() {
    setKeyBusy(true);
    setError(null);
    try {
      const result = await api.deleteGarminKey();
      setMessage(result.detail);
      await refreshStatus();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Disconnect failed");
    } finally {
      setKeyBusy(false);
    }
  }

  async function onRegisterPasskey(event: FormEvent) {
    event.preventDefault();
    if (!canUsePasskey) {
      setError("Passkeys are not supported in this browser.");
      return;
    }
    setPasskeyBusy(true);
    setError(null);
    setMessage(null);
    try {
      await registerPasskey(passkeyLabel.trim() || null);
      setPasskeyLabel("");
      setMessage("Passkey registered. Your password still works too.");
      await refreshPasskeys();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : describePasskeyError(err));
    } finally {
      setPasskeyBusy(false);
    }
  }

  async function onRevokePasskey(id: number) {
    setPasskeyBusy(true);
    setError(null);
    setMessage(null);
    try {
      await api.revokePasskey(id);
      setMessage("Passkey revoked.");
      await refreshPasskeys();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not revoke passkey");
    } finally {
      setPasskeyBusy(false);
    }
  }

  function toggleMcpScope(scope: McpScope) {
    setMcpScopes((prev) => {
      if (prev.includes(scope)) {
        return prev.filter((item) => item !== scope);
      }
      return [...prev, scope];
    });
  }

  async function onCreateMcpToken(event: FormEvent) {
    event.preventDefault();
    if (!mcpLabel.trim() || mcpScopes.length === 0) return;
    setMcpBusy(true);
    setError(null);
    setMessage(null);
    setCopiedMcp(false);
    try {
      const created = await api.createMcpToken({
        label: mcpLabel.trim(),
        scopes: mcpScopes,
        expires_at: mcpExpiresAt ? new Date(mcpExpiresAt).toISOString() : null,
      });
      setCreatedMcpToken(created.token);
      setMcpLabel("");
      setMcpExpiresAt("");
      setMessage("Token created. Copy it before you leave this page.");
      await refreshMcpTokens();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not create MCP token");
    } finally {
      setMcpBusy(false);
    }
  }

  async function onCopyMcpToken() {
    if (!createdMcpToken) return;
    try {
      await navigator.clipboard.writeText(createdMcpToken);
      setCopiedMcp(true);
      setMessage("Token copied.");
    } catch {
      setError("Could not copy. Select the token and copy it by hand.");
    }
  }

  async function onRevokeMcpToken(id: number) {
    setMcpBusy(true);
    setError(null);
    setMessage(null);
    try {
      await api.revokeMcpToken(id);
      setMessage("MCP token revoked. Apps using it are cut off.");
      await refreshMcpTokens();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not revoke MCP token");
    } finally {
      setMcpBusy(false);
    }
  }

  const closeToast = useCallback(() => {
    setMessage(null);
    setError(null);
  }, []);

  async function onPushConnect(e: FormEvent) {
    e.preventDefault();
    setPushBusy(true);
    setPushInlineError(null);
    setError(null);
    try {
      const result = await api.garminPushConnect(pushEmail, pushPassword);
      if (result.status === "pending_mfa" && result.mfa_ticket) {
        setPushMfaTicket(result.mfa_ticket);
        setPushPassword("");
        setMessage(null);
      } else {
        setPushConnecting(false);
        setPushEmail("");
        setPushPassword("");
        setPushMfaTicket(null);
        setMessage("Garmin Workout Push connected.");
        await refreshPushStatus();
      }
    } catch (err) {
      setPushInlineError(err instanceof ApiError ? err.message : "Could not connect to Garmin.");
    } finally {
      setPushBusy(false);
    }
  }

  async function onPushVerifyMfa(e: FormEvent) {
    e.preventDefault();
    if (!pushMfaTicket) return;
    setPushBusy(true);
    setPushInlineError(null);
    try {
      await api.garminPushVerifyMfa(pushMfaTicket, pushMfaCode);
      setPushConnecting(false);
      setPushEmail("");
      setPushPassword("");
      setPushMfaTicket(null);
      setPushMfaCode("");
      setMessage("Garmin Workout Push connected.");
      await refreshPushStatus();
    } catch (err) {
      setPushInlineError(err instanceof ApiError ? err.message : "MFA code rejected.");
    } finally {
      setPushBusy(false);
    }
  }

  async function onPushDisconnect() {
    setPushBusy(true);
    setError(null);
    try {
      await api.garminPushDisconnect();
      setPushConnecting(false);
      setPushMfaTicket(null);
      setMessage("Garmin Workout Push disconnected.");
      await refreshPushStatus();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Could not disconnect Workout Push.");
    } finally {
      setPushBusy(false);
    }
  }

  async function onImportTokenBundle(e: FormEvent) {
    e.preventDefault();
    setPushBusy(true);
    setPushInlineError(null);
    setError(null);
    try {
      await api.garminPushImportToken(tokenBundle);
      setTokenBundle("");
      setTokenImportOpen(false);
      setMessage("Token bundle active.");
      await refreshPushStatus();
    } catch (err) {
      setPushInlineError(err instanceof ApiError ? err.message : "Could not import token bundle.");
    } finally {
      setPushBusy(false);
    }
  }

  function onTokenFile(file: File | null) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === "string" ? reader.result : "";
      setTokenBundle(text.trim());
    };
    reader.readAsText(file);
  }

  const connected = status?.connection === "connected";
  const syncing = syncBusy || status?.sync_in_progress === true;
  const healthMetrics = (status?.health ?? []).filter((m) => !hiddenMetrics.has(m.key));
  const sync = SYNC[status?.last_sync_status ?? "never"];
  const run = status?.last_sync;
  const pushConnected = pushStatus?.status === "connected";
  const pushMeta = PUSH_STATUS[pushStatus?.status ?? "disconnected"];

  return (
    <>
      <section className="field" aria-label="Sync">
        <div className="wrap lanes-head">
          <div>
            <h1>{formatLastSyncLabel(lastSync)}</h1>
            <p className="lede num">
              {status
                ? `${status.archive_count.toLocaleString()} activities and ${formatDistanceWhole(status.archive_distance_m)} in your archive.`
                : "\u00a0"}
            </p>
          </div>
          <div className="sync-now">
            <SyncLap busy={syncing} count={arrived} />
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => void onSyncNow()}
              disabled={syncing}
            >
              {syncing ? "Syncing…" : "Sync now"}
            </button>
          </div>
        </div>
      </section>

      <div className="wrap">
        <section className="setting" aria-labelledby="set-garmin">
          <div>
            <h2 id="set-garmin">Garmin</h2>
            <p>
              Cadence pulls new activities and health data with your Personal API key. The key is
              encrypted and never shown again.
            </p>
          </div>
          <div className="setting-body">
            <ul className="lines">
              <li>
                <div>
                  <strong>Garmin Personal API</strong>
                  <div className="soft">
                    {connected
                      ? status?.key_expires_at
                        ? `Key stored encrypted, expires ${formatDate(status.key_expires_at)}`
                        : "Key stored encrypted"
                      : "Paste a key below to connect"}
                  </div>
                </div>
                <State tone={connected ? "good" : "off"}>
                  {connected ? "Connected" : "Not connected"}
                </State>
                {connected ? (
                  <ConfirmButton
                    label="Disconnect"
                    confirmLabel="Delete the key"
                    disabled={keyBusy}
                    onConfirm={() => void onDisconnect()}
                  />
                ) : (
                  <span />
                )}
              </li>
              <li>
                <div>
                  <strong>Last sync</strong>
                  <div className="soft num">
                    {run?.error_summary ??
                      (run
                        ? `${run.activities_fetched} checked, ${run.activities_created} new, ${run.health_days_synced} days of health data`
                        : "Nothing pulled yet")}
                  </div>
                </div>
                <State tone={sync.tone}>{sync.label}</State>
                <span />
              </li>
              {healthMetrics.map((metric) => (
                <li key={metric.key}>
                  <div>
                    <strong>{metric.label}</strong>
                    <div className="soft">{metric.detail}</div>
                  </div>
                  <State tone={HEALTH[metric.state].tone}>{HEALTH[metric.state].label}</State>
                  {metric.state === "unavailable" ? (
                    <button
                      type="button"
                      className="btn"
                      aria-label={`Hide ${metric.label}`}
                      onClick={() => setHiddenMetrics((prev) => new Set(prev).add(metric.key))}
                    >
                      Hide
                    </button>
                  ) : metric.state === "stale" ? (
                    <button
                      type="button"
                      className="btn"
                      disabled={syncing}
                      aria-label={`Sync again for ${metric.label}`}
                      onClick={() => void onSyncNow()}
                    >
                      Sync again
                    </button>
                  ) : (
                    <span />
                  )}
                </li>
              ))}
            </ul>

            <form className="form-row" onSubmit={(e) => void onSaveKey(e)}>
              <label className="input">
                <span>{connected ? "Replace the key" : "Personal API key"}</span>
                <input
                  type="password"
                  name="garmin_api_key"
                  autoComplete="off"
                  spellCheck={false}
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  aria-label="Garmin Personal API key"
                />
              </label>
              <label className="input">
                <span>Expires (optional)</span>
                <input
                  type="date"
                  name="garmin_key_expires"
                  value={keyExpiresAt}
                  onChange={(e) => setKeyExpiresAt(e.target.value)}
                  aria-label="Garmin key expiry date"
                />
              </label>
              <button type="submit" className="btn btn-primary" disabled={keyBusy || !apiKey.trim()}>
                {keyBusy ? "Saving…" : connected ? "Replace key" : "Connect"}
              </button>
            </form>
          </div>
        </section>

        <section className="setting" aria-labelledby="set-garmin-push">
          <div>
            <h2 id="set-garmin-push">Garmin Workout Push</h2>
            <p>
              Push structured training-plan workouts to Garmin Connect so they sync to your watch.
              Session tokens are encrypted; passwords are never stored.
            </p>
          </div>
          <div className="setting-body">
            <ul className="lines">
              <li>
                <div>
                  <strong>Connection</strong>
                  <div className="soft">
                    Pushes structured workouts to Garmin Connect (auto-syncs to Forerunner 265S).
                  </div>
                </div>
                <State tone={pushMeta.tone}>{pushMeta.label}</State>
                {pushConnected ? (
                  <ConfirmButton
                    label="Disconnect"
                    confirmLabel="Disconnect Workout Push"
                    disabled={pushBusy}
                    onConfirm={() => void onPushDisconnect()}
                  />
                ) : (
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={pushBusy}
                    onClick={() => {
                      setPushConnecting(true);
                      setPushInlineError(null);
                      setPushMfaTicket(null);
                    }}
                  >
                    Connect
                  </button>
                )}
              </li>
            </ul>

            {pushConnecting && !pushConnected ? (
              <div className="garmin-push-flow">
                {!pushMfaTicket ? (
                  <form className="form-stack" onSubmit={(e) => void onPushConnect(e)}>
                    <label className="input">
                      <span>Email</span>
                      <input
                        type="email"
                        name="garmin_push_email"
                        autoComplete="username"
                        inputMode="email"
                        value={pushEmail}
                        onChange={(e) => setPushEmail(e.target.value)}
                        aria-label="Garmin account email"
                        required
                      />
                    </label>
                    <label className="input">
                      <span>Password</span>
                      <input
                        type="password"
                        name="garmin_push_password"
                        autoComplete="current-password"
                        value={pushPassword}
                        onChange={(e) => setPushPassword(e.target.value)}
                        aria-label="Garmin account password"
                        required
                      />
                    </label>
                    <div className="btn-row">
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={pushBusy || !pushEmail.trim() || !pushPassword}
                      >
                        {pushBusy ? "Connecting…" : "Continue"}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={pushBusy}
                        onClick={() => {
                          setPushConnecting(false);
                          setPushInlineError(null);
                        }}
                      >
                        Cancel
                      </button>
                    </div>
                  </form>
                ) : (
                  <form className="form-stack" onSubmit={(e) => void onPushVerifyMfa(e)}>
                    <label className="input">
                      <span>MFA code</span>
                      <input
                        type="text"
                        name="garmin_push_mfa"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        pattern="[0-9]*"
                        maxLength={8}
                        value={pushMfaCode}
                        onChange={(e) => setPushMfaCode(e.target.value.replace(/\D/g, ""))}
                        aria-label="Garmin MFA code"
                        required
                      />
                    </label>
                    <div className="btn-row">
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={pushBusy || pushMfaCode.length < 4}
                      >
                        {pushBusy ? "Verifying…" : "Verify"}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        disabled={pushBusy}
                        onClick={() => {
                          setPushMfaTicket(null);
                          setPushMfaCode("");
                          setPushInlineError(null);
                        }}
                      >
                        Back
                      </button>
                    </div>
                  </form>
                )}
                {pushInlineError ? (
                  <p className="garmin-push-error" role="status">
                    {pushInlineError}
                  </p>
                ) : null}
              </div>
            ) : null}

            <ul className="lines">
              <li className="garmin-push-disclosure">
                <div>
                  <button
                    type="button"
                    className="linkish"
                    aria-expanded={tokenImportOpen}
                    onClick={() => setTokenImportOpen((open) => !open)}
                  >
                    OVH IP blocked? Import token bundle
                  </button>
                  <div className="soft">
                    Upload or paste a local token bundle if Garmin SSO blocks this server IP.
                  </div>
                  {pushConnected && pushStatus?.source === "token_bundle" ? (
                    <div className="soft">
                      Token bundle active
                      {pushStatus.expires_at
                        ? `, expires ${formatDate(pushStatus.expires_at)}`
                        : ""}
                    </div>
                  ) : null}
                </div>
                <span />
                <span />
              </li>
            </ul>

            {tokenImportOpen ? (
              <form className="form-stack" onSubmit={(e) => void onImportTokenBundle(e)}>
                <label className="input">
                  <span>Token bundle (JSON or base64)</span>
                  <textarea
                    name="garmin_token_bundle"
                    rows={4}
                    spellCheck={false}
                    autoComplete="off"
                    value={tokenBundle}
                    onChange={(e) => setTokenBundle(e.target.value)}
                    aria-label="Garmin token bundle"
                  />
                </label>
                <label className="input">
                  <span>Or choose a file</span>
                  <input
                    type="file"
                    accept=".json,.txt,application/json,text/plain"
                    aria-label="Garmin token bundle file"
                    onChange={(e) => {
                      onTokenFile(e.target.files?.[0] ?? null);
                      e.target.value = "";
                    }}
                  />
                </label>
                <div className="btn-row">
                  <button
                    type="submit"
                    className="btn"
                    disabled={pushBusy || !tokenBundle.trim()}
                  >
                    {pushBusy ? "Importing…" : "Import bundle"}
                  </button>
                </div>
                {pushInlineError && !pushConnecting ? (
                  <p className="garmin-push-error" role="status">
                    {pushInlineError}
                  </p>
                ) : null}
              </form>
            ) : null}
          </div>
        </section>

        <section className="setting" aria-labelledby="set-look">
          <div>
            <h2 id="set-look">Look and motion</h2>
            <p>Saved with your account, so every device matches. Light or dark stays with this one.</p>
          </div>
          <LookSettings onError={setError} />
        </section>

        <section className="setting" aria-labelledby="set-files">
          <div>
            <h2 id="set-files">Import and export</h2>
            <p>Bring in history from files, or take everything out as one JSON file.</p>
          </div>
          <div className="setting-body">
            <div className="drops">
              <Drop
                title="Garmin CSV"
                accept=".csv,text/csv"
                label="Upload Garmin CSV"
                busy={csvBusy}
                result={csvResult ? resultSummary(csvResult) : null}
                onFile={(file) => void onCsv(file)}
              >
                Your activity list from Garmin Connect. Importing twice adds nothing twice.
              </Drop>
              <div>
                <Drop
                  title="FIT file"
                  accept=".fit,application/octet-stream"
                  label="Upload FIT file"
                  busy={fitBusy}
                  result={fitResult ? resultSummary(fitResult) : null}
                  onFile={(file) => void onFit(file)}
                >
                  One activity in full: route, heart rate and laps.
                </Drop>
                {fitResult?.activity_id ? (
                  <Link to={`/activities/${fitResult.activity_id}`}>Open the activity</Link>
                ) : null}
              </div>
            </div>
            <div className="btn-row">
              <button type="button" className="btn" onClick={() => void onExport()} disabled={exportBusy}>
                {exportBusy ? "Exporting…" : "Export JSON"}
              </button>
              <span className="soft">Activities, records, plans and daily health.</span>
            </div>
          </div>
        </section>

        <section className="setting" aria-labelledby="set-passkeys">
          <div>
            <h2 id="set-passkeys">Passkeys</h2>
            <p>Sign in with Face ID, Touch ID or a security key. Your password still works.</p>
          </div>
          <div className="setting-body">
            {passkeys.length === 0 ? (
              <p>No passkeys registered yet.</p>
            ) : (
              <ul className="lines">
                {passkeys.map((passkey) => (
                  <li key={passkey.id}>
                    <strong>{passkey.label || "Unnamed passkey"}</strong>
                    <span className="soft num">
                      {passkey.last_used_at
                        ? `Used ${formatDate(passkey.last_used_at)}`
                        : `Added ${formatDate(passkey.created_at)}`}
                    </span>
                    <ConfirmButton
                      label="Revoke"
                      confirmLabel="Revoke passkey"
                      disabled={passkeyBusy}
                      onConfirm={() => void onRevokePasskey(passkey.id)}
                    />
                  </li>
                ))}
              </ul>
            )}
            {canUsePasskey ? (
              <form className="form-row two" onSubmit={(e) => void onRegisterPasskey(e)}>
                <label className="input">
                  <span>Name this device (optional)</span>
                  <input
                    type="text"
                    name="passkey_label"
                    maxLength={128}
                    value={passkeyLabel}
                    onChange={(e) => setPasskeyLabel(e.target.value)}
                    aria-label="Passkey device label"
                    disabled={passkeyBusy}
                  />
                </label>
                <button type="submit" className="btn btn-primary" disabled={passkeyBusy}>
                  {passkeyBusy ? "Waiting…" : "Register passkey"}
                </button>
              </form>
            ) : (
              <p className="soft">This browser does not support passkeys.</p>
            )}
          </div>
        </section>

        <section className="setting" aria-labelledby="set-mcp">
          <div>
            <h2 id="set-mcp">MCP access</h2>
            <p>
              Scoped Bearer tokens for assistants. Read scopes work when MCP_ENABLED=true. Write
              scopes also need MCP_WRITE_ENABLED=true; coaching proposals stay review-before-apply.
            </p>
          </div>
          <div className="setting-body">
            {createdMcpToken ? (
              <div className="once" role="status">
                <p>Copy this token now. It will not be shown again.</p>
                <code>{createdMcpToken}</code>
                <div className="btn-row">
                  <button type="button" className="btn btn-primary" onClick={() => void onCopyMcpToken()}>
                    {copiedMcp ? "Copied" : "Copy"}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => {
                      setCreatedMcpToken(null);
                      setCopiedMcp(false);
                    }}
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : null}

            {mcpTokens.length === 0 ? (
              <p>No tokens yet.</p>
            ) : (
              <ul className="lines">
                {mcpTokens.map((token) => {
                  const revoked = token.revoked_at != null;
                  const expired =
                    token.expires_at != null && new Date(token.expires_at).getTime() < Date.now();
                  return (
                    <li key={token.id}>
                      <div>
                        <strong>{token.label}</strong>{" "}
                        <span className="soft small">{token.token_prefix}…</span>
                        <div className="soft num">
                          {token.scopes.map(scopeLabel).join(", ")}.{" "}
                          {token.last_used_at ? `Used ${formatDate(token.last_used_at)}` : "Never used"}
                          {token.expires_at ? `, expires ${formatDate(token.expires_at)}` : ""}
                        </div>
                      </div>
                      <State tone={revoked || expired ? "off" : "good"}>
                        {revoked ? "Revoked" : expired ? "Expired" : "Active"}
                      </State>
                      {revoked ? (
                        <span />
                      ) : (
                        <ConfirmButton
                          label="Revoke"
                          confirmLabel="Revoke token"
                          disabled={mcpBusy}
                          onConfirm={() => void onRevokeMcpToken(token.id)}
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            <form className="setting-body" onSubmit={(e) => void onCreateMcpToken(e)}>
              <fieldset className="checks" disabled={mcpBusy}>
                <legend>What it can read</legend>
                {MCP_SCOPE_OPTIONS.map((option) => (
                  <label key={option.value}>
                    <input
                      type="checkbox"
                      checked={mcpScopes.includes(option.value)}
                      onChange={() => toggleMcpScope(option.value)}
                    />
                    {option.label}
                  </label>
                ))}
              </fieldset>
              <div className="form-row">
                <label className="input">
                  <span>Token name</span>
                  <input
                    type="text"
                    name="mcp_label"
                    maxLength={128}
                    value={mcpLabel}
                    onChange={(e) => setMcpLabel(e.target.value)}
                    aria-label="MCP token label"
                    disabled={mcpBusy}
                  />
                </label>
                <label className="input">
                  <span>Expires (optional)</span>
                  <input
                    type="date"
                    name="mcp_expires"
                    value={mcpExpiresAt}
                    onChange={(e) => setMcpExpiresAt(e.target.value)}
                    aria-label="MCP token expiry date"
                    disabled={mcpBusy}
                  />
                </label>
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={mcpBusy || !mcpLabel.trim() || mcpScopes.length === 0}
                >
                  {mcpBusy ? "Creating…" : "Create token"}
                </button>
              </div>
            </form>
          </div>
        </section>

        <section className="setting" aria-labelledby="set-account">
          <div>
            <h2 id="set-account">Account</h2>
            <p>Signed in as {user?.display_name ?? user?.username}.</p>
          </div>
          <div className="btn-row">
            <button type="button" className="btn" onClick={() => void logout()}>
              Sign out
            </button>
          </div>
        </section>
      </div>
      <Toast
        toast={error ? { text: error, tone: "bad" } : message ? { text: message, tone: "good" } : null}
        onClose={closeToast}
      />
    </>
  );
}
