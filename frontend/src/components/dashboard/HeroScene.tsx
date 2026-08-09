import { useEffect, useMemo, useRef } from "react";
import { RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { useStore } from "../../stores/useStore";
import { useFleetState } from "../../hooks/useFleetState";
import { YardScene } from "./yardScene";
import type { GraphNode } from "../../types";

function ControlButton({
  onClick,
  title,
  children,
}: {
  onClick: () => void;
  title: string;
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
      className="rounded-lg border border-line px-2.5 py-1.5 text-ink-soft hover:text-accent-strong hover:border-[var(--color-accent)] transition-colors"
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
  const dark = useStore((s) => s.dark);
  const fleetState = useFleetState();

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
    sceneRef.current?.setSelection(selectedAgvId);
  }, [selectedAgvId]);

  useEffect(() => {
    sceneRef.current?.setTheme(dark);
  }, [dark]);

  return (
    <div className="relative w-full h-full">
      <div ref={containerRef} className="w-full h-full" />

      {/* Camera controls */}
      <div className="absolute bottom-4 right-4 z-30 flex items-center gap-1.5 rounded-xl border border-line bg-white/90 backdrop-blur px-2 py-1.5 shadow-sm">
        <ControlButton title="Zoom in" onClick={() => sceneRef.current?.zoomIn()}>
          <ZoomIn className="w-3.5 h-3.5" />
        </ControlButton>
        <ControlButton title="Zoom out" onClick={() => sceneRef.current?.zoomOut()}>
          <ZoomOut className="w-3.5 h-3.5" />
        </ControlButton>
        <span className="w-px h-5 bg-slate-200/80" />
        <ControlButton title="Reset view" onClick={() => sceneRef.current?.resetView()}>
          <RotateCcw className="w-3.5 h-3.5" />
        </ControlButton>
      </div>

      {/* Orbit hint */}
      <div className="absolute top-3 right-4 z-20 hidden md:flex items-center gap-1.5 rounded-full border border-line bg-white/75 backdrop-blur px-3 py-1 text-[10px] font-mono text-ink-faint pointer-events-none">
        <span>Drag orbit</span>
        <span className="text-ink-faint/50">·</span>
        <span>Scroll zoom</span>
        <span className="text-ink-faint/50">·</span>
        <span>Right-drag pan</span>
      </div>
    </div>
  );
}
