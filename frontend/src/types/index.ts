export interface GraphNode {
  id: string;
  x: number;
  y: number;
  zone: string;
  type: string;
}

export interface GraphEdge {
  n1: string;
  n2: string;
  cost: number;
  congestion: number;
  directed: boolean;
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface AGV {
  id: string;
  x: number;
  y: number;
  battery: number;
  speed: number;
  status: "idle" | "en_route" | "charging" | "disabled" | "maintenance";
  is_crane: boolean;
  towing: string;
  is_charging: boolean;
  charging_state: "not_charging" | "routing_to_station" | "charging";
  charging_station_destination: string;
  current_node: string;
  destination: string;
  current_task_id: string | null;
  path: string[];
  path_index: number;
  priority: number;
}

export interface LogEvent {
  id: string;
  type: string;
  message: string;
  severity: string;
  agv_id: string;
  timestamp: number;
}

export interface Task {
  id: string;
  pickup_node: string;
  dropoff_node: string;
  status: "pending" | "active" | "completed";
  priority: "low" | "normal" | "high" | "emergency";
  assigned_agv: string | null;
  created_at: number;
  completed_at: number | null;
}

export interface TasksData {
  pending: Task[];
  active: Task[];
  completed: Task[];
}

/* ------------------------------------------------------------------ */
/* Prolog dispatch trace                                               */
/* ------------------------------------------------------------------ */

export interface PrologDecision {
  task_id: string;
  agv_id: string;
  battery: number;
  node: string;
  distance: number;
  pickup: string;
  priority: number;
}

export interface PrologCandidate {
  task_id: string;
  agv_id: string;
  battery: number;
  status: string;
  distance: number;
}

export interface PrologRejected {
  task_id: string;
  agv_id: string;
  battery: number;
  floor: number;
  distance: number;
  reason: string;
}

export interface PrologTrace {
  candidates: PrologCandidate[];
  rejected: PrologRejected[];
}

export interface PrologLastDispatch {
  ok: boolean;
  decisions: PrologDecision[];
  trace: PrologTrace;
  elapsed_ms: number;
  error: string | null;
}

export interface PrologStatus {
  available: boolean;
  assignment_policy: string;
  last_dispatch: PrologLastDispatch | null;
}

export type ViewType = "dashboard" | "fleet" | "tasks" | "yard" | "analytics" | "reports" | "simulation" | "settings";

/* ------------------------------------------------------------------ */
/* Live simulation state                                               */
/* ------------------------------------------------------------------ */

export interface LiveKpis {
  sim_time: number;
  tasks_created: number;
  tasks_completed: number;
  completion_rate: number;
  moves_per_hour: number;
  avg_task_latency_s: number;
  p50_task_latency_s: number;
  p95_task_latency_s: number;
  utilization_pct: number;
  charging_pct: number;
  downtime_pct: number;
  disabled_count: number;
  rescue_count: number;
  avg_rescue_recovery_s: number;
  charging_sessions: number;
  avg_queue_depth: number;
  fleet_cost: number;
  energy_cost: number;
  cost_per_move: number;
}

export interface SimState {
  kpis: LiveKpis;
  sim_time: number;
  spec: ScenarioSpec | null;
  speed: number;
  engine_version?: string;
}

/* ------------------------------------------------------------------ */
/* What-if planner                                                     */
/* ------------------------------------------------------------------ */

export interface ScenarioSpec {
  name: string;
  fleet_size: number;
  crane_count: number;
  battery_threshold: number;
  charge_rate: number;
  battery_drain_rate: number;
  agv_speed: number;
  algorithm: "astar" | "dijkstra";
  assignment_policy: "first_idle" | "nearest" | "highest_battery" | "round_robin" | "prolog";
  congestion_sensitivity: number;
  reservation_margin_s: number;
  charging_stations: string[];
  closed_edges: string[][];
  task_mode: "list" | "arrival";
  task_list: string[][];
  task_arrival_rate: number;
  task_count: number;
  seeds: number;
  sim_time_cap: number;
  warmup_s: number;
  stall_detect_s: number;
  timeline_step_s: number;
  record_interval_s: number;
  agv_cost_per_hour: number;
  energy_cost_per_battery_pct: number;
}

export interface AggStat {
  mean: number;
  p95: number;
  min: number;
  max: number;
  std: number;
}

export interface AggregatedKpis {
  tasks_created: AggStat;
  tasks_completed: AggStat;
  completion_rate: AggStat;
  moves_per_hour: AggStat;
  avg_task_latency_s: AggStat;
  p50_task_latency_s: AggStat;
  p95_task_latency_s: AggStat;
  utilization_pct: AggStat;
  charging_pct: AggStat;
  downtime_pct: AggStat;
  disabled_count: AggStat;
  rescue_count: AggStat;
  avg_rescue_recovery_s: AggStat;
  charging_sessions: AggStat;
  avg_queue_depth: AggStat;
  fleet_cost: AggStat;
  energy_cost: AggStat;
  cost_per_move: AggStat;
  [key: string]: AggStat;
}

export interface RunSummary {
  seed: number;
  termination_reason: "all_completed" | "time_cap" | "stalled";
  sim_seconds: number;
  wall_time_ms: number;
  kpis: Record<string, number>;
}

export interface TimelinePoint {
  t: number;
  completed: number;
  pending: number;
  active: number;
  en_route: number;
  charging: number;
  disabled: number;
  idle: number;
  avg_battery: number;
  max_queue: number;
}

export interface ScenarioResult {
  name: string;
  spec: ScenarioSpec;
  runs: RunSummary[];
  aggregated: AggregatedKpis;
  timeline: TimelinePoint[];
  events: LogEvent[];
  engine_version: string;
  scenario_id?: string;
  recording?: RecordingMeta | null;
}

export interface RecordingMeta {
  recording_id: string;
  frames: number;
  interval_s: number;
  sim_seconds: number;
}

export interface FleetFrame {
  t: number;
  fleet: AGV[];
}

export interface ReplayRecording {
  recording_id: string;
  name: string;
  interval_s: number;
  sim_seconds: number;
  graph: GraphData;
  frames: FleetFrame[];
}

export interface ScenarioListItem {
  id: string;
  name: string;
  created_at: number;
  latest: ScenarioResult | null;
}

export interface CompareRow {
  scenario_id: string;
  name: string;
  spec: ScenarioSpec;
  termination_reasons: string[];
  sim_seconds: number;
  wall_time_ms: number;
  aggregated: AggregatedKpis;
  timeline: TimelinePoint[];
}

export interface CompareResult {
  rows: CompareRow[];
}
