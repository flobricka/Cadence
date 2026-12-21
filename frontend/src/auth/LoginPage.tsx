import { useMemo, useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { ApiError } from "../api/client";
import { describePasskeyError, passkeysSupported } from "../lib/passkeys";
import { useAuth } from "./AuthContext";

export function LoginPage() {
  const { user, loading, login, loginWithPasskey } = useAuth();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canUsePasskey = useMemo(() => passkeysSupported(), []);

  if (!loading && user) {
    const redirectTo = (location.state as { from?: string } | null)?.from ?? "/";
    return <Navigate to={redirectTo} replace />;
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await login(username.trim(), password);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Login failed. Check credentials.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function onPasskey() {
    setPasskeyBusy(true);
    setError(null);
    try {
      await loginWithPasskey();
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : describePasskeyError(err),
      );
    } finally {
      setPasskeyBusy(false);
    }
  }

  return (
    <div className="login-shell">
      <form className="login-panel" onSubmit={onSubmit} aria-labelledby="login-title">
        <div>
          <h1 id="login-title" className="app-brand" style={{ color: "var(--text)" }}>
            Cadence
          </h1>
          <p className="muted" style={{ marginTop: "0.35rem" }}>
            Sign in to your training archive.
          </p>
        </div>

        <div className="field">
          <label htmlFor="username">Username</label>
          <input
            id="username"
            name="username"
            autoComplete="username"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </div>

        <div className="field">
          <label htmlFor="password">Password</label>
          <input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>

        {error ? (
          <p className="error-text" role="alert">
            {error}
          </p>
        ) : null}

        <button className="btn btn-primary" type="submit" disabled={submitting || passkeyBusy}>
          {submitting ? "Signing in…" : "Sign in"}
        </button>

        <div className="login-divider" role="separator" aria-hidden="true">
          <span>or</span>
        </div>

        {canUsePasskey ? (
          <button
            type="button"
            className="btn btn-ghost"
            onClick={() => void onPasskey()}
            disabled={submitting || passkeyBusy}
          >
            {passkeyBusy ? "Waiting for passkey…" : "Sign in with passkey"}
          </button>
        ) : (
          <p className="muted" style={{ fontSize: "0.875rem" }}>
            Passkeys are not supported in this browser. Use your password.
          </p>
        )}
      </form>
    </div>
  );
}
