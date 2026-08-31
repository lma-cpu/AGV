import type { AGV } from "../types";

/**
 * Default charge/dispatch threshold, matching the backend's default
 * charge_return_threshold (scenarios.py battery_threshold default 35.0).
 * Used only as a fallback before the live value arrives over the websocket —
 * the live batteryThreshold from the store is the source of truth.
 */
export const DEFAULT_LOW_BATTERY_THRESHOLD = 35;

export function batteryColor(level: number): string {
  if (level > 50) {
    return "var(--battery-ok)";
  }
  if (level >= 20) {
    return "var(--battery-low)";
  }
  return "var(--battery-crit)";
}

export function isChargingOrRouting(agv: AGV): boolean {
  return agv.charging_state === "charging" || agv.charging_state === "routing_to_station";
}
