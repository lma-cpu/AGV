import { useMemo, useState, useEffect, useRef, useCallback } from "react";
import { useStore } from "../../stores/useStore";
import { X, HelpCircle, Search } from "lucide-react";
import { batteryColor, isChargingOrRouting } from "../../helpers/battery";

const MAP_W = 1050;
const MAP_H = 560;
const AREA_ICONS = [
  { id: "quay", x: 170, y: 28, icon: "⚓", label: "QUAY" },
  { id: "yard", x: 15, y: 118, icon: "🗺️", label: "YARD" },
];
const BLOCK_AREAS = [
  { x: 85, y: 165, w: 110, h: 110, label: "Block A", icon: "🧱" },
  { x: 335, y: 165, w: 110, h: 110, label: "Block B", icon: "📥" },
  { x: 585, y: 165, w: 110, h: 110, label: "Block C", icon: "📤" },
  { x: 85, y: 305, w: 110, h: 110, label: "Block D", icon: "🗂️" },
  { x: 335, y: 305, w: 110, h: 110, label: "Block E", icon: "🧭" },
  { x: 585, y: 305, w: 110, h: 110, label: "Block F", icon: "🚚" },
];
const nodes = [
  "QC-1", "QC-2", "QC-3",
  "M-0", "M-1", "M-2", "M-3", "M-4", "M-5", "M-6", "M-7", "M-8", "M-9",
  "a-entry", "b-entry", "c-entry", "d-entry", "e-entry", "f-entry",
  "S-0", "S-1", "S-2", "S-3", "S-4", "S-5", "S-6", "S-7", "S-8", "S-9",
  "Gate", "Warehouse", "Charge-1", "Charge-2", "Charge-3",
];

  function nodeColor(type: string): string {
    switch (type) {
      case "crane": return "#525252";
      case "charging": return "#16a34a";
      case "gate": return "#ca8a04";
      case "warehouse": return "#6366f1";
      case "block": return "#a3a3a3";
      default: return "#d4d4d4";
    }
  }

  function agvColor(status: string): string {
    switch (status) {
      case "en_route": return "#171717";
      case "charging": return "#a3a3a3";
      case "maintenance": return "#dc2626";
      default: return "#525252";
    }
  }

  function congestionColor(c: number): string {
    if (c === 0) return "#d4d4d4";
    if (c === 1) return "#f59e0b";
    if (c === 2) return "#ea580c";
    return "#dc2626";
  }

export default function PortMap() {
  const {
    graph, fleet, selectedAgvId, selectAgv,
    astroPopupOpen, setAstroPopupOpen,
    setGraph, setFleet, setEvents, setTasks,
    setPrologExplanation, setSearchPath, setSearchSteps,
    setNodesExpanded, setPlanningTimeMs, setComparisonResult,
    setDijkstraPath, setDijkstraSteps,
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

  const runSearch = useCallback(async (s?: string, g?: string) => {
    const start = s || localStart;
    const goal = g || localEnd;
    try {
      const resp = await fetch(`/api/path/astar?start=${start}&goal=${goal}`);
      const data = await resp.json();
      setLocalPath(data.path || []);
      setLocalSteps(data.steps || []);
      setLocalNodesExpanded(data.nodes_expanded || 0);
      setLocalTimeMs(data.planning_time_ms || 0);
      setSearchPath(data.path || []);
      setSearchSteps(data.steps || []);
      setNodesExpanded(data.nodes_expanded || 0);
      setPlanningTimeMs(data.planning_time_ms || 0);
      setStartNode(start);
      setEndNode(goal);

      if (localDijkstra) {
        const resp2 = await fetch(`/api/path/dijkstra?start=${start}&goal=${goal}`);
        const data2 = await resp2.json();
        setLocalComparison({ path: data2.path || [], cost: data2.cost, nodes_expanded: data2.nodes_expanded });
        setLocalDijkPath(data2.path || []);
        setComparisonResult({ path: data2.path || [], cost: data2.cost, nodes_expanded: data2.nodes_expanded });
        setDijkstraPath(data2.path || []);
        setDijkstraSteps(data2.steps || []);
      }
    } catch {
      console.error("Search failed");
    }
  }, [localDijkstra, localEnd, localStart, setComparisonResult, setDijkstraPath, setDijkstraSteps, setEndNode, setLocalComparison, setLocalDijkPath, setLocalNodesExpanded, setLocalPath, setLocalSteps, setLocalTimeMs, setNodesExpanded, setPlanningTimeMs, setSearchPath, setSearchSteps, setStartNode]);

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
    <div className="relative w-full h-full bg-[#fafafa] overflow-hidden">
      {/* A* toggle button */}
      <button
        onClick={(e) => { e.stopPropagation(); setAstroPopupOpen(!astroPopupOpen); }}
        className="absolute top-3 left-3 z-30 flex items-center gap-1.5 bg-white border border-neutral-200 rounded-lg px-3 py-1.5 text-xs font-mono text-neutral-600 hover:text-neutral-900 hover:border-neutral-400 shadow-sm transition-colors"
      >
        <Search className="w-3.5 h-3.5" />
        {astroPopupOpen ? "Close A*" : "A* Pathfinding"}
      </button>

      {/* Zoom controls */}
      <div className="absolute bottom-4 right-4 z-30 flex flex-wrap items-center gap-1.5 rounded-lg border border-neutral-200 bg-white/95 px-2 py-1.5 shadow-sm">
        <button onClick={(e) => { e.stopPropagation(); setZoom(z => Math.min(3, z + 0.25)); }}
          className="rounded border border-neutral-200 px-2 py-0.5 text-[10px] font-mono text-neutral-500 hover:text-neutral-700">+</button>
        <span className="min-w-[44px] text-center rounded border border-neutral-200 px-2 py-0.5 text-[10px] font-mono text-neutral-500">{Math.round(zoom * 100)}%</span>
        <button onClick={(e) => { e.stopPropagation(); setZoom(z => Math.max(0.25, z - 0.25)); }}
          className="rounded border border-neutral-200 px-2 py-0.5 text-[10px] font-mono text-neutral-500 hover:text-neutral-700">−</button>
        <button onClick={(e) => { e.stopPropagation(); setZoom(1); setPan({ x: 0, y: 0 }); }}
          className="rounded border border-neutral-200 px-2 py-0.5 text-[10px] font-mono text-neutral-500 hover:text-neutral-700">Fit</button>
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
        {/* Zone backgrounds */}
        <rect x={140} y={10} width={780} height={70} rx="6" fill="#fafafa" stroke="#e5e5e5" strokeWidth="1" />
        <rect x={25} y={100} width={1000} height={370} rx="6" fill="#f5f5f5" stroke="#e5e5e5" strokeWidth="1" />

        {/* Area icons */}
        {AREA_ICONS.map((area) => (
          <g key={area.id}>
            <rect x={area.x - 22} y={area.y - 13} width={44} height={26} rx="13" fill="#ffffff" stroke="#d4d4d4" strokeWidth="1" opacity={0.95} />
            <text x={area.x - 10} y={area.y + 1} textAnchor="middle" dominantBaseline="middle" fontSize="10">{area.icon}</text>
            <text x={area.x - 1} y={area.y + 1} textAnchor="start" dominantBaseline="middle" fontSize="8" fill="#737373" fontFamily="var(--font-mono)" fontWeight="600">
              {area.label}
            </text>
          </g>
        ))}

        {/* Block backgrounds */}
        {BLOCK_AREAS.map((b) => (
          <g key={b.label}>
            <rect x={b.x} y={b.y} width={b.w} height={b.h} rx="4" fill="#f0f0f0" stroke="#d4d4d4" strokeWidth="1" />
            <text x={b.x + b.w / 2} y={b.y + b.h / 2 - 12} textAnchor="middle" dominantBaseline="middle" fontSize="12">
              {b.icon}
            </text>
            <text x={b.x + b.w / 2} y={b.y + b.h / 2} textAnchor="middle" dominantBaseline="middle" fontSize="11" fill="#737373" fontFamily="var(--font-mono)">
              {b.label}
            </text>
          </g>
        ))}

        {/* Facility labels */}
        <rect x={785} y={505} width={190} height={40} rx="4" fill="#f0fdf4" stroke="#bbf7d0" strokeWidth="1" />
        <text x={808} y={523} textAnchor="middle" fontSize="10">⚡</text>
        <text x={880} y={523} textAnchor="middle" fontSize="8" fill="#16a34a" fontFamily="var(--font-mono)" fontWeight="600">CHARGING STATION</text>
        <text x={880} y={537} textAnchor="middle" fontSize="7" fill="#86efac" fontFamily="var(--font-mono)">Charge-1 / Charge-2 / Charge-3</text>
        <rect x={420} y={505} width={60} height={40} rx="4" fill="#eef2ff" stroke="#c7d2fe" strokeWidth="1" />
        <text x={433} y={527} textAnchor="middle" fontSize="10">🏭</text>
        <text x={450} y={527} textAnchor="middle" fontSize="9" fill="#6366f1" fontFamily="var(--font-mono)" fontWeight="600">WH</text>
        <rect x={15} y={505} width={70} height={40} rx="4" fill="#fefce8" stroke="#fde68a" strokeWidth="1" />
        <text x={30} y={523} textAnchor="middle" fontSize="10">🚪</text>
        <text x={50} y={523} textAnchor="middle" fontSize="8" fill="#ca8a04" fontFamily="var(--font-mono)" fontWeight="600">Gate</text>
        <text x={50} y={537} textAnchor="middle" fontSize="7" fill="#fde68a" fontFamily="var(--font-mono)">Exit/Entry</text>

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
                stroke={selectedAgvId === agv.id ? "#2563eb" : "#a3a3a3"}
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
            return <circle key={`closed-${i}`} cx={pos.x} cy={pos.y} r={4} fill="#d1d5db" opacity={0.6} />;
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
              stroke="#171717" strokeWidth={3} strokeLinecap="round" opacity={0.9} />
          );
        })}

        {/* Nodes */}
        {graph.nodes.map((n) => (
          <g key={n.id}>
            <circle cx={n.x} cy={n.y}
              r={n.type === "crane" ? 6 : n.type === "waypoint" ? 4 : 5}
              fill={nodeColor(n.type)} stroke="#fff" strokeWidth={1.5}
              className="cursor-pointer"
              data-no-pan="true"
              onClick={(e) => { e.stopPropagation(); selectAgv(fleet.find(a => a.current_node === n.id)?.id || null); }}
              onMouseEnter={(e) => { const r = svgRef.current?.getBoundingClientRect(); if (r) setHoverInfo({ x: e.clientX - r.left, y: e.clientY - r.top, content: `${n.id} (${n.type})` }); }}
              onMouseLeave={() => setHoverInfo(null)}
            />
            <text x={n.x} y={n.y - 10} textAnchor="middle" fontSize="8" fill="#737373" fontFamily="var(--font-mono)" fontWeight="500"
              opacity={n.type === "waypoint" ? 0.5 : 1}>
              {n.id}
            </text>
          </g>
        ))}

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
            <rect x={agv.x - 6} y={agv.y + 9} width={12} height={2} rx={1} fill="#e5e5e5" />
            <rect x={agv.x - 6} y={agv.y + 9} width={Math.max(0, 12 * agv.battery / 100)} height={2} rx={1}
              fill={batteryColor(agv.battery)} />
            {isChargingOrRouting(agv) && (
              <text x={agv.x + 9} y={agv.y - 7} textAnchor="middle" fontSize="8" fill="#f59e0b" fontFamily="var(--font-mono)">
                ⚡
              </text>
            )}
          </g>
        ))}

        {/* Charging station nodes */}
        {["Charge-1", "Charge-2", "Charge-3"].map((id) => {
          const n = nodeMap.get(id);
          if (!n) return null;
          return (
            <g key={id}>
              <rect x={n.x - 14} y={n.y - 10} width={28} height={20} rx="4" fill="#f0fdf4" stroke="#86efac" strokeWidth="1" />
              <text x={n.x} y={n.y + 1} textAnchor="middle" dominantBaseline="middle" fontSize="7" fill="#16a34a" fontFamily="var(--font-mono)" fontWeight="600">{id}</text>
            </g>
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
      <div className="absolute bottom-4 left-4 flex flex-wrap gap-3 text-[10px] font-mono text-neutral-500 bg-white/90 px-3 py-1.5 rounded-lg border border-neutral-200 shadow-sm">
        <span><span className="inline-block w-2 h-2 rounded-full bg-[#525252] mr-1" />Crane</span>
        <span><span className="inline-block w-2 h-2 rounded-full bg-[#16a34a] mr-1" />Charge</span>
        <span><span className="inline-block w-3 h-0.5 bg-[#171717] mr-1" style={{ verticalAlign: "middle" }} />Path</span>
        {localDijkstra && <span><span className="inline-block w-3 h-0 bg-[#6b7280] mr-1 border-t-2 border-dashed" style={{ borderTopWidth: 2 }} />Dijkstra</span>}
        <span><span className="inline-block w-2 h-2 rounded-full bg-[#3b82f6] mr-1 opacity-50" />Open</span>
        <span><span className="inline-block w-2 h-2 rounded-full bg-[#d1d5db] mr-1" />Closed</span>
      </div>

      {/* A* Popup — always rendered, folds open/closed */}
      <div className={`absolute top-12 left-3 z-40 w-[280px] bg-white border border-neutral-200 rounded-lg shadow-lg transition-all duration-200 overflow-hidden ${astroPopupOpen ? "opacity-100" : "opacity-0 pointer-events-none max-h-0 border-transparent"}`}
        onClick={(e) => e.stopPropagation()}>
        <div className="p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-mono text-neutral-400">A* PATHFINDING</span>
            <button onClick={(e) => { e.stopPropagation(); setAstroPopupOpen(false); }} className="text-neutral-400 hover:text-neutral-600">
              <X className="w-3 h-3" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 mb-3">
            <div>
              <label className="text-[9px] font-mono text-neutral-400 block mb-0.5">START</label>
              <select value={localStart} onChange={(e) => { e.stopPropagation(); setLocalStart(e.target.value); }}
                className="w-full text-[11px] font-mono bg-neutral-50 border border-neutral-200 rounded px-2 py-1 focus:outline-none">
                {nodes.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[9px] font-mono text-neutral-400 block mb-0.5">GOAL</label>
              <select value={localEnd} onChange={(e) => { e.stopPropagation(); setLocalEnd(e.target.value); }}
                className="w-full text-[11px] font-mono bg-neutral-50 border border-neutral-200 rounded px-2 py-1 focus:outline-none">
                {nodes.map((n) => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
          </div>

          <button onClick={(e) => { e.stopPropagation(); runSearch(); }} className="w-full bg-black text-white text-xs font-mono py-1.5 rounded hover:bg-neutral-800 transition-colors mb-3">
            Run A*
          </button>

          {localPath.length > 1 && (
            <div className="grid grid-cols-3 gap-1 mb-3">
              <div className="bg-neutral-50 rounded px-2 py-1 text-center">
                <div className="text-[9px] font-mono text-neutral-400">COST</div>
                <div className="text-xs font-mono font-semibold text-neutral-900">{localPath.length - 1}</div>
              </div>
              <div className="bg-neutral-50 rounded px-2 py-1 text-center">
                <div className="text-[9px] font-mono text-neutral-400">NODES</div>
                <div className="text-xs font-mono font-semibold text-neutral-900">{localNodesExpanded}</div>
              </div>
              <div className="bg-neutral-50 rounded px-2 py-1 text-center">
                <div className="text-[9px] font-mono text-neutral-400">TIME</div>
                <div className="text-xs font-mono font-semibold text-neutral-900">{localTimeMs.toFixed(1)}ms</div>
              </div>
            </div>
          )}

          {localDijkstra && localComparison && (
            <div className="mb-3 p-2 bg-neutral-50 rounded border border-neutral-200">
              <div className="text-[9px] font-mono text-neutral-400 mb-1">DIJKSTRA COMPARISON</div>
              <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
                <div>Cost: <span className="font-semibold">{localComparison.cost.toFixed(1)}</span></div>
                <div>Nodes: <span className="font-semibold">{localComparison.nodes_expanded}</span></div>
              </div>
              {localNodesExpanded > 0 && localComparison.nodes_expanded > 0 && (
                <div className="text-[9px] font-mono text-amber-600 mt-1">
                  Dijkstra explored {((localComparison.nodes_expanded - localNodesExpanded) / localNodesExpanded * 100).toFixed(0)}% more nodes
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-[11px] text-neutral-600 cursor-pointer" onClick={(e) => e.stopPropagation()}>
              <input type="checkbox" checked={localShowProcess}
                onChange={(e) => setLocalShowProcess(e.target.checked)}
                className="w-3 h-3 rounded border-neutral-300" />
              Show search process
            </label>
            {localShowProcess && (
              <div>
                <label className="text-[9px] font-mono text-neutral-400 block mb-0.5">SPEED: {localSpeed.toFixed(1)}x</label>
                <input type="range" min={0.25} max={5} step={0.25} value={localSpeed}
                  onChange={(e) => setLocalSpeed(parseFloat(e.target.value))}
                  className="w-full h-1 accent-black" />
              </div>
            )}
            <label className="flex items-center gap-2 text-[11px] text-neutral-600 cursor-pointer" onClick={(e) => e.stopPropagation()}>
              <input type="checkbox" checked={localDijkstra}
                onChange={(e) => { setLocalDijkstra(e.target.checked); if (e.target.checked) runSearch(); }}
                className="w-3 h-3 rounded border-neutral-300" />
              Compare with Dijkstra
            </label>
          </div>
        </div>
      </div>

      {/* Prolog "Why?" panel */}
      {selectedAgv && showWhy && (
        <div className="absolute top-3 right-3 w-[320px] bg-white border border-neutral-200 rounded-lg shadow-md p-4 z-20" onClick={(e) => e.stopPropagation()}>
          <div className="flex items-center justify-between mb-2">
            <div className="flex items-center gap-1.5">
              <HelpCircle className="w-4 h-4 text-neutral-400" />
              <span className="text-[10px] font-mono text-neutral-400">PROLOG RULES</span>
            </div>
            <button onClick={() => setShowWhy(false)} className="text-neutral-400 hover:text-neutral-600"><X className="w-3.5 h-3.5" /></button>
          </div>
          <div className="text-xs font-mono text-neutral-700 leading-relaxed whitespace-pre-wrap">{useStore.getState().prologExplanation}</div>
        </div>
      )}

      {selectedAgv && !showWhy && (
        <button onClick={(e) => { e.stopPropagation(); fetchWhy(selectedAgv.id); }} disabled={loadingWhy}
          className="absolute top-3 right-3 flex items-center gap-1.5 bg-white border border-neutral-200 rounded px-3 py-1.5 text-xs font-mono text-neutral-500 hover:text-neutral-700 hover:border-neutral-400 transition-colors shadow-sm z-10">
          <HelpCircle className="w-3.5 h-3.5" />
          {loadingWhy ? "..." : "Why?"}
        </button>
      )}
    </div>
  );
}
