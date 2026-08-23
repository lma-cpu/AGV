import { useStore } from "../stores/useStore";
import type { LogEvent, ViewType } from "../types";

/**
 * Where should clicking this event take the operator? AGV-scoped events go to
 * the Fleet page with the vehicle pre-selected; task lifecycle events go to
 * the dispatch board. Everything else has no meaningful destination.
 */
export function eventTargetView(ev: LogEvent): ViewType | null {
  if (ev.agv_id) return "fleet";
  if (/task/i.test(ev.type)) return "tasks";
  return null;
}

export function focusEventTarget(ev: LogEvent): boolean {
  const view = eventTargetView(ev);
  if (!view) return false;
  const s = useStore.getState();
  if (ev.agv_id) s.selectAgv(ev.agv_id);
  s.setView(view);
  return true;
}
