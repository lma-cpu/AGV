import { useMemo, useState, useEffect, useRef, useCallback } from "react";
import { useStore } from "../../stores/useStore";
import { X, HelpCircle, Search } from "lucide-react";
const MAP_W = 1050;
const MAP_H = 560;
const WAYPOINT_LABEL_MIN_ZOOM = 1.5;
const BLOCK_AREAS = [
  { x: 85, y: 165, w: 110, h: 110, label: "Block A" },
  { x: 335, y: 165, w: 110, h: 110, label: "Block B" },
  { x: 585, y: 165, w: 110, h: 110, label: "Block C" },
  { x: 85, y: 305, w: 110, h: 110, label: "Block D" },
  { x: 335, y: 305, w: 110, h: 110, label: "Block E" },
  { x: 585, y: 305, w: 110, h: 110, label: "Block F" },
];
const nodes = [
  "QC-1", "QC-2", "QC-3",
  "M-0", "M-1", "M-2", "M-3", "M-4", "M-5", "M-6", "M-7", "M-8", "M-9",
  "a-entry", "b-entry", "c-entry", "d-entry", "e-entry", "f-entry",
  "S-0", "S-1", "S-2", "S-3", "S-4", "S-5", "S-6", "S-7", "S-8", "S-9",
  "Gate", "Yard", "Charge-1", "Charge-2", "Charge-3",
];

function nodeColor(type: string): string {
  switch (type) {
    case "crane": return "#475569";
    case "charging": return "#10b981";
    case "gate": return "#f59e0b";
    case "yard": return "#6366f1";
    case "block": return "#94a3b8";
    default: return "#b8c8dd";
  }
}

function agvColor(status: string): string {
  switch (status) {
    case "en_route": return "var(--color-accent)";
    case "charging": return "#34d399";
    case "maintenance": return "#f43f5e";
    default: return "#64748b";
  }
}

function congestionColor(c: number): string {
  if (c === 0) return "#d4e0f0";
  if (c === 1) return "#f59e0b";
  if (c === 2) return "#ea580c";
  return "#dc2626";
}

export default function PortMap() {
  const {
    graph, fleet, selectedAgvId, selectAgv,
    astroPopupOpen, setAstroPopupOpen,
    setGraph, setFleet, setEvents, setTasks,
    setPrologExplanation,
    startNode, endNode, setStartNode, setEndNode,
  } = useStore();

  const [animatedStepIndex, setAnimatedStepIndex] = useState(-1);
  const [showWhy, setShowWhy] = useState(false);
  const [loadingWhy, setLoadingWhy] = useState(false);
  const [localStart, setLocalStart] = useState(startNode);
  const [localEnd, setLocalEnd] = useState(endNode);
  const [localShowProcess, setLocalShowProcess] = useState(true);
  const [localSpeed, setLocalSpeed] = useState(1);
  const [localDijkstra, setLocalDijkstra] = useState(false);
  const [localPath, setLocalPath] = useState<string[]>([]);
  const [localSteps, setLocalSteps] = useState<{ node: string; phase: string }[]>([]);
  const [localNodesExpanded, setLocalNodesExpanded] = useState(0);
  const [localTimeMs, setLocalTimeMs] = useState(0);
  const [localComparison, setLocalComparison] = useState<{ path: string[]; cost: number; nodes_expanded: number } | null>(null);
  const [localDijkPath, setLocalDijkPath] = useState<string[]>([]);
  const [hoverInfo, setHoverInfo] = useState<{ x: number; y: number; content: string } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [dragging, setDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [dragPan, setDragPan] = useState({ x: 0, y: 0 });
  const svgRef = useRef<SVGSVGElement>(null);
  const animTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const pointerIdRef = useRef<number | null>(null);

  const nodeMap = useMemo(() => {
    const m = new Map<string, { x: number; y: number }>();
    for (const n of graph.nodes) m.set(n.id, { x: n.x, y: n.y });
    return m;
  }, [graph]);

  const agvMap = useMemo(() => {
    const m = new Map<string, typeof fleet[0]>();
    for (const a of fleet) m.set(a.id, a);
    return m;
  }, [fleet]);

  const runSearch = useCallback(async (s?: string, g?: string, includeDijkstra?: boolean) => {
    const start = s || localStart;
    const goal = g || localEnd;
    const withDijkstra = includeDijkstra ?? localDijkstra;
    try {
      const resp = await fetch(`/api/path/astar?start=${start}&goal=${goal}`);
      const data = await resp.json();
      setLocalPath(data.path || []);
      setLocalSteps(data.steps || []);
      setLocalNodesExpanded(data.nodes_expanded || 0);
      setLocalTimeMs(data.planning_time_ms || 0);
      setStartNode(start);
      setEndNode(goal);

      if (withDijkstra) {
        const resp2 = await fetch(`/api/path/dijkstra?start=${start}&goal=${goal}`);
        const data2 = await resp2.json();
        setLocalComparison({ path: data2.path || [], cost: data2.cost, nodes_expanded: data2.nodes_expanded });
        setLocalDijkPath(data2.path || []);
      }
    } catch {
      console.error("Search failed");
    }
  }, [localDijkstra, localEnd, localStart, setEndNode, setStartNode]);

  useEffect(() => {
    const apiBase = typeof window !== "undefined" && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
      ? "http://127.0.0.1:8000"
      : "";

    const loadInitialState = async () => {
      try {
        const [graphRes, fleetRes, eventsRes, tasksRes] = await Promise.all([
          fetch(`${apiBase}/api/graph`),
          fetch(`${apiBase}/api/fleet`),
          fetch(`${apiBase}/api/events?limit=50`),
          fetch(`${apiBase}/api/tasks`),
        ]);

        if (graphRes.ok) {
          const graphData = await graphRes.json();
          setGraph(graphData);
        }

        if (fleetRes.ok) {
          const fleetData = await fleetRes.json();
          setFleet(fleetData.agvs || []);
        }

        if (eventsRes.ok) {
          const eventsData = await eventsRes.json();
          setEvents(eventsData.events || []);
        }

        if (tasksRes.ok) {
          const tasksData = await tasksRes.json();
          setTasks(tasksData);
        }
      } catch {
        console.error("Failed to load initial AGV map state");
      }
    };

    void loadInitialState();
  }, [setEvents, setFleet, setGraph, setTasks]);

  // Auto-run A* on mount
  useEffect(() => {
    runSearch();
  }, [runSearch]);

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
    setAnimatedStepIndex(-1);
    if (animTimerRef.current) clearInterval(animTimerRef.current);
    let idx = 0;
    animTimerRef.current = setInterval(() => {
      idx++;
      if (idx >= localSteps.length) {
        if (animTimerRef.current) clearInterval(animTimerRef.current);
        setAnimatedStepIndex(localSteps.length - 1);
      } else {
        setAnimatedStepIndex(idx);
      }
    }, 80 / localSpeed);
    return () => { if (animTimerRef.current) clearInterval(animTimerRef.current); };
  }, [localSteps, localShowProcess, localSpeed]);

  const visibleSteps = useMemo(() => {
    if (animatedStepIndex < 0) return [];
    return localSteps.slice(0, animatedStepIndex + 1);
  }, [localSteps, animatedStepIndex]);

  const currentNode = visibleSteps.length > 0 ? visibleSteps[visibleSteps.length - 1] : null;
  const selectedAgv = selectedAgvId ? agvMap.get(selectedAgvId) : null;

  const fetchWhy = async (agvId: string) => {
    setLoadingWhy(true);
    try {
      const resp = await fetch(`/api/prolog/explain/${agvId}`);
      const data = await resp.json();
      setPrologExplanation(data.explanation);
      setShowWhy(true);
    } catch {
      setPrologExplanation("Could not fetch explanation.");
      setShowWhy(true);
    }
    setLoadingWhy(false);
  };

  return (
    <div className="relative w-full h-full bg-[#f4f8fd] overflow-hidden">
      {/* A* toggle button */}
      <button
        onClick={(e) => { e.stopPropagation(); setAstroPopupOpen(!astroPopupOpen); }}
        className={`absolute top-3 left-3 z-30 flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-mono shadow-sm transition-all ${
          astroPopupOpen
            ? "bg-navy text-white"
            : "bg-white/90 backdrop-blur border border-line text-ink-soft hover:text-ink hover:border-[var(--color-accent)]"
        }`}
      >
        <Search className="w-3.5 h-3.5" />
        {astroPopupOpen ? "Close A*" : "A* Pathfinding"}
      </button>

      {/* Zoom controls */}
      <div className="absolute bottom-4 right-4 z-30 flex flex-wrap items-center gap-1.5 rounded-xl border border-line bg-white/90 backdrop-blur px-2 py-1.5 shadow-sm">
        <button onClick={(e) => { e.stopPropagation(); setZoom(z => Math.min(3, z + 0.25)); }}
          className="rounded-lg border border-line px-2 py-0.5 text-[10px] font-mono text-ink-soft hover:text-accent-strong hover:border-[var(--color-accent)]">+</button>
        <span className="min-w-[44px] text-center rounded-lg border border-line px-2 py-0.5 text-[10px] font-mono text-ink-soft">{Math.round(zoom * 100)}%</span>
        <button onClick={(e) => { e.stopPropagation(); setZoom(z => Math.max(0.25, z - 0.25)); }}
          className="rounded-lg border border-line px-2 py-0.5 text-[10px] font-mono text-ink-soft hover:text-accent-strong hover:border-[var(--color-accent)]">−</button>
        <button onClick={(e) => { e.stopPropagation(); setZoom(1); setPan({ x: 0, y: 0 }); }}
          className="rounded-lg border border-line px-2 py-0.5 text-[10px] font-mono text-ink-soft hover:text-accent-strong hover:border-[var(--color-accent)]">Fit</button>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${MAP_W} ${MAP_H}`}
        className="w-full h-full touch-none select-none cursor-grab active:cursor-grabbing"
        preserveAspectRatio="xMidYMid meet"
        onWheel={(e) => {
          e.preventDefault();
          const delta = e.deltaY > 0 ? -0.1 : 0.1;
          setZoom(z => Math.max(0.25, Math.min(3, z + delta)));
        }}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          const target = e.target as Element;
          if (target.closest("[data-no-pan='true']")) return;
          e.preventDefault();
          pointerIdRef.current = e.pointerId;
          svgRef.current?.setPointerCapture(e.pointerId);
          setDragging(true);
          setDragStart({ x: e.clientX, y: e.clientY });
          setDragPan({ ...pan });
          setHoverInfo(null);
        }}
        onPointerMove={(e) => {
          if (dragging) {
            const dx = e.clientX - dragStart.x;
            const dy = e.clientY - dragStart.y;
            setPan({ x: dragPan.x + dx, y: dragPan.y + dy });
            return;
          }
          const r = svgRef.current?.getBoundingClientRect();
          if (r && hoverInfo) setHoverInfo(prev => prev ? { ...prev, x: e.clientX - r.left, y: e.clientY - r.top - 8 } : null);
        }}
        onPointerUp={(e) => {
          if (pointerIdRef.current === e.pointerId) {
            svgRef.current?.releasePointerCapture(e.pointerId);
            pointerIdRef.current = null;
            setDragging(false);
          }
        }}
        onPointerCancel={(e) => {
          if (pointerIdRef.current === e.pointerId) {
            pointerIdRef.current = null;
            setDragging(false);
          }
        }}
        onPointerLeave={() => {
          if (!dragging) return;
          pointerIdRef.current = null;
          setDragging(false);
        }}
      >
        <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
        {/* Area labels */}
        <text x={530} y={14} textAnchor="middle" fontSize="8" fill="#8aa2c0" fontFamily="var(--font-mono)" fontWeight="600">QUAY</text>
        <text x={12} y={110} textAnchor="start" fontSize="8" fill="#8aa2c0" fontFamily="var(--font-mono)" fontWeight="600">YARD</text>

        {/* Block backgrounds */}
        {BLOCK_AREAS.map((b) => (
          <g key={b.label}>
            <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="6" fill="#eef4fb" stroke="#d8e4f2" strokeWidth="1" />
            <text x={b.x + b.w / 2} y={b.y + b.h / 2} textAnchor="middle" dominantBaseline="middle" fontSize="10" fill="#93a8c6" fontFamily="var(--font-mono)" fontWeight="600">
              {b.label}
            </text>
          </g>
        ))}

        {/* Facility labels */}
        <rect x={785} y={505} width={190} height={30} rx="4" fill="#f0fdf4" stroke="#bbf7d0" strokeWidth="1" />
        <text x={880} y={522} textAnchor="middle" fontSize="8" fill="#16a34a" fontFamily="var(--font-mono)" fontWeight="600">CHARGING STATION</text>
        <text x={880} y={532} textAnchor="middle" fontSize="6" fill="#86efac" fontFamily="var(--font-mono)">Charge-1 / Charge-2 / Charge-3</text>
        <rect x={15} y={505} width={70} height={30} rx="4" fill="#fefce8" stroke="#fde68a" strokeWidth="1" />
        <text x={50} y={518} textAnchor="middle" fontSize="8" fill="#ca8a04" fontFamily="var(--font-mono)" fontWeight="600">GATE</text>
        <text x={50} y={528} textAnchor="middle" fontSize="6" fill="#fde68a" fontFamily="var(--font-mono)">Exit / Entry</text>
        <rect x={410} y={505} width={60} height={30} rx="4" fill="#eef2ff" stroke="#c7d2fe" strokeWidth="1" />
        <text x={440} y={518} textAnchor="middle" fontSize="8" fill="#6366f1" fontFamily="var(--font-mono)" fontWeight="600">YARD</text>
        <text x={440} y={528} textAnchor="middle" fontSize="6" fill="#6366f1" fontFamily="var(--font-mono)">Container Yard</text>

        {/* Edges */}
        {graph.edges.map((e) => {
          const n1 = nodeMap.get(e.n1), n2 = nodeMap.get(e.n2);
          if (!n1 || !n2) return null;
          const c = e.congestion || 0;
          return (
            <line key={`${e.n1}-${e.n2}`}
              x1={n1.x} y1={n1.y} x2={n2.x} y2={n2.y}
              stroke={congestionColor(c)}
              strokeWidth={c > 0 ? Math.min(2 + c * 0.5, 4) : 1}
              strokeDasharray={c > 0 ? "4 2" : "none"}
              className="transition-all duration-300"
            />
          );
        })}

        {/* Dijkstra comparison path */}
        {localDijkstra && localDijkPath.length > 1 && localDijkPath.map((nodeId, i) => {
          if (i === 0) return null;
          const prev = nodeMap.get(localDijkPath[i - 1]), curr = nodeMap.get(nodeId);
          if (!prev || !curr) return null;
          return (
            <line key={`dijk-${i}`} x1={prev.x} y1={prev.y} x2={curr.x} y2={curr.y}
              stroke="#6b7280" strokeWidth={2} strokeDasharray="6 3" strokeLinecap="round" opacity={0.7} />
          );
        })}

        {/* AGV routes (draw under A* path) */}
        {fleet.filter(a => a.path?.length > 1 && a.status === "en_route").map((agv) => (
          agv.path.map((nodeId, i) => {
            if (i === 0) return null;
            const prev = nodeMap.get(agv.path[i - 1]), curr = nodeMap.get(nodeId);
            if (!prev || !curr) return null;
            return (
              <line key={`agv-route-${agv.id}-${i}`} x1={prev.x} y1={prev.y} x2={curr.x} y2={curr.y}
                stroke={selectedAgvId === agv.id ? "#2563eb" : "#8aa2c0"}
                strokeWidth={selectedAgvId === agv.id ? 1.5 : 0.8}
                strokeDasharray="3 3" strokeLinecap="round" opacity={selectedAgvId === agv.id ? 0.8 : 0.3} />
            );
          })
        ))}

        {/* A* search visualization */}
        {localShowProcess && visibleSteps.map((step, i) => {
          if (step.phase === "open") {
            const pos = nodeMap.get(step.node);
            if (!pos) return null;
            return (
              <circle key={`open-${i}`} cx={pos.x} cy={pos.y} r={6} fill="#3b82f6" opacity={0.5}>
                <animate attributeName="r" values="4;7;4" dur="1s" repeatCount="indefinite" />
              </circle>
            );
          }
          if (step.phase === "closed") {
            const pos = nodeMap.get(step.node);
            if (!pos) return null;
            return <circle key={`closed-${i}`} cx={pos.x} cy={pos.y} r={4} fill="#b8c8dd" opacity={0.6} />;
          }
          return null;
        })}

        {localShowProcess && currentNode && (() => {
          const pos = nodeMap.get(currentNode.node);
          if (!pos) return null;
          return (
            <circle cx={pos.x} cy={pos.y} r={7} fill="#f59e0b" opacity={0.8}>
              <animate attributeName="r" values="5;9;5" dur="0.5s" repeatCount="indefinite" />
            </circle>
          );
        })()}

        {/* A* final path */}
        {localPath.length > 1 && localPath.map((nodeId, i) => {
          if (i === 0) return null;
          const prev = nodeMap.get(localPath[i - 1]), curr = nodeMap.get(nodeId);
          if (!prev || !curr) return null;
          return (
            <line key={`apath-${i}`} x1={prev.x} y1={prev.y} x2={curr.x} y2={curr.y}
              stroke="var(--color-accent)" strokeWidth={3} strokeLinecap="round" opacity={0.9} />
          );
        })}

        {/* Nodes */}
        {graph.nodes.map((n) => {
          const isWaypoint = n.type === "waypoint";
          const showLabel = !isWaypoint && n.type !== "charging" && n.type !== "gate" && n.type !== "yard";
          const showWaypointLabel = isWaypoint && zoom >= WAYPOINT_LABEL_MIN_ZOOM;
          return (
            <g key={n.id}>
              <circle cx={n.x} cy={n.y}
                r={n.type === "crane" ? 6 : isWaypoint ? 4 : 5}
                fill={nodeColor(n.type)} stroke="#fff" strokeWidth={1.5}
                className="cursor-pointer"
                data-no-pan="true"
                onClick={(e) => { e.stopPropagation(); selectAgv(fleet.find(a => a.current_node === n.id)?.id || null); }}
                onMouseEnter={(e) => { const r = svgRef.current?.getBoundingClientRect(); if (r) setHoverInfo({ x: e.clientX - r.left, y: e.clientY - r.top, content: `${n.id} (${n.type})` }); }}
                onMouseLeave={() => setHoverInfo(null)}
              />
              {(showLabel || showWaypointLabel) && (
                <text x={n.x} y={n.y - 10} textAnchor="middle" fontSize="8" fill="#6b83a0" fontFamily="var(--font-mono)" fontWeight="500"
                  opacity={isWaypoint ? 0.5 : 1}>
                  {n.id}
                </text>
              )}
            </g>
          );
        })}

        {/* AGVs */}
        {fleet.map((agv) => (
          <g key={agv.id}>
            <rect x={agv.x - 8} y={agv.y - 6} width={16} height={12} rx={3}
              fill={agvColor(agv.status)} stroke={selectedAgvId === agv.id ? "#2563eb" : "none"} strokeWidth={selectedAgvId === agv.id ? 2 : 0}
              className="cursor-pointer"
              data-no-pan="true"
              onClick={(e) => { e.stopPropagation(); selectAgv(agv.id); }}
              onMouseEnter={(e) => { const r = svgRef.current?.getBoundingClientRect(); if (r) setHoverInfo({ x: e.clientX - r.left, y: e.clientY - r.top, content: `${agv.id} | ${agv.status} | ${agv.battery}%` }); }}
              onMouseLeave={() => setHoverInfo(null)}
            />
            <text x={agv.x} y={agv.y + 1} textAnchor="middle" dominantBaseline="middle" fontSize="7" fill="#fff" fontFamily="var(--font-mono)" fontWeight="600">
              {agv.id.replace("AGV-", "")}
            </text>
          </g>
        ))}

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
      <div className="absolute bottom-4 left-4 flex flex-wrap gap-3 text-[10px] font-mono text-ink-soft bg-white/90 backdrop-blur px-3 py-1.5 rounded-xl border border-line shadow-sm">
        <span><span className="inline-block w-2 h-2 rounded-full bg-[#475569] mr-1 align-middle" />Crane</span>
        <span><span className="inline-block w-2 h-2 rounded-full bg-[#10b981] mr-1 align-middle" />Charge</span>
        <span><span className="inline-block w-2 h-2 rounded-full bg-[#b8c8dd] mr-1 align-middle" />Waypoint</span>
        <span><span className="inline-block w-3 h-0.5 bg-accent mr-1 align-middle" />A* Path</span>
        <span><span className="inline-block w-3 mr-1 align-middle" style={{ borderTop: "1.5px dashed #8aa2c0", height: 0 }} />AGV Route</span>
      </div>

      {/* A* Popup — always rendered, folds open/closed */}
      <div className={`absolute top-12 left-3 z-40 w-[280px] bg-white border border-line rounded-2xl shadow-xl transition-all duration-200 overflow-hidden ${astroPopupOpen ? "opacity-100" : "opacity-0 pointer-events-none max-h-0 border-transparent"}`}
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
                {nodes.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[9px] font-mono text-ink-faint block mb-0.5">GOAL</label>
              <select value={localEnd} onChange={(e) => { e.stopPropagation(); setLocalEnd(e.target.value); }}
                className="w-full text-[11px] font-mono bg-slate-50 border border-line rounded-lg px-2 py-1 focus:outline-none focus:ring-2 focus:ring-accent/30">
                {nodes.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
          </div>

          <button onClick={(e) => { e.stopPropagation(); runSearch(); }} className="w-full bg-navy text-white text-xs font-mono py-1.5 rounded-xl hover:opacity-90 transition-opacity mb-3">
            Run A*
          </button>

          {localPath.length > 1 && (
            <div className="grid grid-cols-3 gap-1 mb-3">
              <div className="bg-slate-50 rounded-lg px-2 py-1 text-center">
                <div className="text-[9px] font-mono text-ink-faint">COST</div>
                <div className="text-xs font-mono font-semibold text-ink">{localPath.length - 1}</div>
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
              <div className="text-[9px] font-mono text-ink-faint mb-1">DIJKSTRA COMPARISON</div>
              <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
                <div>Cost: <span className="font-semibold text-ink">{Number.isFinite(localComparison.cost) ? localComparison.cost.toFixed(1) : "∞"}</span></div>
                <div>Nodes: <span className="font-semibold text-ink">{localComparison.nodes_expanded}</span></div>
              </div>
              {localNodesExpanded > 0 && localComparison.nodes_expanded > 0 && (
                <div className="text-[9px] font-mono text-amber-600 mt-1">
                  Dijkstra explored {((localComparison.nodes_expanded - localNodesExpanded) / localNodesExpanded * 100).toFixed(0)}% more nodes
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
                <label className="text-[9px] font-mono text-ink-faint block mb-0.5">SPEED: {localSpeed.toFixed(1)}x</label>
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

      {/* Prolog "Why?" panel */}
      {selectedAgv && showWhy && (
        <div className="absolute top-3 right-3 w-[320px] bg-white border border-line rounded-2xl shadow-xl p-4 z-20" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <HelpCircle className="w-4 h-4 text-ink-faint" />
              <span className="text-[10px] font-mono text-ink-faint">PROLOG RULES</span>
            </div>
            <button onClick={() => setShowWhy(false)} className="text-ink-faint hover:text-ink"><X className="w-3.5 h-3.5" /></button>
          </div>
          <div className="text-xs font-mono text-ink-soft leading-relaxed whitespace-pre-wrap">{useStore.getState().prologExplanation}</div>
        </div>
      )}

      {selectedAgv && !showWhy && (
        <button onClick={(e) => { e.stopPropagation(); fetchWhy(selectedAgv.id); }} disabled={loadingWhy}
          className="absolute top-3 right-3 flex items-center gap-1.5 bg-white/90 backdrop-blur border border-line rounded-xl px-3 py-1.5 text-xs font-mono text-ink-soft hover:text-accent-strong hover:border-[var(--color-accent)] transition-colors shadow-sm z-10">
          <HelpCircle className="w-3.5 h-3.5" />
          {loadingWhy ? "..." : "Why?"}
        </button>
      )}
    </div>
  );
}
