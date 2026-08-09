/* Shared geometry + palette for the yard visualization (2D map / 3D scene) */

export const BLOCK_AREAS = [
  { x: 85, y: 165, w: 110, h: 110, label: "Block A" },
  { x: 335, y: 165, w: 110, h: 110, label: "Block B" },
  { x: 585, y: 165, w: 110, h: 110, label: "Block C" },
  { x: 85, y: 305, w: 110, h: 110, label: "Block D" },
  { x: 335, y: 305, w: 110, h: 110, label: "Block E" },
  { x: 585, y: 305, w: 110, h: 110, label: "Block F" },
];

export function nodeColor(type: string): string {
  switch (type) {
    case "crane": return "var(--map-node-crane)";
    case "charging": return "var(--map-charge-text)";
    case "gate": return "var(--map-gate-text)";
    case "yard": return "var(--map-yard-text)";
    case "block": return "var(--map-node-block)";
    default: return "var(--map-waypoint)";
  }
}

export function agvColor(status: string): string {
  switch (status) {
    case "en_route": return "var(--color-accent)";
    case "charging": return "#34d399";
    case "maintenance": return "#f43f5e";
    case "disabled": return "#334155";
    default: return "#64748b";
  }
}

export function craneColor(): string {
  return "#a78bfa";
}

export function congestionColor(c: number): string {
  if (c === 0) return "var(--map-congestion-0)";
  if (c === 1) return "#f59e0b";
  if (c === 2) return "#ea580c";
  return "#dc2626";
}

/* Map graph coords (x → X, y → Z) so the scene matches the 2D layout */
export function toWorld(x: number, y: number, height = 0): { x: number; y: number; z: number } {
  return { x, y: height, z: y };
}
