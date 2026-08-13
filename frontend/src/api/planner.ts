import { apiReq } from "./request";
import type {
  CompareResult,
  RecordingMeta,
  ReplayRecording,
  ScenarioListItem,
  ScenarioResult,
  ScenarioSpec,
} from "../types";

export async function listScenarios(): Promise<ScenarioListItem[]> {
  const data = await apiReq<{ scenarios: ScenarioListItem[] }>("/api/scenarios");
  return data.scenarios;
}

export async function createScenario(spec: ScenarioSpec): Promise<{ id: string; name: string }> {
  return apiReq<{ id: string; name: string }>("/api/scenarios", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ spec }),
  });
}

export async function runScenario(sid: string): Promise<ScenarioResult> {
  return apiReq<ScenarioResult>(`/api/scenarios/${sid}/run`, { method: "POST" });
}

export async function getScenario(sid: string): Promise<ScenarioResult> {
  return apiReq<ScenarioResult>(`/api/scenarios/${sid}/result`);
}

export async function deleteScenario(sid: string): Promise<{ deleted: boolean }> {
  return apiReq<{ deleted: boolean }>(`/api/scenarios/${sid}`, { method: "DELETE" });
}

export async function sweepScenarios(
  base: ScenarioSpec,
  param: string,
  values: (number | string)[],
): Promise<CompareResult> {
  return apiReq<CompareResult>("/api/scenarios/sweep", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ base, param, values }),
  });
}

export async function compareScenarios(ids: string[]): Promise<CompareResult> {
  return apiReq<CompareResult>("/api/scenarios/compare", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ scenario_ids: ids }),
  });
}

export async function exportScenario(sid: string): Promise<{ filename: string; content: string }> {
  return apiReq<{ filename: string; content: string }>(`/api/scenarios/${sid}/export`);
}

export async function fetchRecording(meta: RecordingMeta): Promise<ReplayRecording> {
  return apiReq<ReplayRecording>(`/api/scenarios/replay/${meta.recording_id}`);
}
