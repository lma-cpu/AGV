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
  battery_level: number;
  speed: number;
  status: "idle" | "en_route" | "charging" | "maintenance";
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

export interface FleetState {
  agvs: AGV[];
  active_tasks: number;
  pending_tasks: number;
  recent_events: string[];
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

export interface PathResult {
  path: string[];
  cost: number;
  nodes_expanded: number;
  planning_time_ms: number;
  algorithm: string;
  steps: SearchStep[];
}

export interface SearchStep {
  node: string;
  phase: "open" | "closed" | "current" | "path";
  g_cost: number;
  f_cost: number;
}

export type ViewType = "dashboard" | "fleet" | "yard" | "analytics" | "reports" | "ai" | "settings";
export type AccentTheme = "orange" | "blue";
