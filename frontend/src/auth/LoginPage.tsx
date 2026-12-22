import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Navigate, useLocation } from "react-router-dom";

import { ApiError } from "../api/client";
import { describePasskeyError, passkeysSupported } from "../lib/passkeys";
import { useAuth } from "./AuthContext";

/** The last bend, seen from above: eight lanes and one runner. */
function Lanes() {
  const lanes = Array.from({ length: 9 }, (_, i) => 330 + i * 46);
  return (
    <svg
      className="login-lanes"
      viewBox="0 0 1280 860"
      preserveAspectRatio="xMaxYMid slice"
      aria-hidden="true"
    >
      <g transform="translate(1240 470)" fill="none">
        <circle r={514} stroke="var(--track)" strokeWidth={372} />
        {lanes.map((r) => (
          <circle key={r} r={r} stroke="var(--track-line)" strokeWidth={4} />
        ))}
        <path d="M-330 0H-698" stroke="var(--target)" strokeWidth={9} />
        <circle cx={-432} cy={-196} r={19} fill="var(--mark-run)" stroke="#fff" strokeWidth={5} />
      </g>
    </svg>
  );
}

export function LoginPage() {
  const { user, loading, login, loginWithPasskey } = useAuth();
  const location = useLocation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canUsePasskey = useMemo(() => passkeysSupported(), []);

  useEffect(() => {
    document.title = "Sign in | Cadence";
  }, []);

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
    <main className="login">
      <Lanes />
      <form onSubmit={onSubmit} aria-labelledby="login-title">
        <h1 id="login-title">Cadence</h1>
        <p>Sign in to your training.</p>

        <div className="input">
          <label htmlFor="username">Username</label>
          <input
            id="username"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            required
            value={username}
            onChange={(e) => setUsername(e.target.value)}
          />
        </div>

        <div className="input">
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

        {error ? <p role="alert">{error}</p> : null}

        <button className="btn btn-primary" type="submit" disabled={submitting || passkeyBusy}>
          {submitting ? "Signing in…" : "Sign in"}
        </button>

        {canUsePasskey ? (
          <button
            type="button"
            className="btn"
            onClick={() => void onPasskey()}
            disabled={submitting || passkeyBusy}
          >
            {passkeyBusy ? "Waiting for passkey…" : "Sign in with passkey"}
          </button>
        ) : (
          <p className="small">Passkeys are not supported in this browser. Use your password.</p>
        )}
      </form>
    </main>
  );
}
