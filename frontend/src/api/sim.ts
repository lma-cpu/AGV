import { apiReq } from "./request";
import type { AGV, GraphData, LiveKpis, LogEvent, ScenarioSpec, SimState, TasksData } from "../types";

export function getSimState(): Promise<SimState> {
  return apiReq<SimState>("/api/sim/state");
}

export function getGraph(): Promise<GraphData> {
  return apiReq<GraphData>("/api/graph");
}

export function getFleet(): Promise<{ agvs: AGV[]; battery_threshold?: number }> {
  return apiReq<{ agvs: AGV[]; battery_threshold?: number }>("/api/fleet");
}

export function getEvents(limit = 50): Promise<{ events: LogEvent[] }> {
  return apiReq<{ events: LogEvent[] }>(`/api/events?limit=${limit}`);
}

export function getTasks(): Promise<TasksData> {
  return apiReq<TasksData>("/api/tasks");
}

export function getSimKpis(): Promise<LiveKpis> {
  return apiReq<LiveKpis>("/api/sim/kpis");
}

export function configureSim(spec: ScenarioSpec): Promise<{ status: string; spec: ScenarioSpec; kpis: LiveKpis }> {
  return apiReq<{ status: string; spec: ScenarioSpec; kpis: LiveKpis }>("/api/sim/configure", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ spec }),
  });
}
