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
  pickup_path_index: number;
  loaded: boolean;
  priority: number;
  rescuable?: boolean;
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
  container_id?: string | null;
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
  /** Whole-metre assignment cost: raw distance + congestion penalty. */
  effective_cost: number;
  pickup: string;
  /** Effective priority after any wait-time escalation. */
  priority: number;
  /** Base priority, present only when the KB boosted the task. */
  base_priority?: number;
  /** How the winner won: nearest | tie_break_battery | congestion_avoided | only_candidate. */
  why?: string;
  /** Which kind of round produced this decision: dispatch | reassignment. */
  source?: string;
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
  /** Round kind: "dispatch" (normal) or "reassignment" (recovery after a
   *  low-battery AGV dropped its task). */
  source?: string;
  decisions: PrologDecision[];
  trace: PrologTrace;
  elapsed_ms: number;
  error: string | null;
  /** Outcome of the round: dispatched | no_idle_agv | error. */
  outcome?: "dispatched" | "no_idle_agv" | "error";
}

export interface PrologStatus {
  available: boolean;
  assignment_policy: string;
  last_dispatch: PrologLastDispatch | null;
}

/* ------------------------------------------------------------------ */
/* Prolog page (rules / tuning / history)                              */
/* ------------------------------------------------------------------ */

export interface PrologTuning {
  /** Sim-seconds before a starving task escalates one priority rank. */
  wait_boost_after: number;
  /** Virtual metres of cost per unit of congested-corridor exposure. */
  congestion_penalty_per: number;
}

export interface PrologRuleDoc {
  rule: string;
  title: string;
  explains: string;
}

export interface PrologRulesPayload {
  docs: PrologRuleDoc[];
  tuning: PrologTuning;
}

export interface PrologHistoryEntry {
  sim_time: number;
  wall_clock?: number;
  source?: string;
  ok: boolean;
  /** Outcome of the round: dispatched | no_idle_agv | error. */
  outcome?: "dispatched" | "no_idle_agv" | "error";
  elapsed_ms?: number | null;
  error?: string | null;
  decisions: PrologDecision[];
}

export type ViewType = "dashboard" | "fleet" | "tasks" | "prolog" | "yard" | "analytics" | "simulation" | "settings";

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
  containers_picked: number;
  containers_dropped: number;
}

export interface ContainerState {
  /** Per-node in-port container stock. */
  stock: Record<string, number>;
  /** Per-area occupancy (qc / block / yard / gate). */
  areas: Record<string, number>;
  /** Directed throughput between areas, e.g. "qc->block". */
  throughput: Record<string, number>;
  /** Moves that delivered a container to each node. */
  area_moves: Record<string, number>;
  /** Cumulative pickups per area (qc / block / yard / gate). */
  area_pickups: Record<string, number>;
  /** Cumulative dropoffs per area (qc / block / yard / gate). */
  area_dropoffs: Record<string, number>;
  /** Cumulative pickups per working node: block letter (A..F), crane id (QC-1..), yard, gate. */
  node_pickups: Record<string, number>;
  /** Cumulative dropoffs per working node: block letter (A..F), crane id (QC-1..), yard, gate. */
  node_dropoffs: Record<string, number>;
  /** Port boundary counters: entered, exited, imports_handled, exports_handled. */
  counters: Record<string, number>;
  /** Containers currently on an AGV in transit. */
  in_transit: number;
  /** Containers that have left the port. */
  outbound: number;
}

export interface SimState {
  kpis: LiveKpis;
  sim_time: number;
  spec: ScenarioSpec | null;
  speed: number;
  engine_version?: string;
  /** Per-node container stock, from the backend inventory. */
  container_counts?: Record<string, number>;
  /** Nested container inventory/flow, from the backend fleet state. */
  fleet?: {
    inventory?: Record<string, number>;
    container_flow?: Record<string, number>;
    container_state?: ContainerState;
  };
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
  container_seed: Record<string, number> | null;
  workflow_mix?: number;
  import_share?: number;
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
