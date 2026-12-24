export interface User {
  id: number;
  username: string;
  display_name: string | null;
  created_at: string;
}

export interface ActivitySummary {
  id: number;
  garmin_activity_id: string | null;
  sport: string;
  title: string | null;
  start_time: string;
  duration_s: number | null;
  moving_time_s: number | null;
  distance_m: number | null;
  elevation_gain_m: number | null;
  avg_hr: number | null;
  max_hr: number | null;
  avg_pace_s_per_km: number | null;
  calories: number | null;
  source: string;
  has_streams: boolean;
}

export interface ActivityStream {
  splits: Array<Record<string, unknown>> | null;
  series: {
    timestamps?: Array<number | null>;
    lat?: Array<number | null>;
    lon?: Array<number | null>;
    hr?: Array<number | null>;
    cadence?: Array<number | null>;
    altitude?: Array<number | null>;
    distance?: Array<number | null>;
    speed?: Array<number | null>;
    pace?: Array<number | null>;
  } | null;
  sample_count: number | null;
}

export interface ActivityDetail extends ActivitySummary {
  elevation_loss_m: number | null;
  avg_cadence: number | null;
  max_cadence: number | null;
  best_pace_s_per_km: number | null;
  notes: string | null;
  raw_summary: Record<string, unknown> | null;
  stream: ActivityStream | null;
}

export interface ActivityList {
  items: ActivitySummary[];
  total: number;
  page: number;
  page_size: number;
}

export interface Effort {
  label: string;
  distance_m: number | null;
  best_time_s: number | null;
  best_pace_s_per_km: number | null;
  activity_id: number | null;
  achieved_at: string | null;
  target_time_s: number | null;
  time_gap_s: number | null;
  pace_gap_s_per_km: number | null;
  race_date?: string | null;
}

export interface PRReport {
  efforts: Effort[];
  longest_run: Effort;
  biggest_climb: Effort;
  targets: Record<string, number>;
}

export interface DaySquare {
  day: string;
  distance_m: number;
  duration_s: number;
  count: number;
  elevation_m?: number;
}

export interface Heatmap {
  year: number;
  days: DaySquare[];
  current_streak: number;
  longest_streak: number;
  quiet_weeks: number;
  total_distance_m: number;
  total_duration_s: number;
  total_activities: number;
  total_elevation_m?: number;
}

export interface RidgelineYear {
  year: number;
  months: number[];
}

export interface MonthlySportKm {
  year: number;
  month: number;
  label: string;
  running: number;
  cycling: number;
  other: number;
}

export interface DashboardArchive {
  total_distance_m: number;
  total_activities: number;
  first_year: number | null;
  year_from: number;
  year_to: number;
  ridgeline: RidgelineYear[];
  monthly_by_sport: MonthlySportKm[];
}

export interface ImportResult {
  created: number;
  updated: number;
  upgraded: number;
  skipped: number;
  errors: string[];
  activity_id?: number | null;
}

export interface TrainingPlanSession {
  id: number;
  week_number: number;
  day_of_week: number | null;
  focus: string | null;
  planned_distance_m: number | null;
  planned_duration_s: number | null;
  zones: string | null;
  notes: string | null;
  completed_activity_id: number | null;
  garmin_workout_id?: string | null;
  garmin_scheduled_date?: string | null;
  garmin_pushed_at?: string | null;
  garmin_push_error?: string | null;
  created_at: string;
}

export interface TrainingPlan {
  id: number;
  name: string;
  description: string | null;
  start_date: string | null;
  end_date: string | null;
  status: string;
  created_at: string;
  updated_at: string;
  sessions: TrainingPlanSession[];
}

export interface TrainingPlanList {
  items: TrainingPlan[];
  total: number;
}

export type ProposalStatus = "pending" | "accepted" | "rejected" | "undone";

export interface ProposalEvidence {
  type: string;
  label: string;
  detail?: string | null;
  value?: number | string | null;
  activity_id?: number | null;
  day?: string | null;
}

export interface ProposedSessionChange {
  session_id: number;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

export interface AiProposal {
  id: number;
  user_id: number;
  training_plan_id: number | null;
  status: ProposalStatus;
  title: string;
  summary: string;
  reason: string;
  evidence: ProposalEvidence[];
  proposed_changes: ProposedSessionChange[];
  previous_snapshot: { sessions?: Array<Record<string, unknown>> } | null;
  rejection_note: string | null;
  created_at: string;
  reviewed_at: string | null;
  undone_at: string | null;
}

export interface AiProposalList {
  items: AiProposal[];
  total: number;
}

export interface AiProposalGenerateResult {
  items: AiProposal[];
  created: number;
  detail: string;
}

export type HealthState = "confirmed" | "pending" | "stale" | "unavailable";
export type GarminConnection = "connected" | "disconnected";
export type SyncRunStatus = "running" | "succeeded" | "failed" | "skipped" | "never";

export interface HealthMetricStatus {
  key: string;
  label: string;
  state: HealthState;
  detail: string;
  last_day: string | null;
  age_days: number | null;
}

export interface SyncRun {
  id: number;
  status: string;
  started_at: string;
  finished_at: string | null;
  activities_fetched: number;
  activities_created: number;
  activities_upgraded: number;
  health_days_synced: number;
  error_summary: string | null;
  lookback_days: number | null;
}

export interface GarminStatus {
  connection: GarminConnection;
  key_expires_at: string | null;
  key_set_at: string | null;
  token_cached: boolean;
  token_expires_at: string | null;
  last_sync_at: string | null;
  last_sync_status: SyncRunStatus;
  last_sync: SyncRun | null;
  archive_count: number;
  archive_distance_m: number;
  health: HealthMetricStatus[];
  sync_in_progress: boolean;
}

export interface GarminKeyStored {
  detail: string;
  connection: GarminConnection;
  key_expires_at: string | null;
  validated: boolean;
}

export interface GarminSyncResult {
  run: SyncRun;
  detail: string;
}

export interface Passkey {
  id: number;
  label: string | null;
  created_at: string;
  last_used_at: string | null;
}

export interface PasskeyList {
  items: Passkey[];
}

export type GarminPushStatus =
  | "connected"
  | "pending_mfa"
  | "expired"
  | "disconnected";

export type GarminPushSource = "credentials" | "token_bundle";

export interface GarminPushConnectionStatus {
  status: GarminPushStatus;
  source: GarminPushSource | null;
  expires_at: string | null;
  updated_at: string | null;
  mfa_pending?: boolean;
}

export interface GarminPushConnectResult {
  status: GarminPushStatus;
  source: GarminPushSource | null;
  expires_at: string | null;
  mfa_ticket?: string | null;
}

export interface GarminPushSessionResult {
  session_id: number;
  ok: boolean;
  garmin_workout_id: string | null;
  garmin_scheduled_date: string | null;
  garmin_pushed_at: string | null;
  error: string | null;
  detail?: string | null;
}

export interface GarminPushWeekResult {
  plan_id: number;
  week_number: number;
  pushed: number;
  failed: number;
  results: GarminPushSessionResult[];
}

export type McpScope =
  | "read:activities"
  | "read:prs"
  | "read:plans"
  | "read:health"
  | "write:activities"
  | "write:plans"
  | "write:coaching";

export interface McpToken {
  id: number;
  label: string;
  token_prefix: string;
  scopes: McpScope[] | string[];
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
  revoked_at: string | null;
}

export interface McpTokenList {
  items: McpToken[];
}

export interface McpTokenCreated extends McpToken {
  token: string;
}

export interface ApiErrorBody {
  detail?: string | Array<{ msg?: string }>;
}

export interface Rivals {
  /** The latest earlier activity over about the same distance. */
  last: ActivitySummary | null;
  /** The fastest one. */
  best: ActivitySummary | null;
}

export type RaceLabel = "5K" | "10K" | "Half Marathon";

export interface RaceGoal {
  target_time_s: number;
  race_date: string | null;
}

export type Kit = "munich" | "lilac" | "tartan" | "cinder";
export type MotionLevel = "full" | "calm" | "off";
export type BlockId = "week" | "twelve" | "goals" | "latest" | "beats" | "archive";

export interface OverviewBlock {
  id: BlockId;
  wide: boolean;
  hidden: boolean;
}

export interface InterfaceSettings {
  kit: Kit;
  motion: MotionLevel;
  unit: "km" | "mi";
  overview: OverviewBlock[];
  /** Best times already celebrated. Null until the app has looked once. */
  seen_bests: Partial<Record<RaceLabel, number>> | null;
}

export interface UserSettings {
  goals: Record<RaceLabel, RaceGoal>;
  interface: InterfaceSettings;
}

export interface UserSettingsPatch {
  goals?: Partial<Record<RaceLabel, RaceGoal>>;
  interface?: Partial<InterfaceSettings>;
}

export interface SessionMove {
  session_id: number;
  week_number: number;
  day_of_week: number;
}
