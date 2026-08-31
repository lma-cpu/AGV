import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Activity, ChevronDown, Truck, CheckCircle2, Printer } from "lucide-react";
import { useStore } from "../../stores/useStore";
import { Card, CardLabel, CardTitle, StatusBadge, ProgressBar, CountUp, kpiTones, Skeleton, MiniStat } from "../ui/ui";
import HeroScene from "./HeroScene";
import { isChargingOrRouting } from "../../helpers/battery";
import { formatUtc, formatSimClock } from "../../helpers/time";
import { eventTargetView, focusEventTarget } from "../../helpers/events";
import { activeCount, agvsOnly, cranesOnly } from "../../helpers/fleet";
import type { LogEvent } from "../../types";

/* ------------------------------------------------------------------ */
/* Floating KPI HUD strip over the hero                                 */
/* ------------------------------------------------------------------ */
function KpiStat({
  label,
  value,
  icon,
  onClick,
  tone = "default",
}: {
  label: string;
  value: React.ReactNode;
  icon: React.ReactNode;
  onClick?: () => void;
  tone?: "default" | "accent" | "blue" | "amber" | "red" | "green";
}) {
  const inner = (
    <>
      <span className={`p-1.5 rounded-lg ${kpiTones[tone]}`}>{icon}</span>
      {/* Same anatomy as <Stat/>: label above, number below — the HUD used to
          invert the order and read as a different design language. */}
      <span className="text-left min-w-0">
        <span className="block text-[11px] font-mono uppercase tracking-[0.08em] text-ink-faint whitespace-nowrap truncate">{label}</span>
        <span className="block mt-px text-base font-dot text-ink leading-tight tabular-nums">{value}</span>
      </span>
    </>
  );
  // Inert stats render as div — a button with no action is a focus trap.
  if (!onClick) {
    return (
      <div className="flex items-center gap-2 px-2 sm:px-2.5 py-1 rounded-xl cursor-default">
        {inner}
      </div>
    );
  }
  return (
    <button
      onClick={onClick}
      className={`flex items-center gap-2 px-2 sm:px-2.5 py-1 rounded-xl transition-colors cursor-pointer hover:bg-white/70`}
    >
      {inner}
    </button>
  );
}

function KpiDivider() {
  return <div className="w-px h-7 bg-slate-200/80 shrink-0" />;
}

/* ------------------------------------------------------------------ */
/* Shift report (print) — task fulfillment + container ledger           */
/* ------------------------------------------------------------------ */
interface TaskReport {
  pending: number;
  active: number;
  completed: number;
  total: number;
  completionRate: number;
  /** Sim-time window applied to completions/durations; null = whole run. */
  windowS: number | null;
  completedInWindow: number;
  avgMinutes: number | null;
}

interface ContainerReport {
  picked: number;
  dropped: number;
  entered: number;
  exited: number;
  imports: number;
  exports: number;
  inTransit: number;
  outbound: number;
  stock: Record<string, number>;
  totalStock: number;
  throughput: Record<string, number>;
}

const AREA_LABELS: { key: string; label: string }[] = [
  { key: "qc", label: "QC" },
  { key: "block", label: "Block" },
  { key: "yard", label: "Yard" },
  { key: "gate", label: "Gate" },
];

/* Sim-time windows. Task timestamps are simulation seconds, so these
   compare against the sim clock — wall-clock windows break when speed ≠ 1. */
const WINDOWS: { key: string; label: string; long: string; seconds: number | null }[] = [
  { key: "30m", label: "30m", long: "last 30m", seconds: 1800 },
  { key: "1h", label: "1h", long: "last 1h", seconds: 3600 },
  { key: "all", label: "All", long: "whole run", seconds: null },
];

const nowISO = () => new Date().toISOString().slice(0, 19).replace("T", " ");

function fmtDur(s: number): string {
  if (!s) return "—";
  if (s < 60) return `${s.toFixed(0)}s`;
  if (s < 3600) return `${(s / 60).toFixed(1)}m`;
  return `${(s / 3600).toFixed(2)}h`;
}

/* ------------------------------------------------------------------ */
/* Event Stream grouping                                                */
/* ------------------------------------------------------------------ */
interface EventGroup {
  key: string;
  events: LogEvent[];
  agvIds: Set<string>;
  lastTimestamp: number;
}

function normalizeKey(msg: string): string {
  return msg
    .replace(/AGV-\d+/gi, "AGV-X")
    .replace(/\b\d+(\.\d+)?%/g, "N%")
    .replace(/\b\d+\b/g, "N");
}

function groupEvents(events: LogEvent[], windowS = 60): EventGroup[] {
  const sorted = [...events].sort((a, b) => a.timestamp - b.timestamp);
  const groups: EventGroup[] = [];
  const index = new Map<string, EventGroup>();
  for (const ev of sorted) {
    const key = `${ev.type}:${normalizeKey(ev.message)}`;
    const g = index.get(key);
    if (g && ev.timestamp - g.lastTimestamp <= windowS) {
      g.events.push(ev);
      g.lastTimestamp = ev.timestamp;
      if (ev.agv_id) g.agvIds.add(ev.agv_id);
    } else {
      const ng = { key, events: [ev], agvIds: new Set(ev.agv_id ? [ev.agv_id] : []), lastTimestamp: ev.timestamp };
      index.set(key, ng);
      groups.push(ng);
    }
  }
  return groups;
}

function summarizeGroup(g: EventGroup): { title: string; sub?: string } {
  const latest = g.events[g.events.length - 1];
  const agvs = [...g.agvIds];
  const count = g.events.length;
  if (latest.type === "low_battery" && agvs.length > 1) {
    const m = latest.message.match(/below ([\d.]+)%/);
    const threshold = m ? m[1] : "";
    return {
      title: `${agvs.length} AGVs below ${threshold}% battery threshold`,
      sub: agvs.join(", "),
    };
  }
  if (count > 1) {
    return { title: latest.message, sub: agvs.length > 1 ? `AGVs: ${agvs.join(", ")}` : `repeated ${count} times` };
  }
  return { title: latest.message };
}

/* ------------------------------------------------------------------ */
/* Dashboard view                                                      */
/* ------------------------------------------------------------------ */
export default function DashboardView() {
  const { graph, fleet, events, tasks, selectedAgvId, selectAgv, selectedCraneId, selectCrane, kpis, inventory, containerState, simTime, activeSpec, engineVersion } = useStore();

  // Shift report state — window selector + printable snapshot (same sheet the
  // old Reports page produced, now owned by the two cards it summarizes).
  const [winKey, setWinKey] = useState("all");
  const [generatedAt, setGeneratedAt] = useState(nowISO);
  const [printSheet, setPrintSheet] = useState<{
    tasks: TaskReport;
    containers: ContainerReport;
    scenarioName: string;
    engineVersion: string;
    simDuration: number;
    generatedAt: string;
    winLong: string;
  } | null>(null);

  useEffect(() => {
    if (!printSheet) return;
    // Give the browser a beat to commit the sheet's styles before the dialog
    // opens — a single rAF raced the first paint in some engines.
    const timer = setTimeout(() => window.print(), 60);
    const after = () => setPrintSheet(null);
    window.addEventListener("afterprint", after);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("afterprint", after);
    };
  }, [printSheet]);

  const openPrintSheet = () => {
    const stamp = nowISO();
    setGeneratedAt(stamp);
    setPrintSheet({
      tasks: taskReport,
      containers,
      scenarioName: activeSpec?.name ?? "Live scenario",
      engineVersion,
      simDuration: simTime,
      generatedAt: stamp,
      winLong: win.long,
    });
  };

  // First WS push hasn't landed yet — render skeletons instead of zeros that
  // snap to real values a moment later.
  const dataReady = fleet.length > 0 && graph.nodes.length > 0;

  const metrics = useMemo(() => {
    const fleetAgvs = agvsOnly(fleet);
    const active = activeCount(fleetAgvs);
    const charging = fleetAgvs.filter((a) => isChargingOrRouting(a) || a.is_charging).length;
    const idle = fleetAgvs.filter((a) => a.status === "idle").length;
    const maintenance = fleetAgvs.filter((a) => a.status === "maintenance").length;
    const disabled = fleetAgvs.filter((a) => a.status === "disabled").length;
    const critical = events.filter((e) => e.severity === "critical").length;
    const chargingStations = graph.nodes.filter((n) => n.type === "charging").length;
    // Same definition as the per-station tiles below: a station is occupied
    // when an AGV is charging there OR is routed/towed toward it.
    const stationsOccupied = new Set(
      fleetAgvs
        .filter((a) => (a.charging_state !== "not_charging" || a.is_charging) && a.charging_station_destination)
        .map((a) => a.charging_station_destination)
    ).size;
    return {
      agvCount: fleetAgvs.length,
      craneCount: cranesOnly(fleet).length,
      active,
      charging,
      idle,
      maintenance,
      disabled,
      critical,
      chargingStations,
      stationsOccupied,
    };
  }, [fleet, events, graph]);

  // Per-block container stock + area occupancy + directed import/export
  // throughput. Derives from the backend's new discrete container ledger
  // (container_state) so the card reflects real port workload.
  const containerStats = useMemo(() => {
    const tp = containerState?.throughput ?? {};
    const areas = containerState?.areas ?? {};
    const counters = containerState?.counters ?? {};
    const nodes: Record<string, { net: number }> = {};
    for (const letter of ["a", "b", "c", "d", "e", "f"] as const) {
      nodes[`${letter}-entry`] = { net: inventory[`${letter}-entry`] ?? 0 };
    }
    return {
      nodes,
      areas: {
        qc: areas.qc ?? 0,
        block: areas.block ?? 0,
        yard: areas.yard ?? 0,
        gate: areas.gate ?? 0,
        inTransit: containerState?.in_transit ?? 0,
      },
      flows: {
        importsHandled: counters.imports_handled ?? 0,
        exportsHandled: counters.exports_handled ?? 0,
        picked: kpis?.containers_picked ?? 0,
        dropped: kpis?.containers_dropped ?? 0,
        exited: counters.exited ?? 0,
      },
      routes: {
        qc_to_block: tp["qc->block"] ?? 0,
        block_to_gate: tp["block->gate"] ?? 0,
        gate_to_block: tp["gate->block"] ?? 0,
        block_to_qc: tp["block->qc"] ?? 0,
        to_yard: (tp["qc->yard"] ?? 0) + (tp["gate->yard"] ?? 0) + (tp["block->yard"] ?? 0),
        from_yard: (tp["yard->block"] ?? 0) + (tp["yard->qc"] ?? 0) + (tp["yard->gate"] ?? 0),
      },
    };
  }, [inventory, containerState, kpis]);

  const win = WINDOWS.find((w) => w.key === winKey) ?? WINDOWS[2];

  const taskReport = useMemo<TaskReport>(() => {
    const total = tasks.pending.length + tasks.active.length + tasks.completed.length;
    const completionRate = total ? Math.round((tasks.completed.length / total) * 100) : 0;
    const now = simTime;
    const w = WINDOWS.find((x) => x.key === winKey)?.seconds ?? null;
    const inWindow = (ts: number) => ts > 0 && (w === null || now - ts <= w);
    const completedInWindow = tasks.completed.filter((t) => inWindow(t.completed_at || 0));
    const durations = completedInWindow
      .filter((t) => t.created_at)
      .map((t) => (t.completed_at! - t.created_at) / 60);
    const avgMinutes = durations.length ? durations.reduce((s, d) => s + d, 0) / durations.length : null;
    return {
      pending: tasks.pending.length,
      active: tasks.active.length,
      completed: tasks.completed.length,
      total,
      completionRate,
      windowS: w,
      completedInWindow: completedInWindow.length,
      avgMinutes,
    };
  }, [tasks, simTime, winKey]);

  // Cumulative container ledger — feeds the printable Containers table.
  const containers = useMemo(() => {
    const cs = containerState;
    const counters = cs?.counters ?? {};
    const totalStock = Object.values(inventory).reduce((s, n) => s + n, 0);
    const areas = cs?.areas ?? {};
    const hasAreas = Object.keys(areas).length > 0;
    return {
      picked: kpis?.containers_picked ?? 0,
      dropped: kpis?.containers_dropped ?? 0,
      entered: counters.entered ?? 0,
      exited: counters.exited ?? 0,
      imports: counters.imports_handled ?? 0,
      exports: counters.exports_handled ?? 0,
      inTransit: cs?.in_transit ?? 0,
      outbound: cs?.outbound ?? 0,
      stock: hasAreas ? areas : { qc: cs?.stock?.qc ?? 0, block: cs?.stock?.block ?? 0, yard: cs?.stock?.yard ?? 0, gate: cs?.stock?.gate ?? 0 },
      totalStock,
      throughput: cs?.throughput ?? {},
    };
  }, [containerState, inventory, kpis]);

  // Schedule health: backlog vs. the realised moves/hour. Verdict is the
  // ETC to clear the current pending queue, bucketed into on-track / at-risk /
  // behind (clear when there is nothing left to do).
  const schedule = useMemo(() => {
    const backlog = tasks.pending.length;
    const movesPerHour = kpis?.moves_per_hour ?? 0;
    const etcS = movesPerHour > 0 ? (backlog / movesPerHour) * 3600 : null;
    let verdict: "clear" | "on_track" | "at_risk" | "behind";
    if (backlog === 0) verdict = "clear";
    else if (etcS == null) verdict = "at_risk";
    else if (etcS > 900) verdict = "behind";
    else if (etcS > 300) verdict = "at_risk";
    else verdict = "on_track";
    return { verdict, backlog, moves_per_hour: Math.round(movesPerHour), etc_s: etcS };
  }, [tasks.pending.length, kpis?.moves_per_hour]);

  const recentEvents = useMemo(
    () => events.slice().sort((a, b) => b.timestamp - a.timestamp).slice(0, 40),
    [events]
  );

  const groupedRecent = useMemo(
    () => groupEvents(recentEvents).sort((a, b) => b.lastTimestamp - a.lastTimestamp).slice(0, 7),
    [recentEvents]
  );

  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [kpiCollapsed, setKpiCollapsed] = useState(false);
  const toggleGroup = (key: string) =>
    setExpanded((s) => {
      const n = new Set(s);
      if (n.has(key)) n.delete(key);
      else n.add(key);
      return n;
    });

  // Utilization is meaningful even at 0% — hiding the KPI reads as a glitch.
  const utilization = metrics.agvCount > 0 ? Math.round((metrics.active / metrics.agvCount) * 100) : 0;

  return (
    <div className="pb-8 flex flex-col gap-5">
      {/* ------------------------------- HERO ------------------------------- */}
      <section
        className="relative w-full overflow-hidden"
        style={{ height: "100dvh", minHeight: 420 }}
      >
        <div className="w-full h-full">
          <HeroScene />
        </div>

        {/* Floating KPI HUD strip */}
        {dataReady && (
        <div className="absolute top-[88px] sm:top-24 left-1/2 -translate-x-1/2 z-20">
          <AnimatePresence initial={false}>
            {!kpiCollapsed ? (
              <motion.div
                key="kpi-open"
                initial={{ opacity: 0, y: -12, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -12, scale: 0.98 }}
                transition={{ duration: 0.25 }}
                className="glass-chip flex items-center gap-0.5 px-1.5 py-1 sm:px-2 rounded-xl border border-line bg-white dark:bg-[var(--color-card)]"
              >
                <KpiStat
                  label="Active"
                  value={<><CountUp to={metrics.active} /> <span className="text-[13px] font-mono text-ink-faint">/ {metrics.agvCount}</span></>}
                  icon={<Truck className="w-3.5 h-3.5" />}
                  tone="accent"
                />
                <KpiDivider />
                <KpiStat
                  label="Util"
                  value={<CountUp to={utilization} suffix="%" />}
                  icon={<Activity className="w-3.5 h-3.5" />}
                  tone="blue"
                />
                <button
                  onClick={() => setKpiCollapsed(true)}
                  title="Hide KPI bar"
                  aria-label="Hide KPI bar"
                  className="ml-0.5 p-1.5 rounded-lg text-ink-faint hover:bg-white/70 hover:text-ink transition-colors"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            ) : (
              <motion.button
                key="kpi-closed"
                initial={{ opacity: 0, scale: 0.9 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.9 }}
                onClick={() => setKpiCollapsed(false)}
                title="Show KPI bar"
                aria-label="Show KPI bar"
                className="glass-chip flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border border-line bg-white dark:bg-[var(--color-card)] text-xs font-mono text-ink-soft hover:text-ink transition-colors"
              >
                <ChevronDown className="w-3.5 h-3.5 rotate-180" /> KPI
              </motion.button>
            )}
          </AnimatePresence>
        </div>
        )}

        {/* Bottom hero chip: selection state */}
        {selectedAgvId && (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2">
            <motion.button
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              onClick={() => selectAgv(null)}
              className="chip !px-3 !py-1.5 text-[13px] font-medium text-accent-strong"
            >
              Clear AGV selection
            </motion.button>
          </div>
        )}
        {selectedCraneId && (
          <div className="absolute bottom-16 left-1/2 -translate-x-1/2">
            <motion.button
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              onClick={() => selectCrane(null)}
              className="chip !px-3 !py-1.5 text-[13px] font-medium text-accent-strong"
            >
              Clear crane selection
            </motion.button>
          </div>
        )}
      </section>

      {/* ---------------------------- LOWER GRID ---------------------------- */}
      <div className="w-[min(1240px,100%-2rem)] mx-auto">
        {dataReady ? (
        <section className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-12 gap-5">
        {/* Container Flow */}
        <Card className="xl:col-span-6 col-span-2 md:col-span-4">
          <div className="flex items-center justify-between">
            <div>
              <CardLabel>Container Workload</CardLabel>
              <CardTitle className="mt-1 flex items-center gap-2">
                Import / Export flow
                {schedule && (
                  <StatusBadge
                    label={schedule.verdict.replace("_", " ")}
                    tone={
                      schedule.verdict === "clear" || schedule.verdict === "on_track"
                        ? "green"
                        : schedule.verdict === "at_risk"
                        ? "amber"
                        : schedule.verdict === "behind"
                        ? "red"
                        : "blue"
                    }
                  />
                )}
              </CardTitle>
            </div>
            <button
              onClick={openPrintSheet}
              title="Print / save this card as PDF"
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-accent text-white text-xs font-medium hover:brightness-110 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 shadow-sm shrink-0"
            >
              <Printer className="w-3.5 h-3.5" /> Print
            </button>
          </div>
          <p className="mt-0.5 text-[11px] font-mono text-ink-faint">Area occupancy · import/export handled · directed lanes</p>

          {/* Area occupancy */}
          <div className="mt-4 grid grid-cols-4 gap-2">
            {[
              { label: "QC", v: containerStats.areas.qc },
              { label: "Blocks", v: containerStats.areas.block },
              { label: "Yard", v: containerStats.areas.yard },
              { label: "Gate", v: containerStats.areas.gate },
            ].map((a) => (
              <div key={a.label} className="rounded-lg border border-line bg-slate-50/60 py-2 text-center">
                <div className="text-lg font-dot text-ink">{a.v}</div>
                <div className="text-[11px] font-mono text-ink-faint">{a.label}</div>
              </div>
            ))}
          </div>
          <div className="mt-2 grid grid-cols-6 gap-2">
            {[
              { label: "Import handled", v: containerStats.flows.importsHandled },
              { label: "Export handled", v: containerStats.flows.exportsHandled },
              { label: "Picked up", v: containerStats.flows.picked },
              { label: "Dropped off", v: containerStats.flows.dropped },
              { label: "In transit", v: containerStats.areas.inTransit },
              { label: "Exited", v: containerStats.flows.exited },
            ].map((s) => (
              <div key={s.label} className="rounded-lg bg-slate-100/70 py-1.5 text-center">
                <div className="text-sm font-bold text-ink">{s.v}</div>
                <div className="text-[8px] font-mono text-ink-faint">{s.label}</div>
              </div>
            ))}
          </div>

          {/* Per-block stock */}
          <div className="mt-3 grid grid-cols-6 gap-1.5">
            {(["a","b","c","d","e","f"] as const).map((letter) => {
              const entry = `${letter}-entry`;
              const count = containerStats?.nodes?.[entry]?.net ?? inventory[entry] ?? 0;
              return (
                <div key={entry} className="rounded-lg border border-line bg-slate-50/60 py-1.5 text-center">
                  <div className="text-sm font-bold text-ink">{count}</div>
                  <div className="text-[8px] font-mono text-ink-faint">{letter.toUpperCase()}</div>
                </div>
              );
            })}
          </div>

          <div className="mt-3 grid grid-cols-3 gap-2">
            <RoutePill label="Import QC→Block" value={containerStats.routes.qc_to_block} />
            <RoutePill label="Export Gate→Block" value={containerStats.routes.gate_to_block} />
            <RoutePill label="Import Block→Gate" value={containerStats.routes.block_to_gate} />
            <RoutePill label="Export Block→QC" value={containerStats.routes.block_to_qc} />
            <RoutePill label="→ Yard" value={containerStats.routes.to_yard} />
            <RoutePill label="Yard →" value={containerStats.routes.from_yard} />
          </div>
        </Card>

        {/* Shift report · Tasks completed */}
        <Card className="xl:col-span-6 col-span-2 md:col-span-4">
          <div className="flex items-start justify-between gap-3">
            <span className="flex w-9 h-9 items-center justify-center rounded-xl bg-accent/15 text-accent-strong shrink-0 mt-0.5">
              <CheckCircle2 className="w-4 h-4" />
            </span>
            <div className="flex items-center gap-2">
              {/* Sim-time window selector — drives the task card metrics */}
              <div
                role="group"
                aria-label="Report time window"
                className="flex items-center gap-0.5 bg-slate-50/80 border border-line rounded-xl p-1"
              >
                {WINDOWS.map((w) => (
                  <button
                    key={w.key}
                    onClick={() => setWinKey(w.key)}
                    aria-pressed={winKey === w.key}
                    title={w.seconds === null ? "Whole run" : `Last ${w.label} of simulation time`}
                    className={`px-2.5 py-1 rounded-lg text-xs font-mono transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
                      winKey === w.key ? "bg-accent text-white" : "text-ink-soft hover:text-ink"
                    }`}
                  >
                    {w.label}
                  </button>
                ))}
              </div>
              <button
                onClick={openPrintSheet}
                title="Print / save this report as PDF"
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-accent text-white text-xs font-medium hover:brightness-110 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 shadow-sm"
              >
                <Printer className="w-3.5 h-3.5" /> Print
              </button>
            </div>
          </div>
          <CardTitle className="mt-3">Tasks completed</CardTitle>
          <div className="mt-1 text-[11px] font-mono text-ink-faint uppercase tracking-wide">{generatedAt}</div>
          <div className="mt-3 flex items-center gap-3">
            <div className="flex-1">
              <ProgressBar value={taskReport.completionRate} />
            </div>
            <span className="font-dot text-base font-bold text-ink">{taskReport.completionRate}%</span>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 flex-1">
            <MiniStat label="Completed (run)" value={`${taskReport.completed}`} />
            <MiniStat label={`Completed · ${win.long}`} value={`${taskReport.completedInWindow}`} />
            <MiniStat label="Pending / active" value={`${taskReport.pending} / ${taskReport.active}`} />
            <MiniStat label="Avg duration · window" value={taskReport.avgMinutes !== null ? `${taskReport.avgMinutes.toFixed(1)}m` : "—"} />
            {kpis && (
              <>
                <MiniStat label="Throughput" value={`${kpis.moves_per_hour.toFixed(1)}/hr`} />
                <MiniStat label="P95 latency" value={fmtDur(kpis.p95_task_latency_s)} />
              </>
            )}
          </div>
        </Card>

        {/* Charging Stations */}
        <Card className="xl:col-span-6 col-span-2 md:col-span-4">
          <CardLabel>Charging Stations</CardLabel>
          <CardTitle className="mt-1">{metrics.stationsOccupied}/{metrics.chargingStations} occupied</CardTitle>
          <div className="mt-6">
            <ProgressBar value={(metrics.stationsOccupied / Math.max(metrics.chargingStations, 1)) * 100} />
          </div>
          <div className="mt-3 grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {graph.nodes.filter((n) => n.type === "charging").map((s) => {
              const occupied = fleet.some((a) => a.charging_station_destination === s.id);
              return (
                <div key={s.id} className={`rounded-lg border py-2 text-center ${occupied ? "border-emerald-500/30 bg-emerald-50" : "border-line bg-slate-50/60"}`}>
                  <div className={`mx-auto w-1.5 h-1.5 rounded-full ${occupied ? "bg-emerald-400" : "bg-slate-300"}`} />
                  <div className="mt-1 text-[11px] font-mono text-ink-soft truncate px-1">{s.id}</div>
                  <div className={`text-[11px] font-mono ${occupied ? "text-emerald-600" : "text-ink-faint"}`}>{occupied ? "busy" : "free"}</div>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Live Activity */}
        <Card className="xl:col-span-6 col-span-2 md:col-span-4 scroll-mt-24" hover={false} id="event-stream">
          <div className="flex items-center justify-between">
            <CardTitle>Event Stream</CardTitle>
            <span className="flex items-center gap-1.5 text-xs font-mono text-emerald-600">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> live
            </span>
          </div>
          <div className="mt-3 space-y-1.5 max-h-[240px] overflow-y-auto soft-scroll pr-1">
            {groupedRecent.length === 0 && (
              <div className="text-[13px] font-mono text-ink-faint py-6 text-center">Waiting for events…</div>
            )}
            <AnimatePresence initial={false}>
              {groupedRecent.map((g) => {
                const latest = g.events[g.events.length - 1];
                const s = summarizeGroup(g);
                const open = expanded.has(g.key);
                const multi = g.events.length > 1;
                const target = eventTargetView(latest);
                return (
                  <motion.div
                    key={g.key}
                    initial={{ opacity: 0, x: -8 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.3 }}
                    className="rounded-xl border border-line bg-slate-50/50 overflow-hidden"
                  >
                    <button
                      onClick={() => (multi ? toggleGroup(g.key) : focusEventTarget(latest))}
                      className={`w-full flex items-start gap-2.5 px-3 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50 ${
                        multi
                          ? "cursor-pointer hover:bg-slate-100/70"
                          : target
                            ? "cursor-pointer hover:bg-accent-soft/60"
                            : "cursor-default"
                      }`}
                    >
                      <span className="mt-0.5">{severityDot(latest.severity)}</span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[11px] font-mono text-ink-faint">{formatUtc(latest.timestamp)}</span>
                          {latest.agv_id && <span className="text-[11px] font-mono text-accent-strong">{latest.agv_id}</span>}
                          {latest.severity !== "info" && (
                            <StatusBadge label={latest.severity} tone={latest.severity === "critical" ? "red" : "amber"} />
                          )}
                          {multi && (
                            <span className="ml-auto text-[11px] font-mono text-ink-faint">
                              {g.agvIds.size > 1 ? `${g.agvIds.size} AGVs` : `${g.events.length}×`}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[13px] text-ink leading-snug">{s.title}</div>
                        {s.sub && <div className="mt-0.5 text-xs font-mono text-ink-faint">{s.sub}</div>}
                      </div>
                      {multi && (
                        <ChevronDown className={`w-3.5 h-3.5 mt-1 shrink-0 text-ink-faint transition-transform ${open ? "rotate-180" : ""}`} />
                      )}
                    </button>
                    <AnimatePresence initial={false}>
                      {open && (
                        <motion.div
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: "auto", opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.25 }}
                          className="overflow-hidden"
                        >
                          <div className="pl-7 pr-3 pb-2 space-y-1 border-t border-line">
                            {g.events.map((e) => (
                              <div key={e.id} className="flex items-start gap-2 text-xs font-mono text-ink-soft pt-1.5">
                                <span className="text-ink-faint shrink-0">{formatUtc(e.timestamp)}</span>
                                {e.agv_id && <span className="text-accent-strong shrink-0">{e.agv_id}</span>}
                                <span className="leading-snug">{e.message}</span>
                              </div>
                            ))}
                          </div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        </Card>
        </section>
        ) : (
          <LowerGridSkeleton />
        )}
      </div>

      {/* Print-only sheet — hidden on screen; the @media print rules in
          index.css hide the app and show only this. */}
      {printSheet && (
        <div className="print-sheet">
          <header className="flex items-end justify-between border-b-[3px] border-[var(--color-navy)] pb-3">
            <div>
              <div className="text-xs font-mono uppercase tracking-[0.2em] text-[var(--color-accent)]">
                HarborFlow · Operations Report
              </div>
              <h1 className="mt-1 text-xl font-bold text-[var(--color-ink)]">
                Operations report · {printSheet.winLong}
              </h1>
            </div>
            <span className="w-8 h-8 rounded-lg bg-[var(--color-navy)] text-white flex items-center justify-center font-bold text-sm">
              HF
            </span>
          </header>
          <div className="mt-2 text-[13px] font-mono text-neutral-600">
            {printSheet.scenarioName} · engine {printSheet.engineVersion || "—"} · sim duration{" "}
            {formatSimClock(printSheet.simDuration)} · generated {printSheet.generatedAt}
          </div>

          {/* ---- Task fulfillment ---- */}
          <div className="mt-6 text-xs font-mono uppercase tracking-[0.14em] text-[var(--color-accent)]">
            Tasks completed
          </div>
          <table className="mt-1 w-full border-collapse text-[13px]">
            <thead>
              <tr>
                {["Total", "Pending", "Active", "Completed (run)", "Completed in window", "Completion", "Avg duration"].map((h) => (
                  <th key={h} className="border border-neutral-300 bg-[var(--color-accent-soft)] text-[var(--color-ink)] px-2 py-1 text-left">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.tasks.total}</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.tasks.pending}</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.tasks.active}</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.tasks.completed}</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.tasks.completedInWindow}</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.tasks.completionRate}%</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">
                  {printSheet.tasks.avgMinutes !== null ? `${printSheet.tasks.avgMinutes.toFixed(1)}m` : "—"}
                </td>
              </tr>
            </tbody>
          </table>

          {/* ---- Containers ---- */}
          <div className="mt-6 text-xs font-mono uppercase tracking-[0.14em] text-[var(--color-accent)]">
            Containers
          </div>
          <table className="mt-1 w-full border-collapse text-[13px]">
            <thead>
              <tr>
                {[
                  "In port",
                  "In transit",
                  "Outbound",
                  "Picked up",
                  "Dropped off",
                  "Entered",
                  "Exited",
                  "Imports handled",
                  "Exports handled",
                ].map((h) => (
                  <th key={h} className="border border-neutral-300 bg-[var(--color-accent-soft)] text-[var(--color-ink)] px-2 py-1 text-left">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.containers.totalStock}</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.containers.inTransit}</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.containers.outbound}</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.containers.picked}</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.containers.dropped}</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.containers.entered}</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.containers.exited}</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.containers.imports}</td>
                <td className="border border-neutral-300 px-2 py-1 tabular-nums">{printSheet.containers.exports}</td>
              </tr>
            </tbody>
          </table>

          {Object.keys(printSheet.containers.throughput).length > 0 && (
            <>
              <div className="mt-6 text-xs font-mono uppercase tracking-[0.14em] text-[var(--color-accent)]">
                Stock by area / throughput
              </div>
              <table className="mt-1 w-full border-collapse text-[13px]">
                <thead>
                  <tr>
                    <th className="border border-neutral-300 bg-[var(--color-accent-soft)] text-[var(--color-ink)] px-2 py-1 text-left">Area</th>
                    {AREA_LABELS.map((a) => (
                      <th key={a.key} className="border border-neutral-300 bg-[var(--color-accent-soft)] text-[var(--color-ink)] px-2 py-1 text-left">{a.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="border border-neutral-300 px-2 py-1">Stock</td>
                    {AREA_LABELS.map((a) => (
                      <td key={a.key} className="border border-neutral-300 px-2 py-1 tabular-nums">
                        {printSheet.containers.stock[a.key] ?? 0}
                      </td>
                    ))}
                  </tr>
                </tbody>
              </table>
              <div className="mt-3 text-xs font-mono uppercase tracking-[0.14em] text-[var(--color-accent)]">
                Directed moves (from → to: count)
              </div>
              <div className="mt-1 text-[13px] font-mono text-neutral-700">
                {Object.entries(printSheet.containers.throughput)
                  .sort((a, b) => b[1] - a[1])
                  .map(([route, count]) => `${route.replace("->", " → ")}: ${count}`)
                  .join("  ·  ")}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/* Mirrors the lower grid's layout so the swap to real cards doesn't jump. */
function LowerGridSkeleton() {
  return (
    <section className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-12 gap-5">
      {[0, 1].map((i) => (
        <Card key={i} className="xl:col-span-6 col-span-2" hover={false}>
          <Skeleton className="h-2.5 w-20" />
          <Skeleton className="mt-2 h-5 w-36" />
          <Skeleton className="mt-6 h-[92px] w-full" />
          <div className="mt-3 space-y-1.5">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        </Card>
      ))}
      {[0, 1, 2].map((i) => (
        <Card key={`p${i}`} className="xl:col-span-4 col-span-2" hover={false}>
          <Skeleton className="h-2.5 w-16" />
          <Skeleton className="mt-2 h-5 w-28" />
          <div className="mt-4 space-y-2">
            {[0, 1, 2].map((j) => (
              <Skeleton key={j} className="h-9 w-full" />
            ))}
          </div>
        </Card>
      ))}
    </section>
  );
}

function severityDot(severity: string) {
  const cls =
    severity === "critical" ? "bg-rose-500" :
    severity === "warning" ? "bg-amber-400" :
    severity === "info" ? "bg-blue-400" : "bg-emerald-400";
  return <span className={`inline-block w-1.5 h-1.5 rounded-full ${cls}`} />;
}

function RoutePill({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-lg border border-line bg-slate-50/60 px-2 py-1.5 flex items-center justify-between">
      <span className="text-xs font-mono text-ink-soft">{label}</span>
      <span className="text-base font-dot text-ink tabular-nums">{value}</span>
    </div>
  );
}
