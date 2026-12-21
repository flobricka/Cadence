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

export interface ApiErrorBody {
  detail?: string | Array<{ msg?: string }>;
}
