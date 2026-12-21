import { useCallback, useEffect, useState, type FormEvent } from "react";

import { ApiError, api } from "../api/client";
import type {
  GarminStatus,
  HealthMetricStatus,
  ImportResult,
  Passkey,
} from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ThemeToggle } from "../layout/ThemeToggle";
import { describePasskeyError, passkeysSupported, registerPasskey } from "../lib/passkeys";
import {
  formatLastSyncLabel,
  readLastSync,
  writeLastSync,
} from "../lib/syncMeta";

function resultSummary(result: ImportResult): string {
  return `${result.created} created · ${result.upgraded} upgraded · ${result.updated} updated · ${result.skipped} skipped`;
}

function notifySync() {
  window.dispatchEvent(new Event("cadence:sync"));
}

function pillLabel(metric: HealthMetricStatus): string {
  if (metric.state === "confirmed") return "0, confirmed";
  if (metric.state === "pending") return "Pending";
  if (metric.state === "stale") {
    return metric.age_days != null ? `Stale, ${metric.age_days} days` : "Stale";
  }
  return "Unavailable";
}

function actionLabel(state: HealthMetricStatus["state"]): string {
  if (state === "confirmed") return "Check again";
  if (state === "pending" || state === "stale") return "Request update";
  return "Hide metric";
}

function formatKeyExpiry(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return null;
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

function formatPasskeyWhen(iso: string | null): string {
  if (!iso) return "Never";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  }).format(date);
}

export function SyncSettingsPage() {
  const { user, logout } = useAuth();
  const [csvResult, setCsvResult] = useState<ImportResult | null>(null);
  const [fitResult, setFitResult] = useState<ImportResult | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);
  const [fitBusy, setFitBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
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

  const refreshPasskeys = useCallback(async () => {
    const listed = await api.listPasskeys();
    setPasskeys(listed.items);
  }, []);

  useEffect(() => {
    setLastSync(readLastSync());
    void refreshStatus().catch(() => {
      /* ignore bootstrap errors */
    });
    void refreshPasskeys().catch(() => {
      /* ignore bootstrap errors */
    });
  }, [refreshStatus, refreshPasskeys]);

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
      setMessage(`CSV import complete: ${resultSummary(result)}`);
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
      setMessage(`FIT import complete: ${resultSummary(result)}`);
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
      setMessage("JSON export downloaded.");
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Export failed");
    } finally {
      setExportBusy(false);
    }
  }

  async function onSyncNow() {
    setSyncBusy(true);
    setError(null);
    setMessage(null);
    try {
      if (status?.connection !== "connected") {
        await refreshStatus();
        setMessage("Connect a Garmin Personal API key before syncing.");
        return;
      }
      const result = await api.syncGarmin();
      const finished = result.run.finished_at ?? result.run.started_at;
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
      setMessage("Passkey registered. Password login remains available as fallback.");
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

  const syncTime = lastSync
    ? new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(
        new Date(lastSync),
      )
    : "—";

  const connected = status?.connection === "connected";
  const archiveCount = status?.archive_count ?? null;
  const archiveKm =
    status != null ? status.archive_distance_m / 1000 : null;
  const keyExpiryLabel = formatKeyExpiry(status?.key_expires_at ?? null);
  const healthMetrics = (status?.health ?? []).filter((m) => !hiddenMetrics.has(m.key));

  return (
    <>
      <section className="hero hero-sync" aria-label="Sync hero">
        <div className="hero-top">
          <div>
            <div className="display-metric metric">{syncTime}</div>
            <p className="hero-sub">{formatLastSyncLabel(lastSync)}</p>
          </div>
          <button
            type="button"
            className="pill pill-solid"
            onClick={() => void onSyncNow()}
            disabled={syncBusy || status?.sync_in_progress}
          >
            {syncBusy || status?.sync_in_progress ? "Syncing…" : "Sync now"}
          </button>
        </div>
      </section>

      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p className="muted">{message}</p> : null}

      <section className="section" aria-label="Garmin Personal API">
        <div className="panel stack">
          <div className="section-title">
            <h2>Garmin Personal API</h2>
            <p className="muted">Pull-based sync — not webhooks</p>
          </div>
          <div className="status-row">
            <strong>Connection</strong>
            <span className="muted">
              {connected
                ? keyExpiryLabel
                  ? `Key stored encrypted. Reminder: expires ${keyExpiryLabel}.`
                  : "Key stored encrypted at rest. Saved key is never shown."
                : "Paste a Personal API key from Garmin Connect. It is encrypted at rest and never displayed again."}
            </span>
            <span
              className="status-pill"
              data-state={connected ? "confirmed" : "unavailable"}
            >
              {connected ? "0, confirmed" : "Unavailable"}
            </span>
            {connected ? (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => void onDisconnect()}
                disabled={keyBusy}
              >
                Disconnect
              </button>
            ) : (
              <span />
            )}
          </div>

          <form className="stack" onSubmit={(e) => void onSaveKey(e)}>
            <label className="stack">
              <span className="muted">
                {connected ? "Rotate Personal API key" : "Personal API key"}
              </span>
              <input
                type="password"
                name="garmin_api_key"
                autoComplete="off"
                spellCheck={false}
                placeholder={connected ? "Paste a new key to rotate" : "Paste key once"}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                aria-label="Garmin Personal API key"
              />
            </label>
            <label className="stack">
              <span className="muted">Key expiry (optional reminder)</span>
              <input
                type="date"
                name="garmin_key_expires"
                value={keyExpiresAt}
                onChange={(e) => setKeyExpiresAt(e.target.value)}
                aria-label="Garmin key expiry date"
              />
            </label>
            <div className="row">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={keyBusy || !apiKey.trim()}
              >
                {keyBusy ? "Saving…" : connected ? "Rotate key" : "Connect"}
              </button>
            </div>
          </form>

          <div className="status-row">
            <strong>Last sync</strong>
            <span className="muted metric">
              {status?.last_sync
                ? `${formatLastSyncLabel(status.last_sync_at)} · ${status.last_sync.activities_fetched} fetched · ${status.last_sync.activities_created} created · ${status.last_sync.activities_upgraded} upgraded`
                : formatLastSyncLabel(lastSync)}
            </span>
            <span
              className="status-pill"
              data-state={
                status?.last_sync_status === "succeeded"
                  ? "confirmed"
                  : status?.last_sync_status === "failed"
                    ? "stale"
                    : status?.last_sync_status === "running"
                      ? "pending"
                      : lastSync
                        ? "confirmed"
                        : "pending"
              }
            >
              {status?.last_sync_status === "succeeded"
                ? "0, confirmed"
                : status?.last_sync_status === "failed"
                  ? "Stale"
                  : status?.last_sync_status === "running"
                    ? "Pending"
                    : lastSync
                      ? "0, confirmed"
                      : "Pending"}
            </span>
            <button type="button" className="btn btn-ghost" onClick={() => void onSyncNow()}>
              Check again
            </button>
          </div>
          <div className="status-row">
            <strong>Archive</strong>
            <span className="muted metric">
              {archiveCount != null
                ? `${archiveCount.toLocaleString()} activities${
                    archiveKm != null
                      ? `, ${archiveKm.toLocaleString(undefined, { maximumFractionDigits: 0 })} km`
                      : ""
                  }`
                : "Counting archive…"}
            </span>
            <span className="status-pill" data-state="confirmed">
              0, confirmed
            </span>
            <span />
          </div>
        </div>
      </section>

      <section className="section grid-2" aria-label="Imports and export">
        <div className="upload-zone">
          <h2>Garmin CSV</h2>
          <p className="muted">Activities export from Garmin Connect. Dedupes on activity id.</p>
          <input
            type="file"
            accept=".csv,text/csv"
            aria-label="Upload Garmin CSV"
            disabled={csvBusy}
            onChange={(e) => void onCsv(e.target.files?.[0] ?? null)}
          />
          {csvResult ? (
            <p className="metric muted" aria-live="polite">
              {resultSummary(csvResult)}
            </p>
          ) : null}
        </div>
        <div className="upload-zone">
          <h2>FIT file</h2>
          <p className="muted">Upgrades matching CSV rows with streams and splits.</p>
          <input
            type="file"
            accept=".fit,application/octet-stream"
            aria-label="Upload FIT file"
            disabled={fitBusy}
            onChange={(e) => void onFit(e.target.files?.[0] ?? null)}
          />
          {fitResult ? (
            <p className="metric muted" aria-live="polite">
              {resultSummary(fitResult)}
              {fitResult.activity_id ? ` · activity #${fitResult.activity_id}` : ""}
            </p>
          ) : null}
        </div>
      </section>

      <section className="section">
        <div className="panel row-between">
          <div>
            <h2>One-tap JSON export</h2>
            <p className="muted">Full archive: activities, PRs, plans, daily health.</p>
          </div>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void onExport()}
            disabled={exportBusy}
          >
            {exportBusy ? "Exporting…" : "Export JSON"}
          </button>
        </div>
      </section>

      <section className="section" aria-label="Data that needs a look">
        <div className="panel">
          <div className="section-title" style={{ marginBottom: "0.75rem" }}>
            <h2>Data that needs a look</h2>
          </div>
          {healthMetrics.length === 0 ? (
            <p className="muted">Connect Garmin to see metric health.</p>
          ) : (
            healthMetrics.map((metric) => (
              <div className="status-row" key={metric.key}>
                <strong>{metric.label}</strong>
                <span className="muted">{metric.detail}</span>
                <span className="status-pill" data-state={metric.state}>
                  {pillLabel(metric)}
                </span>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => {
                    if (metric.state === "unavailable") {
                      setHiddenMetrics((prev) => new Set(prev).add(metric.key));
                      return;
                    }
                    void onSyncNow();
                  }}
                >
                  {actionLabel(metric.state)}
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="section" aria-label="Security / Passkeys">
        <div className="panel stack">
          <div className="section-title">
            <h2>Security / Passkeys</h2>
            <p className="muted">
              Face ID, Touch ID, or a security key — Argon2id password remains as fallback
            </p>
          </div>

          <form className="stack" onSubmit={(e) => void onRegisterPasskey(e)}>
            <label className="stack">
              <span className="muted">Device label (optional)</span>
              <input
                type="text"
                name="passkey_label"
                maxLength={128}
                placeholder="iPhone Face ID"
                value={passkeyLabel}
                onChange={(e) => setPasskeyLabel(e.target.value)}
                aria-label="Passkey device label"
                disabled={!canUsePasskey || passkeyBusy}
              />
            </label>
            <div className="row">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!canUsePasskey || passkeyBusy}
              >
                {passkeyBusy ? "Waiting…" : "Register passkey"}
              </button>
            </div>
            {!canUsePasskey ? (
              <p className="muted">Passkeys are not supported in this browser.</p>
            ) : null}
          </form>

          {passkeys.length === 0 ? (
            <p className="muted">No passkeys registered yet.</p>
          ) : (
            passkeys.map((passkey) => (
              <div className="status-row" key={passkey.id}>
                <strong>{passkey.label || "Untitled passkey"}</strong>
                <span className="muted metric">
                  Created {formatPasskeyWhen(passkey.created_at)} · Last used{" "}
                  {formatPasskeyWhen(passkey.last_used_at)}
                </span>
                <span className="status-pill" data-state="confirmed">
                  0, confirmed
                </span>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={passkeyBusy}
                  onClick={() => void onRevokePasskey(passkey.id)}
                >
                  Revoke
                </button>
              </div>
            ))
          )}
        </div>
      </section>

      <section className="section" aria-label="Appearance">
        <div className="panel row-between">
          <div>
            <h2>Appearance</h2>
            <p className="muted">Signed in as {user?.display_name ?? user?.username}</p>
          </div>
          <div className="row">
            <ThemeToggle variant="segmented" />
            <button type="button" className="btn btn-ghost" onClick={() => void logout()}>
              Sign out
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
