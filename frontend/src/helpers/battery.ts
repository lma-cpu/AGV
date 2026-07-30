import type { AGV } from "../types";

export function batteryColor(level: number): string {
  if (level > 50) {
    return "#16a34a";
  }
  if (level >= 20) {
    return "#f59e0b";
  }
  return "#dc2626";
}

export function isChargingOrRouting(agv: AGV): boolean {
  return agv.charging_state === "charging" || agv.charging_state === "routing_to_station";
}
