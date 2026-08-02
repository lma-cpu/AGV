import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "../stores/useStore";

export interface PathComparison {
  path: string[];
  cost: number;
  nodes_expanded: number;
}

interface PathfindingResult {
  localStart: string;
  localEnd: string;
  setLocalStart: (n: string) => void;
  setLocalEnd: (n: string) => void;
  runSearch: (s?: string, g?: string, includeDijkstra?: boolean) => Promise<void>;
  path: string[];
  steps: { node: string; phase: string }[];
  nodesExpanded: number;
  timeMs: number;
  showProcess: boolean;
  setShowProcess: (v: boolean) => void;
  speed: number;
  setSpeed: (v: number) => void;
  dijkstra: boolean;
  setDijkstra: (v: boolean) => void;
  comparison: PathComparison | null;
  dijkstraPath: string[];
  visibleSteps: { node: string; phase: string }[];
  currentNode: { node: string; phase: string } | null;
}

export function usePathfinding(): PathfindingResult {
  const { startNode, endNode, setStartNode, setEndNode } = useStore();

  const [localStart, setLocalStart] = useState(startNode);
  const [localEnd, setLocalEnd] = useState(endNode);
  const [path, setPath] = useState<string[]>([]);
  const [steps, setSteps] = useState<{ node: string; phase: string }[]>([]);
  const [nodesExpanded, setNodesExpanded] = useState(0);
  const [timeMs, setTimeMs] = useState(0);
  const [showProcess, setShowProcess] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [dijkstra, setDijkstra] = useState(false);
  const [comparison, setComparison] = useState<PathComparison | null>(null);
  const [dijkstraPath, setDijkstraPath] = useState<string[]>([]);
  const [animatedStepIndex, setAnimatedStepIndex] = useState(-1);
  const animTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const runSearch = useCallback(
    async (s?: string, g?: string, includeDijkstra?: boolean) => {
      const start = s || localStart;
      const goal = g || localEnd;
      const withDijkstra = includeDijkstra ?? dijkstra;
      try {
        const resp = await fetch(`/api/path/astar?start=${start}&goal=${goal}`);
        const data = await resp.json();
        setPath(data.path || []);
        setSteps(data.steps || []);
        setNodesExpanded(data.nodes_expanded || 0);
        setTimeMs(data.planning_time_ms || 0);
        setStartNode(start);
        setEndNode(goal);

        if (withDijkstra) {
          const resp2 = await fetch(`/api/path/dijkstra?start=${start}&goal=${goal}`);
          const data2 = await resp2.json();
          setComparison({ path: data2.path || [], cost: data2.cost, nodes_expanded: data2.nodes_expanded });
          setDijkstraPath(data2.path || []);
        }
      } catch {
        console.error("Search failed");
      }
    },
    [dijkstra, localEnd, localStart, setEndNode, setStartNode]
  );

  // Auto-run A* on mount
  useEffect(() => {
    void runSearch();
  }, [runSearch]);

  // Step animation
  useEffect(() => {
    if (steps.length === 0) {
      setAnimatedStepIndex(-1);
      return;
    }
    if (!showProcess) {
      setAnimatedStepIndex(steps.length - 1);
      return;
    }
    setAnimatedStepIndex(-1);
    if (animTimerRef.current) clearInterval(animTimerRef.current);
    let idx = 0;
    animTimerRef.current = setInterval(() => {
      idx++;
      if (idx >= steps.length) {
        if (animTimerRef.current) clearInterval(animTimerRef.current);
        setAnimatedStepIndex(steps.length - 1);
      } else {
        setAnimatedStepIndex(idx);
      }
    }, 80 / speed);
    return () => {
      if (animTimerRef.current) clearInterval(animTimerRef.current);
    };
  }, [steps, showProcess, speed]);

  const visibleSteps = useMemo(() => {
    if (animatedStepIndex < 0) return [];
    return steps.slice(0, animatedStepIndex + 1);
  }, [steps, animatedStepIndex]);

  const currentNode = visibleSteps.length > 0 ? visibleSteps[visibleSteps.length - 1] : null;

  return {
    localStart,
    localEnd,
    setLocalStart,
    setLocalEnd,
    runSearch,
    path,
    steps,
    nodesExpanded,
    timeMs,
    showProcess,
    setShowProcess,
    speed,
    setSpeed,
    dijkstra,
    setDijkstra,
    comparison,
    dijkstraPath,
    visibleSteps,
    currentNode,
  };
}
