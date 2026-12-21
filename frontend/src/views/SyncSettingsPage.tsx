import { useEffect, useState } from "react";

import { ApiError, api } from "../api/client";
import type { ImportResult } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ThemeToggle } from "../layout/ThemeToggle";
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

export function SyncSettingsPage() {
  const { user, logout } = useAuth();
  const [csvResult, setCsvResult] = useState<ImportResult | null>(null);
  const [fitResult, setFitResult] = useState<ImportResult | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);
  const [fitBusy, setFitBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastSync, setLastSync] = useState<string | null>(null);
  const [archiveCount, setArchiveCount] = useState<number | null>(null);
  const [archiveKm, setArchiveKm] = useState<number | null>(null);

  useEffect(() => {
    setLastSync(readLastSync());
    void api
      .listActivities({ page: 1, page_size: 1 })
      .then(async (page) => {
        setArchiveCount(page.total);
        const heat = await api.getHeatmap(new Date().getFullYear());
        setArchiveKm(heat.total_distance_m / 1000);
      })
      .catch(() => {
        /* ignore bootstrap errors */
      });
  }, []);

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
    try {
      // PR 3 wires live Garmin Personal API pull. For now, refresh archive counts.
      const page = await api.listActivities({ page: 1, page_size: 1 });
      setArchiveCount(page.total);
      const iso = writeLastSync();
      setLastSync(iso);
      notifySync();
      setMessage(
        "Archive refreshed. Live Garmin Personal API token exchange/pull sync ships in PR 3.",
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Sync refresh failed");
    } finally {
      setSyncBusy(false);
    }
  }

  const syncTime = lastSync
    ? new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit" }).format(
        new Date(lastSync),
      )
    : "—";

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
            disabled={syncBusy}
          >
            {syncBusy ? "Syncing…" : "Sync now"}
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
              Live token exchange and scheduled pull land in PR 3. CSV and FIT work now.
            </span>
            <span className="status-pill" data-state="unavailable">
              Unavailable
            </span>
            <button type="button" className="btn btn-ghost" disabled>
              Connect in PR 3
            </button>
          </div>
          <div className="status-row">
            <strong>Last sync</strong>
            <span className="muted metric">{formatLastSyncLabel(lastSync)}</span>
            <span className="status-pill" data-state={lastSync ? "confirmed" : "pending"}>
              {lastSync ? "0, confirmed" : "Pending"}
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
          <div className="status-row">
            <strong>HR zones</strong>
            <span className="muted">Confirmed from last successful import.</span>
            <span className="status-pill" data-state="confirmed">
              0, confirmed
            </span>
            <button type="button" className="btn btn-ghost">
              Check again
            </button>
          </div>
          <div className="status-row">
            <strong>VO2max series</strong>
            <span className="muted">Waiting on Garmin Personal API pull (PR 3).</span>
            <span className="status-pill" data-state="pending">
              Pending
            </span>
            <button type="button" className="btn btn-ghost">
              Request update
            </button>
          </div>
          <div className="status-row">
            <strong>Sleep summary</strong>
            <span className="muted">Last wellness pull is older than a week.</span>
            <span className="status-pill" data-state="stale">
              Stale, 7 days
            </span>
            <button type="button" className="btn btn-ghost">
              Request update
            </button>
          </div>
          <div className="status-row">
            <strong>Body Battery</strong>
            <span className="muted">Not available until Personal API sync.</span>
            <span className="status-pill" data-state="unavailable">
              Unavailable
            </span>
            <button type="button" className="btn btn-ghost">
              Hide metric
            </button>
          </div>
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
