import type { AGV } from "../types";

export function agvsOnly(fleet: AGV[]): AGV[] {
  return fleet.filter((a) => !a.is_crane);
}

export function cranesOnly(fleet: AGV[]): AGV[] {
  return fleet.filter((a) => a.is_crane);
}

export function activeCount(fleet: AGV[]): number {
  return fleet.filter((a) => a.status === "en_route").length;
}

export function fleetActive(fleet: AGV[]): boolean {
  return activeCount(fleet) > 0;
}
