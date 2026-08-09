import { useMemo } from "react";
import { useStore } from "../stores/useStore";
import type { AGV } from "../types";

/** Shared motion tween so both the isometric hero and the 2D Yard map move AGVs identically. */
export const AGV_TWEEN = { duration: 0.25, ease: "easeInOut" } as const;

export interface AgvMotionState {
  agv: AGV;
  path: string[];
  currentNode: string;
  targetNode: string | null;
  /** 0..1 progress along the current edge (projection of live x,y onto it). */
  progress: number;
}

/**
 * Shared fleet movement state. Derives per-AGV { currentNode, targetNode, path,
 * progress } from the store (backend already emits path + path_index, and x,y
 * are the live simulated positions). Both map views consume this so icons and
 * routes stay in sync.
 */
export function useFleetState(): Map<string, AgvMotionState> {
  const fleet = useStore((s) => s.replayFleet ?? s.fleet);
  const nodes = useStore((s) => (s.replayGraph ?? s.graph).nodes);

  return useMemo(() => {
    const nm = new Map<string, { x: number; y: number }>();
    for (const n of nodes) nm.set(n.id, { x: n.x, y: n.y });

    const out = new Map<string, AgvMotionState>();
    for (const agv of fleet) {
      const path = agv.path ?? [];
      const last = Math.max(path.length - 1, 0);
      const idx = Math.min(last, Math.max(0, agv.path_index ?? 0));
      const currentNode = path[idx] ?? agv.current_node ?? "";
      const targetNode = path.length > idx + 1 ? path[idx + 1] : null;

      let progress = 0;
      const a = nm.get(currentNode);
      const b = targetNode ? nm.get(targetNode) : undefined;
      if (a && b) {
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const len = dx * dx + dy * dy;
        if (len > 0) {
          progress = Math.min(1, Math.max(0, ((agv.x - a.x) * dx + (agv.y - a.y) * dy) / len));
        }
      }

      out.set(agv.id, { agv, path, currentNode, targetNode, progress });
    }
    return out;
  }, [fleet, nodes]);
}
