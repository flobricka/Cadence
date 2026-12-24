/** Answers the app's `/api/v1` calls in the browser from the sample data. */
import type { SessionMove, TrainingPlanSession, UserSettingsPatch } from "../src/api/types";
import * as db from "./data";

let signedIn = true;
let connected = true;
let synced = false;
let lastSync = new Date(Date.now() - 47 * 60_000).toISOString();
const later = <T>(value: T) => new Promise<T>((resolve) => setTimeout(() => resolve(value), 120));
const user = { id: 1, username: "runner", display_name: "Sample runner", created_at: "2020-01-01T00:00:00Z" };

function apply(id: number, side: "before" | "after") {
  const p = db.proposals.find((x) => x.id === id)!;
  for (const c of p.proposed_changes) {
    const s = db.plan.sessions.find((x) => x.id === c.session_id);
    if (s) Object.assign(s, c[side]);
  }
  return p;
}

function route(method: string, path: string, q: URLSearchParams, body: unknown): unknown {
  const now = new Date().toISOString();
  const parts = path.split("/");
  const id = Number(parts.at(-1));
  if (path === "/auth/me") return signedIn ? user : undefined;
  if (path === "/auth/login") {
    signedIn = true;
    return user;
  }
  if (path === "/auth/logout") return ((signedIn = false), { detail: "Logged out" });
  if (path === "/activities") {
    const size = Number(q.get("page_size") ?? 25);
    const page = Number(q.get("page") ?? 1);
    const from = q.get("date_from");
    const to = q.get("date_to");
    const rows = db.activities.filter(
      (a) =>
        (!q.get("sport") || a.sport === q.get("sport")) &&
        (!from || new Date(a.start_time) >= new Date(from)) &&
        (!to || new Date(a.start_time) <= new Date(to)),
    );
    return { items: rows.slice((page - 1) * size, page * size), total: rows.length, page, page_size: size };
  }
  if (path.endsWith("/rivals")) return db.rivals(Number(parts.at(-2)));
  if (path === "/settings") {
    const patch = body as UserSettingsPatch | null;
    Object.assign(db.settings.goals, patch?.goals);
    Object.assign(db.settings.interface, patch?.interface);
    return structuredClone(db.settings);
  }
  if (path.startsWith("/activities/")) return db.detail(id) ?? undefined;
  if (path === "/prs") return db.prs();
  if (path === "/analytics/heatmap") return db.heatmap(Number(q.get("year")), q.get("sport") ?? undefined);
  if (path === "/dashboard/archive") return db.archive(Number(q.get("year_from")), Number(q.get("year_to")), q.get("sport") ?? undefined);
  if (path === "/training-plans") return { items: [structuredClone(db.plan)], total: 1 };
  if (/^\/training-plans\/\d+\/sessions$/.test(path)) {
    for (const m of (body as { moves: SessionMove[] }).moves) {
      const s = db.plan.sessions.find((x) => x.id === m.session_id);
      if (s) Object.assign(s, { week_number: m.week_number, day_of_week: m.day_of_week });
    }
    return structuredClone(db.plan);
  }
  if (path === "/garmin-push/status") return { status: "connected", source: "password", expires_at: null, updated_at: now };
  if (path.endsWith("/push-garmin")) {
    const send = (s: TrainingPlanSession) => {
      Object.assign(s, { garmin_workout_id: String(9000 + s.id), garmin_pushed_at: now, garmin_scheduled_date: db.scheduledDate(s) });
      return { session_id: s.id, ok: true, garmin_workout_id: String(9000 + s.id), garmin_scheduled_date: s.garmin_scheduled_date, garmin_pushed_at: now, error: null };
    };
    if (path.startsWith("/plans/sessions/")) return send(db.plan.sessions.find((s) => s.id === Number(parts.at(-2)))!);
    const week = Number(parts.at(-2));
    const results = db.plan.sessions.filter((s) => s.week_number === week && s.completed_activity_id == null).map(send);
    return { plan_id: 1, week_number: week, pushed: results.length, failed: 0, results };
  }
  if (path === "/coaching/proposals") return { items: structuredClone(db.proposals), total: db.proposals.length };
  if (path.endsWith("/generate")) return { items: [], created: 0, detail: "No new suggestions." };
  if (path.startsWith("/coaching/proposals/")) {
    const pid = Number(parts.at(-2));
    const action = parts.at(-1);
    const p = apply(pid, action === "accept" ? "after" : "before");
    p.status = action === "accept" ? "accepted" : action === "reject" ? "rejected" : "undone";
    p.reviewed_at = now;
    return structuredClone(p);
  }
  if (path === "/integrations/garmin/status") return db.garmin(connected, lastSync);
  if (path === "/integrations/garmin/key") {
    connected = method !== "DELETE";
    return { detail: connected ? "Garmin key saved." : "Garmin disconnected.", connection: "connected", key_expires_at: null, validated: true };
  }
  if (path === "/integrations/garmin/sync") {
    lastSync = now;
    if (!synced) db.runFaster5k();
    synced = true;
    return { detail: "Synced. 1 new activity.", run: db.garmin(true, now).last_sync };
  }
  if (path === "/auth/passkeys") return { items: [...db.passkeys] };
  if (path.startsWith("/auth/passkeys/") && method === "DELETE") return db.passkeys.splice(0), null;
  if (path === "/mcp/tokens" && method === "POST") {
    const t = { id: 2, token_prefix: "cad_mcp_smpl", created_at: now, last_used_at: null, revoked_at: null, ...(body as { label: string; scopes: string[]; expires_at: null }) };
    db.tokens.push(t);
    return { ...t, token: "cad_mcp_smpl-this-is-sample-data" };
  }
  if (path === "/mcp/tokens") return { items: [...db.tokens] };
  if (path.startsWith("/mcp/tokens/")) {
    const t = db.tokens.find((x) => x.id === id)!;
    t.revoked_at = now;
    return { ...t };
  }
  return undefined;
}

export function installDemoApi() {
  const real = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const url = new URL(String(input instanceof Request ? input.url : input), "http://demo.local");
    if (!url.pathname.startsWith("/api/v1")) return real(input, init);
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    const result = route(init?.method ?? "GET", url.pathname.slice(7), url.searchParams, body);
    // Garmin takes a moment in real life too.
    if (/sync$|push-garmin$/.test(url.pathname)) await new Promise((r) => setTimeout(r, 2400));
    await later(null);
    if (result === undefined) return new Response(JSON.stringify({ detail: "Switched off here: this is sample data." }), { status: url.pathname.endsWith("/me") ? 401 : 404 });
    return new Response(JSON.stringify(result), { status: 200 });
  };
}
