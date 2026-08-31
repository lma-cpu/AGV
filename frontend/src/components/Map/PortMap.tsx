import { useMemo, useState, useEffect, useRef, useCallback } from "react";
import { motion } from "framer-motion";
import { useStore } from "../../stores/useStore";
import { X, Search } from "lucide-react";
import PanZoomControls from "./PanZoomControls";
import { usePanZoom } from "../../hooks/usePanZoom";
import { useFleetState, AGV_TWEEN } from "../../hooks/useFleetState";
import { BLOCK_AREAS, nodeColor, agvColor, craneColor } from "../../helpers/yard";
import { apiReq } from "../../api/request";
import { GlowButton } from "../ui/ui";
const MAP_W = 1050;
const MAP_H = 560;
const WAYPOINT_LABEL_MIN_ZOOM = 1.5;

interface PathStep {
  node: string;
  phase: string;
  g_cost: number;
  f_cost: number;
}

interface PathSearchResult {
  path: string[];
  cost: number;
  nodes_expanded: number;
  planning_time_ms: number;
  steps: PathStep[];
}

/* Speed → color: periwinkle (slow) → violet → magenta (fast) */
function speedColor(s: number, max: number): string {
  const t = Math.min(1, Math.max(0, s / Math.max(max, 1)));
  const hue = 236 + t * 66;
  return `hsl(${hue.toFixed(0)}, var(--speed-sat, 72%), 62%)`;
}

export default function PortMap({ autoRun = true }: { autoRun?: boolean }) {
  const graph = useStore((s) => s.replayGraph ?? s.graph);
  const fleet = useStore((s) => s.replayFleet ?? s.fleet);
  const selectedAgvId = useStore((s) => s.selectedAgvId);
  const selectAgv = useStore((s) => s.selectAgv);
  const selectedCraneId = useStore((s) => s.selectedCraneId);
  const selectCrane = useStore((s) => s.selectCrane);
  const astroPopupOpen = useStore((s) => s.astroPopupOpen);
  const setAstroPopupOpen = useStore((s) => s.setAstroPopupOpen);
  const startNode = useStore((s) => s.startNode);
  const endNode = useStore((s) => s.endNode);
  const setStartNode = useStore((s) => s.setStartNode);
  const setEndNode = useStore((s) => s.setEndNode);

  const [animatedStepIndex, setAnimatedStepIndex] = useState(-1);
  const [localStart, setLocalStart] = useState(startNode);
  const [localEnd, setLocalEnd] = useState(endNode);
  const [localShowProcess, setLocalShowProcess] = useState(true);
  const [localSpeed, setLocalSpeed] = useState(1);
  const [localDijkstra, setLocalDijkstra] = useState(false);
  const [localPath, setLocalPath] = useState<string[]>([]);
  const [localSteps, setLocalSteps] = useState<{ node: string; phase: string }[]>([]);
  const [localCost, setLocalCost] = useState(0);
  const [localNodesExpanded, setLocalNodesExpanded] = useState(0);
  const [localTimeMs, setLocalTimeMs] = useState(0);
  const [localComparison, setLocalComparison] = useState<{ path: string[]; cost: number; nodes_expanded: number } | null>(null);
  const [localDijkPath, setLocalDijkPath] = useState<string[]>([]);
  const [localDijkTimeMs, setLocalDijkTimeMs] = useState(0);
  const [searchError, setSearchError] = useState("");
  const [hoverInfo, setHoverInfo] = useState<{ x: number; y: number; content: string } | null>(null);
  const pz = usePanZoom({ viewW: MAP_W, viewH: MAP_H });
  const fleetState = useFleetState();
  const animTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stepIdxRef = useRef(-1);

  // Instantaneous per-AGV speed (px/s) so trails can shift color by velocity.
  const lastPosRef = useRef<Map<string, { x: number; y: number; t: number }>>(new Map());
  const [speeds, setSpeeds] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    const now = performance.now();
    const next = new Map<string, number>();
    for (const { agv } of fleetState.values()) {
      const prev = lastPosRef.current.get(agv.id);
      if (prev) {
        const dt = Math.max((now - prev.t) / 1000, 0.02);
        next.set(agv.id, Math.hypot(agv.x - prev.x, agv.y - prev.y) / dt);
      } else {
        next.set(agv.id, 0);
      }
      lastPosRef.current.set(agv.id, { x: agv.x, y: agv.y, t: now });
    }
    setSpeeds(next);
  }, [fleetState]);
  const maxSpeed = useMemo(() => Math.max(...speeds.values(), 1), [speeds]);

  // START/GOAL markers always mirror the A* popup's dropdowns. (They used to
  // silently switch to the selected AGV's route endpoints, which read as a bug.)
  const markerStart = localStart;
  const markerEnd = localEnd;

  const nodeMap = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>();
    for (const n of graph.nodes) m.set(n.id, { x: n.x, y: n.y });
    return m;
  }, [graph]);

  const runSearch = useCallback(async (s?: string, g?: string, includeDijkstra?: boolean) => {
    const start = s || localStart;
    const goal = g || localEnd;
    const withDijkstra = includeDijkstra ?? localDijkstra;
    setSearchError("");
    try {
      const data = await apiReq<PathSearchResult>(`/api/path/astar?start=${start}&goal=${goal}`);
      setLocalPath(data.path || []);
      setLocalSteps(data.steps || []);
      setLocalCost(Number.isFinite(data.cost) ? data.cost : 0);
      setLocalNodesExpanded(data.nodes_expanded || 0);
      setLocalTimeMs(data.planning_time_ms || 0);
      setStartNode(start);
      setEndNode(goal);
      stepIdxRef.current = -1;
      setAnimatedStepIndex(-1);

      if (withDijkstra) {
        const data2 = await apiReq<PathSearchResult>(`/api/path/dijkstra?start=${start}&goal=${goal}`);
        setLocalComparison({ path: data2.path || [], cost: data2.cost, nodes_expanded: data2.nodes_expanded });
        setLocalDijkPath(data2.path || []);
        setLocalDijkTimeMs(data2.planning_time_ms || 0);
      }
    } catch (err) {
      // Surface the failure in the popup — silently keeping the previous
      // (now wrong) path/stats is worse than no answer.
      setSearchError(err instanceof Error ? err.message : "Search failed");
    }
  }, [localDijkstra, localEnd, localStart, setEndNode, setStartNode]);

  // One-shot boot auto-run. It intentionally runs only once (a ref latch), so a
  // down backend can't re-arm it into an A* request storm on every WS re-render
  // (which previously triggered via the changing `runSearch` identity).
  const bootRanRef = useRef(false);
  const bootStartNode = useStore((s) => s.startNode);
  const bootEndNode = useStore((s) => s.endNode);
  const bootNodes = useStore((s) => s.graph.nodes.length);
  useEffect(() => {
    if (!autoRun || bootRanRef.current) return;
    if (bootNodes === 0) return; // wait until the graph is loaded
    bootRanRef.current = true;
    void runSearch(bootStartNode, bootEndNode, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, bootNodes]);

  // Animation
  useEffect(() => {
    if (localSteps.length === 0) {
      setAnimatedStepIndex(-1);
      return;
    }
    if (!localShowProcess) {
      setAnimatedStepIndex(localSteps.length - 1);
      return;
    }
    if (animTimerRef.current) clearInterval(animTimerRef.current);
    animTimerRef.current = setInterval(() => {
      const next = stepIdxRef.current + 1;
      stepIdxRef.current = next;
      if (next >= localSteps.length) {
        if (animTimerRef.current) clearInterval(animTimerRef.current);
        setAnimatedStepIndex(localSteps.length - 1);
      } else {
        setAnimatedStepIndex(next);
      }
    }, 120 / localSpeed);
    return () => { if (animTimerRef.current) clearInterval(animTimerRef.current); };
  }, [localSteps, localShowProcess, localSpeed]);

  const visibleSteps = useMemo(() => {
    if (animatedStepIndex < 0) return [];
    return localSteps.slice(0, animatedStepIndex + 1);
  }, [localSteps, animatedStepIndex]);

  const currentNode = visibleSteps.length > 0 ? visibleSteps[visibleSteps.length - 1] : null;

  const searchComplete = localSteps.length > 0 && animatedStepIndex >= localSteps.length - 1;

  const traversableEdges = useMemo(() => {
    const s = new Set<string>();
    for (const e of graph.edges) {
      s.add(`${e.n1}>${e.n2}`);
      if (!e.directed) s.add(`${e.n2}>${e.n1}`);
    }
    return s;
  }, [graph.edges]);

  const exploredEdges = useMemo(() => {
    const seen = new Map<string, { x1: number; y1: number; x2: number; y2: number }>();
    for (let i = 1; i < visibleSteps.length; i++) {
      const a = visibleSteps[i - 1].node;
      const b = visibleSteps[i].node;
      if (!traversableEdges.has(`${a}>${b}`)) continue;
      const pa = nodeMap.get(a);
      const pb = nodeMap.get(b);
      if (!pa || !pb) continue;
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      if (!seen.has(key)) seen.set(key, { x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y });
    }
    return [...seen.entries()].map(([key, pts]) => ({ key, ...pts }));
  }, [visibleSteps, traversableEdges, nodeMap]);

  const pathDraw = useMemo(() => {
    if (localPath.length < 2) return null;
    const pts = localPath
      .map((id) => nodeMap.get(id))
      .filter((p): p is { x: number; y: number } => !!p);
    if (pts.length !== localPath.length) return null;
    let d = `M ${pts[0].x} ${pts[0].y}`;
    let len = 0;
    for (let i = 1; i < pts.length; i++) {
      d += ` L ${pts[i].x} ${pts[i].y}`;
      len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
    }
    return { d, len };
  }, [localPath, nodeMap]);
  const pathsIdentical = useMemo(
    () =>
      localPath.length > 1 &&
      localDijkPath.length > 1 &&
      localPath.join("→") === localDijkPath.join("→"),
    [localPath, localDijkPath]
  );

  const onSvgPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    pz.onPointerMove(e);
    const r = pz.svgRef.current?.getBoundingClientRect();
    if (r && hoverInfo) setHoverInfo((prev) => (prev ? { ...prev, x: e.clientX - r.left, y: e.clientY - r.top - 8 } : null));
  };

  const nodeOptions = useMemo(
    () => graph.nodes.map((n) => n.id),
    [graph]
  );

  // Station names come from the graph — the legend used to hardcode
  // "Charge-1 / Charge-2 / Charge-3" while a 4th station exists.
  const chargingNodes = useMemo(
    () => graph.nodes.filter((n) => n.type === "charging").map((n) => n.id),
    [graph]
  );

  return (
    <div className="relative w-full h-full bg-[var(--map-bg)] overflow-hidden">
      {/* A* toggle button */}
      <button
        onClick={(e) => { e.stopPropagation(); setAstroPopupOpen(!astroPopupOpen); }}
        className={`absolute top-3 left-3 z-30 flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-mono shadow-sm transition-all ${
          astroPopupOpen
            ? "bg-navy text-white"
            : "bg-white/90 backdrop-blur border border-line text-ink-soft hover:text-ink hover:border-[var(--color-accent)] dark:bg-slate-100/90"
        }`}
      >
        <Search className="w-3.5 h-3.5" />
        {astroPopupOpen ? "Close A*" : "A* Pathfinding"}
      </button>

      {/* Zoom controls */}
      <PanZoomControls zoom={pz.zoom} onZoomIn={pz.zoomIn} onZoomOut={pz.zoomOut} onFit={pz.fit} />

      <svg
        ref={pz.svgRef}
        viewBox={`0 0 ${MAP_W} ${MAP_H}`}
        className="w-full h-full touch-none select-none cursor-grab active:cursor-grabbing"
        preserveAspectRatio="xMidYMid meet"
        onPointerDown={pz.onPointerDown}
        onPointerMove={onSvgPointerMove}
        onPointerUp={pz.onPointerUp}
        onPointerCancel={pz.onPointerCancel}
        onPointerLeave={pz.onPointerLeave}
      >
        <g transform={pz.transform}>
        {/* Area labels */}
        <text x={530} y={14} textAnchor="middle" fontSize="8" fill="var(--map-area-label)" fontFamily="var(--font-mono)" fontWeight="600">QUAY</text>
        <text x={12} y={110} textAnchor="start" fontSize="8" fill="var(--map-area-label)" fontFamily="var(--font-mono)" fontWeight="600">YARD</text>

        {/* Block backgrounds */}
        {BLOCK_AREAS.map((b) => (
          <g key={b.label}>
            <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="6" fill="var(--map-block)" stroke="var(--map-block-stroke)" strokeWidth="1" />
            <text x={b.x + b.w / 2} y={b.y + b.h / 2} textAnchor="middle" dominantBaseline="middle" fontSize="10" fill="var(--map-block-label)" fontFamily="var(--font-mono)" fontWeight="600">
              {b.label}
            </text>
          </g>
        ))}

        {/* Facility labels */}
        <rect x={785} y={505} width={190} height={30} rx="4" fill="var(--map-charge-fill)" stroke="var(--map-charge-stroke)" strokeWidth="1" />
        <text x={880} y={522} textAnchor="middle" fontSize="8" fill="var(--map-charge-text)" fontFamily="var(--font-mono)" fontWeight="600">CHARGING STATION</text>
        <text x={880} y={532} textAnchor="middle" fontSize="6" fill="var(--map-charge-sub)" fontFamily="var(--font-mono)">
          {chargingNodes.length > 0 ? chargingNodes.join(" / ") : "—"}
        </text>
        <rect x={15} y={505} width={70} height={30} rx="4" fill="var(--map-gate-fill)" stroke="var(--map-gate-stroke)" strokeWidth="1" />
        <text x={50} y={518} textAnchor="middle" fontSize="8" fill="var(--map-gate-text)" fontFamily="var(--font-mono)" fontWeight="600">GATE</text>
        <text x={50} y={528} textAnchor="middle" fontSize="6" fill="var(--map-gate-sub)" fontFamily="var(--font-mono)">Exit / Entry</text>
        <rect x={410} y={505} width={60} height={30} rx="4" fill="var(--map-yard-fill)" stroke="var(--map-yard-stroke)" strokeWidth="1" />
        <text x={440} y={518} textAnchor="middle" fontSize="8" fill="var(--map-yard-text)" fontFamily="var(--font-mono)" fontWeight="600">YARD</text>
        <text x={440} y={528} textAnchor="middle" fontSize="6" fill="var(--map-yard-sub)" fontFamily="var(--font-mono)">Container Yard</text>

        {/* Edges */}
        {graph.edges.map((e) => {
          const n1 = nodeMap.get(e.n1), n2 = nodeMap.get(e.n2);
          if (!n1 || !n2) return null;
          const dx = n2.x - n1.x, dy = n2.y - n1.y;
          const len = Math.hypot(dx, dy) || 1;
          const ux = dx / len, uy = dy / len;
          const px = -uy, py = ux;
          const mx = n1.x + dx / 2, my = n1.y + dy / 2;
          return (
            <g key={`${e.n1}-${e.n2}`}>
              <line x1={n1.x} y1={n1.y} x2={n2.x} y2={n2.y}
                stroke="var(--map-road)"
                strokeWidth={1}
              />
              {e.directed && (
                <polygon
                  points={`${(mx + ux * 5).toFixed(1)},${(my + uy * 5).toFixed(1)} ${(mx - ux * 4 + px * 3.5).toFixed(1)},${(my - uy * 4 + py * 3.5).toFixed(1)} ${(mx - ux * 4 - px * 3.5).toFixed(1)},${(my - uy * 4 - py * 3.5).toFixed(1)}`}
                  fill="var(--map-road)"
                  opacity={0.9}
                />
              )}
            </g>
          );
        })}

        {/* Dijkstra comparison path (hidden when identical to A* to avoid overlap).
            Search visualizations coexist with AGV selection instead of being erased by it. */}
        {localDijkstra && !pathsIdentical && localDijkPath.length > 1 && localDijkPath.map((nodeId, i) => {
          if (i === 0) return null;
          const prev = nodeMap.get(localDijkPath[i - 1]), curr = nodeMap.get(nodeId);
          if (!prev || !curr) return null;
          return (
            <line key={`dijk-${i}`} x1={prev.x} y1={prev.y} x2={curr.x} y2={curr.y}
              stroke="var(--map-segment)" strokeWidth={2} strokeDasharray="6 3" strokeLinecap="round" opacity={0.7} />
          );
        })}

        {/* Selected AGV full route — clear solid orange line, only this one is shown */}
        {selectedAgvId && (() => {
          const sel = fleet.find((a) => a.id === selectedAgvId);
          if (!sel || sel.path.length < 2) return null;
          const pts = sel.path
            .map((id) => nodeMap.get(id))
            .filter((p): p is { x: number; y: number } => !!p);
          if (pts.length !== sel.path.length) return null;
          let d = `M ${pts[0].x} ${pts[0].y}`;
          for (let i = 1; i < pts.length; i++) d += ` L ${pts[i].x} ${pts[i].y}`;
          return (
            <path
              d={d}
              fill="none"
              stroke="var(--color-accent)"
              strokeWidth={4}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={1}
            />
          );
        })()}

        {/* All AGV routes (only when no AGV is selected) */}
        {!selectedAgvId && fleet.filter(a => a.path?.length > 1 && a.status === "en_route").map((agv) => (
          agv.path.map((nodeId, i) => {
            if (i === 0) return null;
            const prev = nodeMap.get(agv.path[i - 1]), curr = nodeMap.get(nodeId);
            if (!prev || !curr) return null;
            return (
              <line key={`agv-route-${agv.id}-${i}`} x1={prev.x} y1={prev.y} x2={curr.x} y2={curr.y}
                stroke="var(--map-route)"
                strokeWidth={0.8}
                strokeDasharray="3 3" strokeLinecap="round" opacity={0.3} />
            );
          })
        ))}

        {/* A* search visualization — explored edges light up as the search advances */}
        {localShowProcess && exploredEdges.map((e) => (
          <line key={`explored-${e.key}`} x1={e.x1} y1={e.y1} x2={e.x2} y2={e.y2}
            stroke="var(--map-explored)" strokeWidth={2} strokeLinecap="round"
            className="map-explored-edge"
            opacity={searchComplete ? 0.3 : 0.85} />
        ))}

        {localShowProcess && currentNode && (() => {
          const pos = nodeMap.get(currentNode.node);
          if (!pos) return null;
          return (
            <circle cx={pos.x} cy={pos.y} r={7} fill="var(--map-path-final)" opacity={0.8}>
              <animate attributeName="r" values="5;9;5" dur="0.5s" repeatCount="indefinite" />
            </circle>
          );
        })()}

        {/* A* final path — draws in after the explored-edge animation completes */}
        {searchComplete && pathDraw && (
          <motion.path
            d={pathDraw.d}
            fill="none"
            stroke="var(--map-path-final)"
            strokeWidth={3}
            strokeLinecap="round"
            strokeDasharray={pathDraw.len}
            initial={{ strokeDashoffset: pathDraw.len }}
            animate={{ strokeDashoffset: 0 }}
            transition={{ duration: localShowProcess ? Math.max(0.2, 500 / localSpeed / 1000) : 0, ease: "easeOut" }}
          />
        )}

        {/* Nodes */}
        {graph.nodes.map((n) => {
          const isWaypoint = n.type === "waypoint";
          const showLabel = !isWaypoint && n.type !== "charging" && n.type !== "gate" && n.type !== "yard";
          const showWaypointLabel = isWaypoint && pz.zoom >= WAYPOINT_LABEL_MIN_ZOOM;
          return (
            <g key={n.id}>
              <circle cx={n.x} cy={n.y}
                r={n.type === "crane" ? 6 : isWaypoint ? 4 : 5}
                fill={nodeColor(n.type)} stroke="var(--map-node-stroke)" strokeWidth={1.5}
                data-no-pan="true"
                onMouseEnter={(e) => { const r = pz.svgRef.current?.getBoundingClientRect(); if (r) setHoverInfo({ x: e.clientX - r.left, y: e.clientY - r.top, content: `${n.id} (${n.type})` }); }}
                onMouseLeave={() => setHoverInfo(null)}
              />
              {(showLabel || showWaypointLabel) && (
                <text x={n.x} y={n.y - 10} textAnchor="middle" fontSize="8" fill="var(--map-node-label)" fontFamily="var(--font-mono)" fontWeight="500"
                  opacity={isWaypoint ? 0.5 : 1}>
                  {n.id}
                </text>
              )}
              {markerStart === n.id && (
                <g className="pointer-events-none" data-no-pan="true">
                  <circle cx={n.x} cy={n.y} r={9} fill="none" stroke="var(--map-reach)" strokeWidth={3} />
                  <circle cx={n.x} cy={n.y} r={2.5} fill="var(--map-reach)" />
                </g>
              )}
              {markerEnd === n.id && markerEnd !== markerStart && (
                <g className="pointer-events-none" data-no-pan="true">
                  <circle cx={n.x} cy={n.y} r={9} fill="none" stroke="var(--map-unreach)" strokeWidth={3} />
                  <circle cx={n.x} cy={n.y} r={2.5} fill="var(--map-unreach)" />
                </g>
              )}
            </g>
          );
        })}

        {/* AGVs */}
        {[...fleetState.values()].map(({ agv, currentNode }) => {
          const speed = speeds.get(agv.id) ?? 0;
          const trailFrom = nodeMap.get(currentNode);
          const showTrail = speed > 6 && trailFrom;
          return (
          <motion.g
            key={agv.id}
            initial={false}
            animate={{ x: agv.x, y: agv.y }}
            transition={AGV_TWEEN}
            className="cursor-pointer"
            data-no-pan="true"
            onClick={(e) => { e.stopPropagation(); (agv.is_crane ? selectCrane : selectAgv)(agv.id); }}
            onMouseEnter={(e) => { const r = pz.svgRef.current?.getBoundingClientRect(); if (r) setHoverInfo({ x: e.clientX - r.left, y: e.clientY - r.top, content: `${agv.id} | ${agv.status} | ${agv.battery}%` }); }}
            onMouseLeave={() => setHoverInfo(null)}
          >
            {showTrail && (
              <>
                <line x1={trailFrom.x - agv.x} y1={trailFrom.y - agv.y} x2={0} y2={0}
                  stroke={speedColor(speed, maxSpeed)} strokeWidth={5} strokeLinecap="round" opacity={0.16} />
                <line x1={trailFrom.x - agv.x} y1={trailFrom.y - agv.y} x2={0} y2={0}
                  stroke={speedColor(speed, maxSpeed)} strokeWidth={2} strokeLinecap="round" opacity={0.9} />
              </>
            )}
            <rect x={agv.is_crane ? -10 : -8} y={agv.is_crane ? -7 : -6} width={agv.is_crane ? 20 : 16} height={agv.is_crane ? 14 : 12} rx={agv.is_crane ? 4 : 3}
              fill={agv.is_crane ? craneColor() : agvColor(agv.status)}
              stroke={(agv.is_crane ? selectedCraneId : selectedAgvId) === agv.id ? "var(--color-accent)" : "none"}
              strokeWidth={(agv.is_crane ? selectedCraneId : selectedAgvId) === agv.id ? 2 : 0}
            />
            {agv.is_crane && (
              <rect x={-4} y={-12} width={8} height={5} rx={1.5} fill="var(--crane)" />
            )}
            <text x={0} y={1} textAnchor="middle" dominantBaseline="middle" fontSize={agv.is_crane ? 6 : 7} fill="var(--color-ink)" fontFamily="var(--font-mono)" fontWeight="600">
              {agv.id.replace("AGV-", "")}
            </text>
          </motion.g>
          );
        })}

      </g>
      </svg>

      {/* Tooltip */}
      {hoverInfo && (
        <div className="absolute pointer-events-none z-30 bg-neutral-900 text-white text-[10px] font-mono px-2 py-1 rounded shadow-md whitespace-nowrap"
          style={{ left: hoverInfo.x + 10, top: hoverInfo.y - 10 }}>
          {hoverInfo.content}
        </div>
      )}

      {/* Legend */}
      <div className="absolute bottom-4 left-4 flex flex-wrap gap-3 text-[10px] font-mono text-ink-soft bg-white/90 backdrop-blur px-3 py-1.5 rounded-xl border border-line shadow-sm dark:bg-slate-100/90">
        <span><span className="inline-block w-2 h-2 rounded-full bg-[var(--map-node-crane)] mr-1 align-middle" />Quay Crane</span>
        <span><span className="inline-block w-2 h-2 rounded-full bg-[var(--crane)] mr-1 align-middle" />Crane Car</span>
        <span><span className="inline-block w-2 h-2 rounded-full bg-[var(--agv-charging)] mr-1 align-middle" />Charge</span>
        <span><span className="inline-block w-2 h-2 rounded-full bg-[var(--map-waypoint)] mr-1 align-middle" />Waypoint</span>
        <span><span className="inline-block w-2 h-2 rounded-full bg-[var(--agv-disabled)] mr-1 align-middle" />Disabled</span>
        <span><span className="inline-block w-2 h-2 rounded-full bg-[var(--map-reach)] mr-1 align-middle" />Start</span>
        <span><span className="inline-block w-2 h-2 rounded-full bg-[var(--map-unreach)] mr-1 align-middle" />Goal</span>
        <span><span className="inline-block w-3 h-0.5 bg-accent mr-1 align-middle" />A* Path</span>
        {localDijkstra && !pathsIdentical && localDijkPath.length > 1 && (
          <span><span className="inline-block w-3 mr-1 align-middle" style={{ borderTop: "2px dashed var(--map-segment)", height: 0 }} />Dijkstra Path</span>
        )}
        <span><span className="inline-block w-3 mr-1 align-middle" style={{ borderTop: "1.5px dashed var(--map-route)", height: 0 }} />AGV Route</span>
        <span><span className="inline-block w-4 h-1 rounded-full mr-1 align-middle" style={{ background: "var(--map-speed-gradient, linear-gradient(90deg, hsl(236 72% 62%), hsl(302 72% 62%)))" }} />Speed</span>
      </div>

      {/* A* Popup — always rendered, folds open/closed */}
      <div className={`absolute top-12 left-3 z-40 w-[280px] glass-panel bg-white border border-line rounded-2xl shadow-xl transition-all duration-200 overflow-hidden dark:bg-slate-100 ${astroPopupOpen ? "opacity-100" : "opacity-0 pointer-events-none max-h-0 border-transparent"}`}
        onClick={(e) => e.stopPropagation()}>
        <div className="p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-mono text-ink-faint">A* PATHFINDING</span>
            <button onClick={(e) => { e.stopPropagation(); setAstroPopupOpen(false); }} className="text-ink-faint hover:text-ink">
              <X className="w-3 h-3" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 mb-3">
            <div>
              <label className="text-[9px] font-mono text-ink-faint block mb-0.5">START</label>
              <select value={localStart} onChange={(e) => { e.stopPropagation(); setLocalStart(e.target.value); }}
                className="w-full text-[11px] font-mono bg-slate-50 border border-line rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-accent/30">
                {nodeOptions.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[9px] font-mono text-ink-faint block mb-0.5">GOAL</label>
              <select value={localEnd} onChange={(e) => { e.stopPropagation(); setLocalEnd(e.target.value); }}
                className="w-full text-[11px] font-mono bg-slate-50 border border-line rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-accent/30">
                {nodeOptions.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
          </div>

          <GlowButton onClick={(e) => { e.stopPropagation(); runSearch(); }} className="w-full py-1.5 rounded-xl text-xs font-mono mb-3">
            Run A*
          </GlowButton>

          {searchError && (
            <div className="mb-3 rounded-xl border border-rose-300 bg-rose-50 px-2 py-1.5 text-[10px] font-mono text-rose-600">
              {searchError}
            </div>
          )}

          {localPath.length > 1 && (
            <div className="grid grid-cols-3 gap-1 mb-3">
              <div className="bg-slate-50 rounded-lg px-2 py-1 text-center">
                <div className="text-[9px] font-mono text-ink-faint">COST</div>
                <div className="text-xs font-mono font-semibold text-ink">{localCost.toFixed(1)}</div>
              </div>
              <div className="bg-slate-50 rounded-lg px-2 py-1 text-center">
                <div className="text-[9px] font-mono text-ink-faint">NODES</div>
                <div className="text-xs font-mono font-semibold text-ink">{localNodesExpanded}</div>
              </div>
              <div className="bg-slate-50 rounded-lg px-2 py-1 text-center">
                <div className="text-[9px] font-mono text-ink-faint">TIME</div>
                <div className="text-xs font-mono font-semibold text-ink">{localTimeMs.toFixed(1)}ms</div>
              </div>
            </div>
          )}

          {localDijkstra && localComparison && (
            <div className="mb-3 p-2 bg-slate-50 rounded-xl border border-line">
              <div className="text-[9px] font-mono text-ink-faint mb-1.5">DIJKSTRA COMPARISON</div>
              <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono">
                <div className="bg-white rounded-lg px-2 py-1.5 dark:bg-slate-200">
                  <div className="text-[9px] font-mono text-accent-strong mb-0.5">A*</div>
                  <div>Cost <span className="font-semibold text-ink">{localCost.toFixed(1)}</span></div>
                  <div>Nodes <span className="font-semibold text-ink">{localNodesExpanded}</span></div>
                  <div>Time <span className="font-semibold text-ink">{localTimeMs.toFixed(1)}ms</span></div>
                </div>
                <div className="bg-white rounded-lg px-2 py-1.5 dark:bg-slate-200">
                  <div className="text-[9px] font-mono text-ink-soft mb-0.5">Dijkstra</div>
                  <div>Cost <span className="font-semibold text-ink">{Number.isFinite(localComparison.cost) ? localComparison.cost.toFixed(1) : "∞"}</span></div>
                  <div>Nodes <span className="font-semibold text-ink">{localComparison.nodes_expanded}</span></div>
                  <div>Time <span className="font-semibold text-ink">{localDijkTimeMs.toFixed(1)}ms</span></div>
                </div>
              </div>
              {localNodesExpanded > 0 && localComparison.nodes_expanded > 0 && (
                <div className="text-[9px] font-mono text-amber-600 mt-1.5">
                  Dijkstra explored {((localComparison.nodes_expanded - localNodesExpanded) / localNodesExpanded * 100).toFixed(0)}% more nodes
                </div>
              )}
              {pathsIdentical && (
                <div className="text-[9px] font-mono text-emerald-600 mt-1">
                  Both algorithms found the identical optimal path
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-[11px] text-ink-soft cursor-pointer" onClick={(e) => e.stopPropagation()}>
              <input type="checkbox" checked={localShowProcess}
                onChange={(e) => setLocalShowProcess(e.target.checked)}
                className="w-3 h-3 rounded border-line" />
              Show search process
            </label>
            {localShowProcess && (
              <div>
                <label className="text-[9px] font-mono text-ink-faint block mb-0.5">ANIMATION SPEED: {localSpeed.toFixed(1)}x</label>
                <input type="range" min={0.25} max={5} step={0.25} value={localSpeed}
                  onChange={(e) => setLocalSpeed(parseFloat(e.target.value))}
                  className="w-full h-1 accent-[var(--color-accent)]" />
              </div>
            )}
            <label className="flex items-center gap-2 text-[11px] text-ink-soft cursor-pointer" onClick={(e) => e.stopPropagation()}>
              <input type="checkbox" checked={localDijkstra}
                onChange={(e) => { setLocalDijkstra(e.target.checked); if (e.target.checked) runSearch(undefined, undefined, true); }}
                className="w-3 h-3 rounded border-line" />
              Compare with Dijkstra
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
