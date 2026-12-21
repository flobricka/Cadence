import { useState } from "react";

import { ApiError, api } from "../api/client";
import type { ImportResult } from "../api/types";
import { useAuth } from "../auth/AuthContext";
import { ThemeToggle } from "../layout/ThemeToggle";

function resultSummary(result: ImportResult): string {
  return `${result.created} created · ${result.upgraded} upgraded · ${result.updated} updated · ${result.skipped} skipped`;
}

export function SyncSettingsPage() {
  const { user, logout } = useAuth();
  const [csvResult, setCsvResult] = useState<ImportResult | null>(null);
  const [fitResult, setFitResult] = useState<ImportResult | null>(null);
  const [csvBusy, setCsvBusy] = useState(false);
  const [fitBusy, setFitBusy] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onCsv(file: File | null) {
    if (!file) return;
    setCsvBusy(true);
    setError(null);
    setMessage(null);
    try {
      const result = await api.importCsv(file);
      setCsvResult(result);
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

  async function onLogout() {
    await logout();
  }

  return (
    <>
      <header className="page-header">
        <div>
          <h1>Sync & Settings</h1>
          <p>Imports, export, theme, and session controls.</p>
        </div>
      </header>

      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
      {message ? <p className="muted">{message}</p> : null}

      <section className="section" aria-label="Integration status">
        <div className="panel">
          <div className="status-row">
            <strong>Garmin OAuth</strong>
            <span className="muted">Official Personal API sync ships in PR 3.</span>
            <span className="pill-state">unavailable</span>
          </div>
          <div className="status-row">
            <strong>Last webhook</strong>
            <span className="muted">No push/ping receiver configured.</span>
            <span className="pill-state">0</span>
          </div>
          <div className="status-row">
            <strong>Archive count</strong>
            <span className="muted">Use CSV / FIT uploads below to grow the archive.</span>
            <span className="pill-state">pending</span>
          </div>
          <div className="status-row">
            <strong>Signed in as</strong>
            <span>{user?.display_name ?? user?.username}</span>
            <span className="pill-state">active</span>
          </div>
        </div>
      </section>

      <section className="section grid-2" aria-label="Imports">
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
              {csvResult.errors.length ? ` · ${csvResult.errors.length} errors` : ""}
            </p>
          ) : null}
        </div>

        <div className="upload-zone">
          <h2>FIT file</h2>
          <p className="muted">
            Upgrades matching CSV rows with streams, splits, and richer metrics.
          </p>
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

      <section className="section" aria-label="Data ownership">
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

      <section className="section" aria-label="Preferences">
        <div className="panel row-between">
          <ThemeToggle />
          <button type="button" className="btn btn-ghost" onClick={() => void onLogout()}>
            Sign out
          </button>
        </div>
      </section>
    </>
  );
}
