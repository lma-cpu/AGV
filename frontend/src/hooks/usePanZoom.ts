import { useCallback, useEffect, useRef, useState } from "react";

interface View {
  zoom: number;
  pan: { x: number; y: number };
}

interface UsePanZoomOptions {
  viewW?: number;
  viewH?: number;
  minZoom?: number;
  maxZoom?: number;
  zoomStep?: number;
  wheelStep?: number;
}

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/**
 * Shared pan/zoom controller for the 2D Yard map and the isometric Dashboard
 * hero. Pan is stored in screen pixels (matches drag deltas), zoom is a
 * multiplicative factor where 1 = "fit". Wheel zoom is anchored to the cursor:
 * the content point under the pointer stays fixed while the scale changes.
 */
export function usePanZoom(options: UsePanZoomOptions = {}) {
  const {
    viewW = 1050,
    viewH = 560,
    minZoom = 0.5,
    maxZoom = 2.5,
    zoomStep = 0.25,
    wheelStep = 0.1,
  } = options;

  const [view, setView] = useState<View>({ zoom: 1, pan: { x: 0, y: 0 } });
  const [dragging, setDragging] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const pointerIdRef = useRef<number | null>(null);
  const dragStartRef = useRef({ x: 0, y: 0 });
  const dragPanRef = useRef({ x: 0, y: 0 });
  const viewRef = useRef(view);
  viewRef.current = view;

  /** Cursor position relative to the rendered viewBox content area (letterbox-aware). */
  const cursorOffset = useCallback(
    (clientX: number, clientY: number) => {
      const r = svgRef.current?.getBoundingClientRect();
      if (!r) return null;
      const scale = Math.min(r.width / viewW, r.height / viewH);
      const originX = r.left + (r.width - viewW * scale) / 2;
      const originY = r.top + (r.height - viewH * scale) / 2;
      return { x: clientX - originX, y: clientY - originY };
    },
    [viewH, viewW]
  );

  /** Zoom by `factor` while keeping the content point under `clientX/clientY` fixed. */
  const zoomAt = useCallback(
    (factor: number, clientX: number, clientY: number) => {
      setView((prev) => {
        const nextZoom = clamp(prev.zoom * factor, minZoom, maxZoom);
        if (nextZoom === prev.zoom) return prev;
        const s = cursorOffset(clientX, clientY);
        if (!s) return { ...prev, zoom: nextZoom };
        const k = 1 - nextZoom / prev.zoom;
        return {
          zoom: nextZoom,
          pan: { x: prev.pan.x + s.x * k, y: prev.pan.y + s.y * k },
        };
      });
    },
    [cursorOffset, maxZoom, minZoom]
  );

  const zoomIn = useCallback(() => {
    const r = svgRef.current?.getBoundingClientRect();
    if (r) zoomAt(1 + zoomStep, r.left + r.width / 2, r.top + r.height / 2);
  }, [zoomAt, zoomStep]);

  const zoomOut = useCallback(() => {
    const r = svgRef.current?.getBoundingClientRect();
    if (r) zoomAt(1 / (1 + zoomStep), r.left + r.width / 2, r.top + r.height / 2);
  }, [zoomAt, zoomStep]);

  const fit = useCallback(() => {
    setView({ zoom: 1, pan: { x: 0, y: 0 } });
  }, []);

  // Wheel zoom must be a native non-passive listener: React attaches wheel
  // handlers as passive at the root, so e.preventDefault() in an onWheel prop
  // is silently ignored and the page scrolls while zooming.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const handler = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY > 0 ? 1 / (1 + wheelStep) : 1 + wheelStep;
      zoomAt(factor, e.clientX, e.clientY);
    };
    svg.addEventListener("wheel", handler, { passive: false });
    return () => svg.removeEventListener("wheel", handler);
  }, [wheelStep, zoomAt]);

  const onPointerDown = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return;
    const target = e.target as Element;
    if (target.closest("[data-no-pan='true']")) return;
    e.preventDefault();
    pointerIdRef.current = e.pointerId;
    svgRef.current?.setPointerCapture(e.pointerId);
    dragStartRef.current = { x: e.clientX, y: e.clientY };
    dragPanRef.current = viewRef.current.pan;
    setDragging(true);
  }, []);

  const onPointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!dragging) return;
      const dx = e.clientX - dragStartRef.current.x;
      const dy = e.clientY - dragStartRef.current.y;
      setView((prev) => ({
        ...prev,
        pan: { x: dragPanRef.current.x + dx, y: dragPanRef.current.y + dy },
      }));
    },
    [dragging]
  );

  const endDrag = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (pointerIdRef.current === e.pointerId) {
      pointerIdRef.current = null;
      setDragging(false);
    }
  }, []);

  const onPointerUp = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (pointerIdRef.current === e.pointerId) {
        svgRef.current?.releasePointerCapture(e.pointerId);
        endDrag(e);
      }
    },
    [endDrag]
  );

  return {
    svgRef,
    zoom: view.zoom,
    pan: view.pan,
    dragging,
    zoomPct: Math.round(view.zoom * 100),
    transform: `translate(${view.pan.x}, ${view.pan.y}) scale(${view.zoom})`,
    zoomIn,
    zoomOut,
    fit,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel: endDrag,
    onPointerLeave: endDrag,
  };
}
