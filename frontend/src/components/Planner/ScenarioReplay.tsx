import { useEffect, useMemo, useRef, useState } from "react";
import { Box, Loader2, MonitorPlay, Pause, Play, RotateCcw, X } from "lucide-react";
import { useStore } from "../../stores/useStore";
import PortMap from "../Map/PortMap";
import HeroScene from "../dashboard/HeroScene";
import { fetchRecording } from "../../api/planner";
import type { FleetFrame, RecordingMeta, ReplayRecording } from "../../types";

const SPEEDS = [0.5, 1, 2, 4, 8, 16];

/** Last index of `ts` whose value is <= t, or -1. */
function bisectRight(ts: number[], t: number): number {
  let lo = 0;
  let hi = ts.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (ts[mid] <= t) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans;
}

function fmtSim(s: number): string {
  const t = Math.max(0, Math.floor(s));
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const sec = t % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

/**
 * Full-screen playback of a recorded headless scenario run. Streams thin
 * snapshots into the shared replay slice; both the 2D PortMap and the 3D
 * HeroScene render it via their normal useFleetState hooks, so the overlay
 * stays in sync with the live visual language.
 */
export default function ScenarioReplay({
  meta,
  onClose,
}: {
  meta: RecordingMeta;
  onClose: () => void;
}) {
  const [recording, setRecording] = useState<ReplayRecording | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(4);
  const [t, setT] = useState(0);
  const [view2d, setView2d] = useState(true);

  const recRef = useRef<ReplayRecording | null>(null);
  const tsRef = useRef<number[]>([]);
  const appliedRef = useRef<FleetFrame | null>(null);
  const tRef = useRef(0);
  const speedRef = useRef(speed);
  const lastTsRef = useRef(0);
  const lastUiTRef = useRef(-1);

  const apply = useRef((time: number) => {
    const rec = recRef.current;
    if (!rec) return;
    let idx = bisectRight(tsRef.current, time);
    if (idx < 0) idx = 0;
    const frame = rec.frames[idx];
    if (frame && frame !== appliedRef.current) {
      appliedRef.current = frame;
      useStore.getState().setReplayFleet(frame.fleet);
    }
  });

  useEffect(() => {
    let cancelled = false;
    fetchRecording(meta)
      .then((rec) => {
        if (cancelled) return;
        recRef.current = rec;
        tsRef.current = rec.frames.map((f) => f.t);
        setRecording(rec);
        setLoading(false);
        useStore.getState().setReplayGraph(rec.graph);
        apply.current(0);
      })
      .catch((e) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      });
    return () => {
      cancelled = true;
      useStore.getState().clearReplay();
    };
  }, [meta, apply]);

  useEffect(() => {
    speedRef.current = speed;
  }, [speed]);

  useEffect(() => {
    if (!playing || !recRef.current) return;
    lastTsRef.current = performance.now();
    lastUiTRef.current = tRef.current - 0.2;
    let raf = 0;
    const loop = (ts: number) => {
      const dt = ts - lastTsRef.current;
      lastTsRef.current = ts;
      const rec = recRef.current;
      if (rec) {
        const next = Math.min(rec.sim_seconds, tRef.current + (dt / 1000) * speedRef.current);
        tRef.current = next;
        apply.current(next);
        if (next >= rec.sim_seconds) {
          setT(next);
          setPlaying(false);
          return;
        }
        if (Math.abs(next - lastUiTRef.current) >= 0.1) {
          lastUiTRef.current = next;
          setT(next);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [playing, recording, apply]);

  const handleScrub = (v: number) => {
    tRef.current = v;
    setT(v);
    appliedRef.current = null;
    apply.current(v);
  };

  const handleRestart = () => {
    appliedRef.current = null;
    handleScrub(0);
    setPlaying(true);
  };

  const pct = useMemo(() => {
    if (!recording || recording.sim_seconds <= 0) return 0;
    return Math.min(100, (t / recording.sim_seconds) * 100);
  }, [t, recording]);

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-[var(--map-bg)]">
      {/* Header */}
      <div className="flex items-center gap-3 px-3 sm:px-4 py-2.5 border-b border-line bg-white/95 dark:bg-slate-100/95 backdrop-blur shrink-0">
        <button
          onClick={onClose}
          title="Close replay"
          className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-soft hover:text-ink hover:bg-slate-100 transition-colors"
        >
          <X className="w-4 h-4" />
        </button>
        <MonitorPlay className="w-4 h-4 text-accent-strong shrink-0" />
        <div className="min-w-0">
          <div className="text-xs font-semibold text-ink truncate max-w-[30vw]">
            {recording?.name ?? "Scenario replay"}
          </div>
          <div className="text-[9px] font-mono text-ink-faint">
            {recording
              ? `${recording.frames.length} frames · ${fmtSim(recording.sim_seconds)}`
              : "loading recording…"}
          </div>
        </div>

        <div className="ml-auto flex items-center gap-1.5 sm:gap-2">
          {/* Time */}
          <span className="hidden sm:block text-[11px] font-mono text-ink-soft tabular-nums">
            {fmtSim(t)} <span className="text-ink-faint">/ {recording ? fmtSim(recording.sim_seconds) : "–"}</span>
          </span>

          {/* 2D / 3D toggle */}
          <div className="flex items-center rounded-lg border border-line overflow-hidden">
            <button
              onClick={() => setView2d(true)}
              className={`px-2 py-1.5 text-[10px] font-mono transition-colors ${view2d ? "bg-navy text-white" : "text-ink-soft hover:text-ink"}`}
            >
              2D
            </button>
            <button
              onClick={() => setView2d(false)}
              className={`px-2 py-1.5 text-[10px] font-mono transition-colors ${!view2d ? "bg-navy text-white" : "text-ink-soft hover:text-ink"}`}
            >
              <Box className="w-3 h-3 inline -mt-0.5 mr-0.5" />
              3D
            </button>
          </div>

          {/* Speed */}
          <select
            value={speed}
            onChange={(e) => setSpeed(Number(e.target.value))}
            title="Playback speed"
            className="text-[11px] font-mono bg-slate-50 border border-line rounded-lg px-1.5 py-1 focus:outline-none focus:ring-2 focus:ring-accent/30"
          >
            {SPEEDS.map((s) => (
              <option key={s} value={s}>
                {s}x
              </option>
            ))}
          </select>

          {/* Transport */}
          <div className="flex items-center gap-1">
            <button
              onClick={handleRestart}
              title="Restart"
              className="w-8 h-8 rounded-lg flex items-center justify-center text-ink-soft hover:text-ink hover:bg-slate-100 transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              onClick={() => setPlaying((p) => !p)}
              title={playing ? "Pause" : "Play"}
              className="w-9 h-9 rounded-xl bg-navy text-white flex items-center justify-center hover:opacity-90 transition-opacity"
            >
              {playing ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>

      {/* Scrub bar */}
      <div className="flex items-center gap-3 px-3 sm:px-4 py-2 border-b border-line bg-white/95 dark:bg-slate-100/95 backdrop-blur shrink-0">
        <span className="text-[9px] font-mono text-ink-faint tabular-nums w-10 text-right">
          {pct.toFixed(0)}%
        </span>
        <input
          type="range"
          min={0}
          max={recording?.sim_seconds ?? 1}
          step={0.1}
          value={t}
          onChange={(e) => handleScrub(Number(e.target.value))}
          className="flex-1 h-1 accent-[var(--color-accent)]"
          aria-label="Scrub timeline"
        />
        <span className="text-[9px] font-mono text-ink-faint tabular-nums w-10">
          {fmtSim(t)}
        </span>
      </div>

      {/* Stage */}
      <div className="flex-1 min-h-0 relative">
        {view2d ? <PortMap autoRun={false} /> : <HeroScene />}
        {error && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[var(--map-bg)]">
            <div className="text-xs font-mono text-rose-600">{error}</div>
            <button
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg bg-navy text-white text-xs font-semibold hover:opacity-90"
            >
              Close
            </button>
          </div>
        )}
        {loading && !error && (
          <div className="absolute inset-0 flex items-center justify-center bg-[var(--map-bg)]/60">
            <div className="flex items-center gap-2 text-xs font-mono text-ink-soft">
              <Loader2 className="w-4 h-4 animate-spin" /> loading replay…
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
