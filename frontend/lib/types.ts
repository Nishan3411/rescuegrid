export type Role = "observer" | "operator" | "commander" | "admin";
export type Right = "view" | "verify" | "plan" | "start" | "approve" | "configure" | "users";
export interface Me { username: string; role: Role; rights: Right[] }

export interface World {
  width: number; height: number; rows: number; cols: number; cell: number; hours: number; start: string;
  osm_timestamp: string; credits: string[]; scenes: Record<string, string>;
}
export type Pt = [number, number];
export interface Poi { id: string; kind: string; name: string; x: number; y: number }
export interface City {
  buildings: { p: Pt[]; h: number; z: number }[];
  roads: { p: Pt[]; s: number; b: boolean }[];
  pois: Poi[];
  rivers: { name: string; pts: Pt[] }[];
  ponds: { name: string; pts: Pt[] }[];
  parks: { name: string; pts: Pt[] }[];
}
export interface Grid { ground: Float32Array; hand: Float32Array; fill: Float32Array; riverZ: Float32Array }

export interface TeamLive {
  id: string; name: string; mode: "boat" | "vehicle"; x: number; y: number;
  state: "available" | "pending" | "approved" | "active"; mission: number | null; source: "simulated" | "mqtt"; held: boolean;
}
export interface DroneLive { id: string; mission: number; x: number; y: number; alt: number; battery: number; state: string }
export interface Tick {
  type: "tick"; hour: number; stage: number; running: boolean; speed: number; teams: TeamLive[]; drones: DroneLive[];
  missions: { id: number; elapsed: number; total: number; held: string | null }[];
}
export interface FloodSummary {
  stage_m: number; flooded_km2: number; flooded_fraction: number; mean_depth_m: number; max_depth_m: number;
  roads_impassable_km: number; roads_total_km: number;
}
export type Weights = Record<string, number>;
export interface State extends Tick {
  exercise: number; peak_stage: number; stages: number[]; rain: number[]; flood: FloodSummary; planning_stage: number;
  weights: Weights; weight_help: Record<string, string>;
  mqtt: { connected: boolean; accepted: number; rejected: number } | null;
}
export interface Team {
  id: string; name: string; mode: "boat" | "vehicle"; seats: number; kits: number; base_name: string; x: number; y: number;
  state: TeamLive["state"]; mission_id: number | null;
}
export interface Clip {
  id: number; title: string; kind: "synthetic" | "real" | "upload"; credit: string; hour: number; stage: number;
  status: "ready" | "processing" | "done" | "failed"; error: string | null; located: number; progress: number | null;
  stats: { frames_sampled: number; boxes: number; candidates: number; short_tracks_dropped: number; boxes_without_position: number;
    duration_s: number; width: number; height: number; model: string } | null;
}
export interface Detection {
  id: number; clip_id: number; score: number; mean_score: number; sightings: number; t_first: number; t_last: number; t_best: number;
  box: number[]; trail: { t: number; box: number[]; s: number }[]; x: number | null; y: number | null; lat?: number; lon?: number;
  radius95: number | null; location_source: "projected" | "operator" | "none"; water_depth: number | null;
  status: "pending" | "confirmed" | "rejected"; reviewed_by: string | null; reviewed_at: string | null; note: string; incident_id: number | null;
}
export interface Incident {
  id: number; x: number; y: number; lat: number; lon: number; radius95: number | null; people: number; exposure: string;
  vulnerability: string; first_seen_hour: number; source: string; status: "open" | "assigned" | "on_board" | "delivered" | "closed";
  note: string; created_by: string; created_at: string; depth_now: number; depth_later: number; vehicle_reachable: boolean;
  priority: { score: number; factors: Record<string, number>; contributions: Record<string, number> };
}
export interface Leg { to: string; start: number; seconds: number; metres: number; wet_metres: number; max_depth: number;
  steps: { road: string; m: number; depth: number }[] }
export interface RescuePlan {
  kind: "rescue"; team: string; mode: "boat" | "vehicle"; stage: number; hour: number; total_s: number; metres: number; wet_metres: number;
  max_depth: number; people: number; pts: Pt[]; t: number[]; legs: Leg[]; dropoff: { name: string; x: number; y: number };
  stops: { incident: number; x: number; y: number; people: number; arrive: number; depart: number }[];
}
export interface SurveySim {
  duration: number; total_s?: number; swath: number; lanes: number; coverage: number; min_separation: number | null; conflicts: number;
  finished: boolean; dt: number; strips: [Pt, Pt][];
  drones: { id: string; altitude: number; sorties: number; min_battery: number; track: [number, number, number, number, string][] }[];
  events: { t: number; drone: string; event: string }[];
}
export interface SurveyPlan extends SurveySim {
  kind: "survey"; total_s: number;
  request: { x: number; y: number; width: number; height: number; base: Pt; drones: number; altitude: number; seed: number; wind: number };
}
export interface Mission {
  id: number; kind: "rescue" | "survey"; team_id: string | null; title: string;
  status: "pending" | "approved" | "rejected" | "cancelled" | "active" | "completed" | "aborted"; created_at: string;
  plan: RescuePlan | SurveyPlan; plan_hash: string; created_by: string; approved_by: string | null; decision_note: string;
  elapsed: number; held: string | null;
}
export interface PlanSide {
  method: string; proven_optimal: boolean; value: number; people: number; incidents: number; last_arrival_min: number;
  teams: { team: string; incidents: number[]; last_arrival_s: number }[]; unassigned: Record<string, string>;
}
export interface PlanPreview { stage: number; optimised: PlanSide; greedy: PlanSide }
export interface RouteResult {
  pts: Pt[]; seconds: number; metres: number; wet_metres: number; max_depth: number; offroad_m: number; expanded: number; stage: number;
  steps: { road: string; m: number; depth: number }[]; dijkstra: { seconds: number; expanded: number };
}
export interface ForecastModel {
  mae: number; rmse: number; nse: number; high_flow_hits: number; high_flow_misses: number; high_flow_false_alarms: number;
  mae_skill_vs_persistence?: number; skill_ci95?: Pt;
}
export interface Forecast {
  horizons: { horizon_days: number; n_train: number; n_valid: number; n_test: number; test_years: number[]; high_flow_threshold_m3s: number;
    models: Record<"persistence" | "ridge" | "ridge_perfect_rain", ForecastModel> }[];
  series: { dates: string[]; observed: number[]; persistence: number[]; ridge: number[]; ridge_perfect_rain: number[] };
}
export interface SatInfo {
  scenes: Record<string, string>; credit: string; ndwi_threshold: number; permanent_water_km2: number;
  comparison: { stage_m: number; radar_open_water_km2: number; model_km2: number; iou: number; radar_water_inside_model: number;
    model_seen_by_radar: number; model_area_radar_blind: number }[];
}
export interface AuditEntry { seq: number; at: string; actor: string; action: string; subject: string; detail: Record<string, unknown> }
export interface AuditLog { intact: boolean; entries: AuditEntry[] }
export interface Message {
  id: number; audience: "residents" | "teams" | "hospitals"; channel: "text" | "voice" | "radio"; body: string;
  x: number | null; y: number | null; radius: number | null; hour: number; status: "draft" | "approved" | "withdrawn";
  created_by: string; created_at: string; decided_by: string | null; decided_at: string | null; buildings?: number; buildings_wet?: number;
}
export interface History {
  exercise: number; hour: number; entries: AuditEntry[];
  tracks: { mission: number; hour: number[]; elapsed: number[]; held: boolean[] }[];
}
export interface FloodSeries {
  stage_m: number[]; flooded_km2: number[]; mean_depth_m: number[]; roads_impassable_km: number[]; roads_total_km: number;
  buildings: number[]; buildings_total: number; health: number[]; health_total: number;
}
