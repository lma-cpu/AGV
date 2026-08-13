import { apiReq } from "./request";
import type { LiveKpis, ScenarioSpec, SimState } from "../types";

export function getSimState(): Promise<SimState> {
  return apiReq<SimState>("/api/sim/state");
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
