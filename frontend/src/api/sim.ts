import type { LiveKpis, ScenarioSpec, SimState } from "../types";

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const resp = await fetch(url, init);
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || (data as { error?: string }).error) {
    throw new Error((data as { error?: string }).error ?? `Request failed: ${resp.status}`);
  }
  return data as T;
}

export function getSimState(): Promise<SimState> {
  return req<SimState>("/api/sim/state");
}

export function getSimKpis(): Promise<LiveKpis> {
  return req<LiveKpis>("/api/sim/kpis");
}

export function configureSim(spec: ScenarioSpec): Promise<{ status: string; spec: ScenarioSpec; kpis: LiveKpis }> {
  return req<{ status: string; spec: ScenarioSpec; kpis: LiveKpis }>("/api/sim/configure", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ spec }),
  });
}
