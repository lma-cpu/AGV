import { useEffect, useMemo, useRef, useState } from "react";
import { Crosshair, Orbit, Play, RotateCcw, Route, Tag, Target, Waypoints, ZoomIn, ZoomOut } from "lucide-react";
import { useStore } from "../../stores/useStore";
import { useFleetState } from "../../hooks/useFleetState";
import { YardScene } from "./yardScene";
import { agvColor } from "../../helpers/yard";
import type { GraphNode } from "../../types";

function ControlButton({
  onClick,
  title,
  active = false,
  children,
}: {
  onClick: () => void;
  title: string;
  active?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      title={title}
      aria-label={title}
      className={`rounded-lg border border-line px-2.5 py-1.5 text-ink-soft transition-colors ${
        active
          ? "text-accent-strong border-[var(--color-accent)]"
          : "hover:text-accent-strong hover:border-[var(--color-accent)]"
      }`}
    >
      {children}
    </button>
  );
}

export default function HeroScene() {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<YardScene | null>(null);

  const graph = useStore((s) => s.replayGraph ?? s.graph);
  const selectedAgvId = useStore((s) => s.selectedAgvId);
  const selectedCraneId = useStore((s) => s.selectedCraneId);
  const tasks = useStore((s) => s.tasks);
  const dark = useStore((s) => s.dark);
  const containerState = useStore((s) => s.containerState);
  const fleetState = useFleetState();
  const [hoverAgv, setHoverAgv] = useState<string | null>(null);
  const [autoRotate, setAutoRotate] = useState(false);
  const [labelsVisible, setLabelsVisible] = useState(true);
  const [routesVisible, setRoutesVisible] = useState(true);
  const [trailsVisible, setTrailsVisible] = useState(true);
  const [followActive, setFollowActive] = useState(false);
  const [tourActive, setTourActive] = useState(false);

  const nodes = useMemo(() => graph.nodes, [graph]);
  const nodesRef = useRef<GraphNode[]>(nodes);
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const scene = new YardScene(container, {
      nodes: nodesRef.current,
      onSelectAgv: (id) => useStore.getState().selectAgv(id),
      onHoverAgv: (id) => setHoverAgv(id),
    });
    sceneRef.current = scene;
    if (import.meta.env.DEV) {
      (window as unknown as { __yardScene?: YardScene }).__yardScene = scene;
    }
    return () => {
      scene.dispose();
      if (import.meta.env.DEV) {
        delete (window as unknown as { __yardScene?: YardScene }).__yardScene;
      }
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => {
    sceneRef.current?.setNodes(nodes);
  }, [nodes]);

  useEffect(() => {
    sceneRef.current?.setFleet(fleetState);
  }, [fleetState]);

  useEffect(() => {
    sceneRef.current?.setTasks(tasks);
  }, [tasks]);

  useEffect(() => {
    sceneRef.current?.setSelection(selectedAgvId ?? selectedCraneId);
  }, [selectedAgvId, selectedCraneId]);

  useEffect(() => {
    sceneRef.current?.setTheme(dark);
  }, [dark]);

  useEffect(() => {
    sceneRef.current?.setLabelsVisible(labelsVisible);
  }, [labelsVisible]);

  useEffect(() => {
    sceneRef.current?.setRoutesVisible(routesVisible);
  }, [routesVisible]);

  useEffect(() => {
    sceneRef.current?.setTrailsVisible(trailsVisible);
  }, [trailsVisible]);

  useEffect(() => {
    sceneRef.current?.setContainerWorkload(containerState);
  }, [containerState]);

  useEffect(() => {
    sceneRef.current?.setFollowAgv(followActive ? (selectedAgvId ?? selectedCraneId) : null);
  }, [followActive, selectedAgvId, selectedCraneId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (
        el &&
        (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable)
      ) return;
      // Never hijack browser/OS shortcuts (Cmd+R etc.) — only bare keys.
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      switch (e.key.toLowerCase()) {
        case "l":
          setLabelsVisible((v) => !v);
          break;
        case "r":
          setRoutesVisible((v) => !v);
          break;
        case "t":
          setTrailsVisible((v) => !v);
          break;
        case "f":
          setFollowActive((v) => !v);
          break;
        case "g":
          setTourActive(sceneRef.current?.toggleTour() ?? false);
          break;
        case "escape":
          // Escape exits every camera mode, consistently.
          setFollowActive(false);
          setTourActive(false);
          sceneRef.current?.stopTour();
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const hovered = hoverAgv ? fleetState.get(hoverAgv) : undefined;

  return (
    <div className="relative w-full h-full">
      <div ref={containerRef} className="w-full h-full" />

      {/* Display toggles */}
      <div className="absolute bottom-4 right-4 z-30 mb-12 glass-toolbar flex items-center gap-1.5 rounded-xl border border-line bg-white/90 backdrop-blur px-2 py-1.5 shadow-sm">
        <ControlButton
          title="Labels (L)"
          active={labelsVisible}
          onClick={() => setLabelsVisible((v) => !v)}
        >
          <Tag className="w-3.5 h-3.5" />
        </ControlButton>
        <ControlButton
          title="Routes (R)"
          active={routesVisible}
          onClick={() => setRoutesVisible((v) => !v)}
        >
          <Route className="w-3.5 h-3.5" />
        </ControlButton>
        <ControlButton
          title="Motion trails (T)"
          active={trailsVisible}
          onClick={() => setTrailsVisible((v) => !v)}
        >
          <Waypoints className="w-3.5 h-3.5" />
        </ControlButton>
        <span className="w-px h-5 bg-slate-200/80" />
        <ControlButton
          title={followActive ? "Stop following (F)" : "Follow selected AGV (F)"}
          active={followActive}
          onClick={() => setFollowActive((v) => !v)}
        >
          <Target className="w-3.5 h-3.5" />
        </ControlButton>
      </div>

      {/* Camera controls */}
      <div className="absolute bottom-4 right-4 z-30 glass-toolbar flex items-center gap-1.5 rounded-xl border border-line bg-white/90 backdrop-blur px-2 py-1.5 shadow-sm">
        <ControlButton title="Zoom in" onClick={() => sceneRef.current?.zoomIn()}>
          <ZoomIn className="w-3.5 h-3.5" />
        </ControlButton>
        <ControlButton title="Zoom out" onClick={() => sceneRef.current?.zoomOut()}>
          <ZoomOut className="w-3.5 h-3.5" />
        </ControlButton>
        <span className="w-px h-5 bg-slate-200/80" />
        <ControlButton
          title="Focus selected AGV (or reset view)"
          onClick={() => sceneRef.current?.focusAgv(selectedAgvId ?? selectedCraneId)}
        >
          <Crosshair className="w-3.5 h-3.5" />
        </ControlButton>
        <ControlButton
          title={autoRotate ? "Stop auto-rotate" : "Auto-rotate"}
          active={autoRotate}
          onClick={() => setAutoRotate(sceneRef.current?.toggleAutoRotate() ?? false)}
        >
          <Orbit className="w-3.5 h-3.5" />
        </ControlButton>
        <ControlButton
          title={tourActive ? "Stop tour" : "Facility tour (G)"}
          active={tourActive}
          onClick={() => setTourActive(sceneRef.current?.toggleTour() ?? false)}
        >
          <Play className="w-3.5 h-3.5" />
        </ControlButton>
        <ControlButton title="Reset view" onClick={() => sceneRef.current?.resetView()}>
          <RotateCcw className="w-3.5 h-3.5" />
        </ControlButton>
      </div>

      {/* Hover tooltip */}
      {hovered && (
        <div className="absolute bottom-4 left-4 z-30 min-w-[200px] rounded-xl border border-line bg-white/90 backdrop-blur px-3.5 py-2.5 shadow-sm pointer-events-none">
          <div className="flex items-center justify-between gap-4">
            <span className="font-mono text-sm font-semibold text-ink">
              {hovered.agv.id}
            </span>
            <span
              className="rounded-full px-2 py-0.5 text-xs font-mono font-semibold text-white"
              style={{ background: agvColor(hovered.agv.status) }}
            >
              {hovered.agv.status}
            </span>
          </div>
          <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
            <div
              className="h-full rounded-full bg-emerald-400"
              style={{ width: `${Math.round(hovered.agv.battery)}%` }}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[13px] font-mono text-ink-faint">
            <span>Battery</span>
            <span>{Math.round(hovered.agv.battery)}%</span>
          </div>
          {hovered.agv.destination && (
            <div className="mt-1 flex items-center justify-between text-[13px] font-mono text-ink-faint">
              <span>Destination</span>
              <span className="text-ink-soft">{hovered.agv.destination}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
