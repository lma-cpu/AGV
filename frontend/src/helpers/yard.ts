/* Shared geometry + palette for the yard visualization (2D map / 3D scene) */

export const BLOCK_AREAS = [
  { x: 85, y: 165, w: 110, h: 110, label: "Block A" },
  { x: 335, y: 165, w: 110, h: 110, label: "Block B" },
  { x: 585, y: 165, w: 110, h: 110, label: "Block C" },
  { x: 85, y: 305, w: 110, h: 110, label: "Block D" },
  { x: 335, y: 305, w: 110, h: 110, label: "Block E" },
  { x: 585, y: 305, w: 110, h: 110, label: "Block F" },
];

export const NODE_IDS = [
  "QC-1", "QC-2", "QC-3",
  "M-0", "M-1", "M-2", "M-3", "M-4", "M-5", "M-6", "M-7", "M-8", "M-9",
  "a-entry", "b-entry", "c-entry", "d-entry", "e-entry", "f-entry",
  "S-0", "S-1", "S-2", "S-3", "S-4", "S-5", "S-6", "S-7", "S-8", "S-9",
  "Gate", "Yard", "Charge-1", "Charge-2", "Charge-3",
];

export function nodeColor(type: string): string {
  switch (type) {
    case "crane": return "#475569";
    case "charging": return "#10b981";
    case "gate": return "#f59e0b";
    case "yard": return "#6366f1";
    case "block": return "#94a3b8";
    default: return "#b8c8dd";
  }
}

export function agvColor(status: string): string {
  switch (status) {
    case "en_route": return "var(--color-accent)";
    case "charging": return "#34d399";
    case "maintenance": return "#f43f5e";
    default: return "#64748b";
  }
}

export function congestionColor(c: number): string {
  if (c === 0) return "#d4e0f0";
  if (c === 1) return "#f59e0b";
  if (c === 2) return "#ea580c";
  return "#dc2626";
}

/* Map graph coords (x → X, y → Z) so the scene matches the 2D layout */
export function toWorld(x: number, y: number, height = 0): { x: number; y: number; z: number } {
  return { x, y: height, z: y };
}
