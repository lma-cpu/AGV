export default function PanZoomControls({
  zoom,
  onZoomIn,
  onZoomOut,
  onFit,
  className = "",
}: {
  zoom: number;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onFit: () => void;
  className?: string;
}) {
  return (
    <div className={`absolute bottom-4 right-4 z-30 flex flex-wrap items-center gap-1.5 rounded-xl glass-hud px-2 py-1.5 shadow-sm ${className}`}>
      <button
        onClick={(e) => { e.stopPropagation(); onZoomIn(); }}
        className="rounded-lg border border-line/60 bg-slate-500/10 px-2 py-0.5 text-[10px] font-mono text-ink-soft hover:text-accent-strong hover:border-[var(--color-accent)]"
        aria-label="Zoom in"
      >+</button>
      <span className="min-w-[44px] text-center rounded-lg border border-line/60 bg-slate-500/10 px-2 py-0.5 text-[10px] font-mono text-ink-soft">
        {Math.round(zoom * 100)}%
      </span>
      <button
        onClick={(e) => { e.stopPropagation(); onZoomOut(); }}
        className="rounded-lg border border-line/60 bg-slate-500/10 px-2 py-0.5 text-[10px] font-mono text-ink-soft hover:text-accent-strong hover:border-[var(--color-accent)]"
        aria-label="Zoom out"
      >−</button>
      <button
        onClick={(e) => { e.stopPropagation(); onFit(); }}
        className="rounded-lg border border-line/60 bg-slate-500/10 px-2 py-0.5 text-[10px] font-mono text-ink-soft hover:text-accent-strong hover:border-[var(--color-accent)]"
        aria-label="Fit map"
      >Fit</button>
    </div>
  );
}
