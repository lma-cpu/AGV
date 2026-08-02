import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Boxes,
  AlertTriangle,
  Activity,
  HeartPulse,
  Truck,
  Bot,
  Timer,
  Network,
} from "lucide-react";
import { useStore } from "../../stores/useStore";
import { Card, CardLabel, CardTitle, StatusBadge, ProgressBar, CountUp } from "../ui/ui";
import { Donut, Gauge, AreaChart, Bars } from "./charts";
import HeroScene from "./HeroScene";
import { batteryColor, isChargingOrRouting } from "../../helpers/battery";

/* ------------------------------------------------------------------ */
/* Floating info card over the hero                                     */
/* ------------------------------------------------------------------ */
function HeroCard({
  label,
  icon,
  children,
  tone = "default",
  className = "",
}: {
  label: string;
  icon: React.ReactNode;
  children: React.ReactNode;
  tone?: "default" | "accent" | "blue" | "amber" | "red" | "green";
  className?: string;
}) {
  const tones: Record<string, string> = {
    default: "bg-slate-50 text-slate-500",
    accent: "bg-accent-soft text-accent-strong",
    blue: "bg-blue-50 text-blue-600",
    amber: "bg-amber-50 text-amber-600",
    red: "bg-rose-50 text-rose-600",
    green: "bg-emerald-50 text-emerald-600",
  };
  return (
    <motion.div
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: "easeOut" }}
      className={`card !p-3 pointer-events-auto w-[150px] sm:w-[168px] ${className}`}
    >
      <div className="flex items-center gap-2">
        <span className={`p-1.5 rounded-lg ${tones[tone]}`}>{icon}</span>
        <CardLabel>{label}</CardLabel>
      </div>
      <div className="mt-1.5 text-[19px] font-bold text-ink leading-none">{children}</div>
    </motion.div>
  );
}

function timeAgo(ts: number): string {
  const s = Date.now() / 1000 - ts;
  if (s < 5) return "just now";
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

/* ------------------------------------------------------------------ */
/* Dashboard view                                                      */
/* ------------------------------------------------------------------ */
export default function DashboardView() {
  const { graph, fleet, events, tasks, selectedAgvId, selectAgv } = useStore();

  /* Rolling performance history (sampled locally, frontend-only) */
  const [history, setHistory] = useState<{ speed: number; util: number }[]>([]);
  const sample = useRef(0);
  useEffect(() => {
    const t = setInterval(() => {
      sample.current += 1;
      const enRoute = fleet.filter((a) => a.status === "en_route").length;
      const util = fleet.length ? (enRoute / fleet.length) * 100 : 0;
      const speed = fleet.length ? fleet.reduce((s, a) => s + a.speed, 0) / fleet.length : 0;
      setHistory((h) => [...h.slice(-23), { speed: Math.round(speed * 10) / 10, util: Math.round(util * 10) / 10 }]);
    }, 3000);
    return () => clearInterval(t);
  }, [fleet]);

  const metrics = useMemo(() => {
    const active = fleet.filter((a) => a.status === "en_route").length;
    const charging = fleet.filter((a) => isChargingOrRouting(a) || a.is_charging).length;
    const idle = fleet.filter((a) => a.status === "idle").length;
    const maintenance = fleet.filter((a) => a.status === "maintenance").length;
    const avgBattery = fleet.length ? fleet.reduce((s, a) => s + a.battery, 0) / fleet.length : 0;
    const minBattery = fleet.length ? Math.min(...fleet.map((a) => a.battery)) : 0;
    const lowBattery = fleet.filter((a) => a.battery <= 20).length;
    const critical = events.filter((e) => e.severity === "critical").length;
    const warnings = events.filter((e) => e.severity === "warning").length;
    const chargingStations = graph.nodes.filter((n) => n.type === "charging").length;
    const stationsOccupied = fleet.filter(
      (a) => a.charging_state === "charging" && a.charging_station_destination
    ).length;
    const capacity = graph.nodes.length
      ? Math.round(((fleet.length + tasks.pending.length + tasks.active.length) / Math.max(graph.nodes.length, 1)) * 100)
      : 0;
    return {
      active,
      charging,
      idle,
      maintenance,
      avgBattery,
      minBattery,
      lowBattery,
      critical,
      warnings,
      chargingStations,
      stationsOccupied,
      capacity: Math.min(capacity, 100),
    };
  }, [fleet, events, tasks, graph]);

  const fleetBreakdown = useMemo(
    () => [
      { label: "En Route", value: metrics.active, color: "var(--color-accent)" },
      { label: "Idle", value: metrics.idle, color: "#94a3b8" },
      { label: "Charging", value: metrics.charging, color: "#34d399" },
      { label: "Maint.", value: metrics.maintenance, color: "#f43f5e" },
    ],
    [metrics]
  );

  const batteryBreakdown = useMemo(() => {
    const buckets = { high: 0, mid: 0, low: 0 };
    for (const a of fleet) {
      if (a.battery > 60) buckets.high += 1;
      else if (a.battery > 20) buckets.mid += 1;
      else buckets.low += 1;
    }
    return buckets;
  }, [fleet]);

  const taskBars = useMemo(
    () => [
      { label: "Pending", value: tasks.pending.length },
      { label: "Active", value: tasks.active.length },
      { label: "Done", value: Math.min(tasks.completed.length, 20) },
    ],
    [tasks]
  );

  const aiDecisions = useMemo(() => {
    const active = tasks.active.length;
    const pending = tasks.pending.length;
    const congestion = graph.edges.filter((e) => e.congestion > 60).length;
    const total = Math.max(graph.edges.length, 1);
    const bypass = Math.round((congestion / total) * 100);
    const health = fleet.length
      ? Math.round((fleet.reduce((s, a) => s + Math.max(0, 100 - (20 - Math.min(a.battery, 20)) * 4), 0) / fleet.length) * 10) / 10
      : 0;
    return [
      { label: "Path Optimizer", value: Math.max(0, Math.min(100, 78 - congestion * 0.4)) },
      { label: "Congestion AI", value: bypass },
      { label: "Charge Planner", value: Math.max(0, Math.min(100, 90 - metrics.lowBattery * 6)) },
      { label: "Task Scheduler", value: active + pending > 0 ? Math.round((active / (active + pending)) * 90 + 8) : 88 },
      { label: "Fleet Health", value: Math.max(0, Math.min(100, Math.round(health))) },
    ];
  }, [graph, fleet, tasks, metrics]);

  const alertEvents = useMemo(
    () => events.filter((e) => e.severity !== "info").sort((a, b) => b.timestamp - a.timestamp).slice(0, 6),
    [events]
  );

  const recentEvents = useMemo(
    () => events.slice().sort((a, b) => b.timestamp - a.timestamp).slice(0, 7),
    [events]
  );

  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8 flex flex-col gap-4">
      {/* ------------------------------- HERO ------------------------------- */}
      <section className="relative card !p-0 overflow-hidden" style={{ height: "clamp(400px, 60vh, 560px)" }}>
        <div className="absolute inset-0 bg-gradient-to-b from-sky-50/60 via-transparent to-transparent pointer-events-none" />
        <div className="w-full h-full">
          <HeroScene />
        </div>

        {/* Floating info cards */}
        <div className="absolute inset-0 pointer-events-none">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5 p-3 sm:p-4">
            <HeroCard label="Active AGVs" icon={<Truck className="w-3.5 h-3.5" />} tone="accent">
              <CountUp to={metrics.active} />{" "}
              <span className="text-[10px] font-mono text-ink-faint">/ {fleet.length}</span>
            </HeroCard>
            <HeroCard label="Capacity" icon={<Boxes className="w-3.5 h-3.5" />} tone="blue">
              <CountUp to={metrics.capacity} suffix="%" />
            </HeroCard>
            <HeroCard label="System Alerts" icon={<AlertTriangle className="w-3.5 h-3.5" />} tone={metrics.critical + metrics.warnings > 0 ? "red" : "green"}>
              <CountUp to={metrics.critical + metrics.warnings} />
            </HeroCard>
            <HeroCard label="Route Efficiency" icon={<Activity className="w-3.5 h-3.5" />} tone="blue">
              <CountUp to={fleet.length ? Math.round((metrics.active / fleet.length) * 100) : 0} suffix="%" />
            </HeroCard>
            <HeroCard label="Fleet Health" icon={<HeartPulse className="w-3.5 h-3.5" />} tone={metrics.avgBattery > 50 ? "green" : "amber"}>
              <CountUp to={Math.round(metrics.avgBattery)} suffix="%" />
            </HeroCard>
          </div>
        </div>

        {/* Bottom-left hero chip: live legend */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="absolute bottom-3 left-3 sm:left-4 card !p-2 pointer-events-none hidden sm:block"
        >
          <div className="flex items-center gap-3 text-[10px] font-mono text-ink-soft">
            <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-accent" /> En route</span>
            <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-emerald-400" /> Charging</span>
            <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-rose-500" /> Maint.</span>
            <span className="flex items-center gap-1.5"><span className="w-2 h-2 rounded-full bg-slate-300" /> Idle</span>
          </div>
        </motion.div>

        {/* Bottom-right hero chip: click hint */}
        {selectedAgvId ? (
          <motion.button
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            onClick={() => selectAgv(null)}
            className="absolute bottom-3 right-3 sm:right-4 card !py-1.5 !px-3 text-[11px] font-medium text-accent-strong"
          >
            Clear selection
          </motion.button>
        ) : (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.6 }}
            className="absolute bottom-3 right-3 sm:right-4 card !py-1.5 !px-3 text-[10px] font-mono text-ink-faint pointer-events-none hidden lg:block"
          >
            Click an AGV for details
          </motion.div>
        )}
      </section>

      {/* ---------------------------- LOWER GRID ---------------------------- */}
      <section className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-12 gap-4">
        {/* Fleet Overview */}
        <Card className="xl:col-span-3 col-span-2">
          <div className="flex items-start justify-between">
            <div>
              <CardLabel>Fleet Overview</CardLabel>
              <CardTitle className="mt-1">{fleet.length} AGVs</CardTitle>
            </div>
            <StatusBadge label={metrics.active > 0 ? "operational" : "standby"} tone={metrics.active > 0 ? "green" : "neutral"} />
          </div>
          <div className="flex items-center justify-center mt-3">
            <Donut value={metrics.active ? (metrics.active / fleet.length) * 100 : 0} size={118} stroke={12} label={`${metrics.active}`} sub="active" />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-1.5">
            {fleetBreakdown.map((b) => (
              <div key={b.label} className="flex items-center gap-1.5 text-[10px] font-mono text-ink-soft">
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: b.color }} />
                {b.label} <span className="ml-auto font-semibold text-ink">{b.value}</span>
              </div>
            ))}
          </div>
        </Card>

        {/* Task Queue */}
        <Card className="xl:col-span-3 col-span-2">
          <div className="flex items-start justify-between">
            <div>
              <CardLabel>Task Queue</CardLabel>
              <CardTitle className="mt-1">{tasks.pending.length + tasks.active.length} active queue</CardTitle>
            </div>
            <StatusBadge label={tasks.active.length > 0 ? "dispatching" : "clear"} tone="blue" />
          </div>
          <div className="mt-4">
            <Bars data={taskBars} height={92} />
          </div>
          <div className="mt-3 space-y-1.5">
            {tasks.active.slice(0, 2).map((t) => (
              <div key={t.id} className="flex items-center gap-2 text-[10px]">
                <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" />
                <span className="font-mono text-ink-soft truncate">{t.pickup_node} → {t.dropoff_node}</span>
                {t.assigned_agv && <span className="font-mono text-ink-faint ml-auto">{t.assigned_agv}</span>}
              </div>
            ))}
            {tasks.active.length === 0 && (
              <div className="text-[11px] font-mono text-ink-faint pt-1">No active tasks — fleet standing by</div>
            )}
          </div>
        </Card>

        {/* Battery Status */}
        <Card className="xl:col-span-3 col-span-2">
          <CardLabel>Battery Status</CardLabel>
          <CardTitle className="mt-1">
            <CountUp to={metrics.avgBattery} decimals={1} suffix="%" /> avg
          </CardTitle>
          <div className="mt-4">
            <Donut value={metrics.avgBattery} size={104} stroke={11} color={batteryColor(metrics.avgBattery)} sub="fleet avg" />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-1.5 text-center">
            <div className="rounded-lg bg-emerald-50 py-1.5">
              <div className="text-sm font-bold text-emerald-600">{batteryBreakdown.high}</div>
              <div className="text-[9px] font-mono text-emerald-600/70">High &gt;60</div>
            </div>
            <div className="rounded-lg bg-amber-50 py-1.5">
              <div className="text-sm font-bold text-amber-600">{batteryBreakdown.mid}</div>
              <div className="text-[9px] font-mono text-amber-600/70">Mid 20–60</div>
            </div>
            <div className="rounded-lg bg-rose-50 py-1.5">
              <div className="text-sm font-bold text-rose-600">{batteryBreakdown.low}</div>
              <div className="text-[9px] font-mono text-rose-600/70">Low &lt;20</div>
            </div>
          </div>
          {metrics.lowBattery > 0 && (
            <div className="mt-2 text-[10px] font-mono text-rose-500">{metrics.lowBattery} AGV(s) need charging</div>
          )}
        </Card>

        {/* Charging Stations */}
        <Card className="xl:col-span-3 col-span-2">
          <CardLabel>Charging Stations</CardLabel>
          <CardTitle className="mt-1">{metrics.chargingStations} stations</CardTitle>
          <div className="mt-4 flex items-center gap-4">
            <div className="flex-1">
              {metrics.stationsOccupied}/{metrics.chargingStations} occupied
              <div className="mt-1.5"><ProgressBar value={(metrics.stationsOccupied / Math.max(metrics.chargingStations, 1)) * 100} /></div>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            {graph.nodes.filter((n) => n.type === "charging").map((s) => {
              const occupied = fleet.some((a) => a.charging_station_destination === s.id);
              return (
                <div key={s.id} className={`rounded-lg border py-2 text-center ${occupied ? "border-emerald-200 bg-emerald-50" : "border-line bg-slate-50/60"}`}>
                  <div className={`mx-auto w-1.5 h-1.5 rounded-full ${occupied ? "bg-emerald-400" : "bg-slate-300"}`} />
                  <div className="mt-1 text-[9px] font-mono text-ink-soft truncate px-1">{s.id}</div>
                  <div className={`text-[9px] font-mono ${occupied ? "text-emerald-600" : "text-ink-faint"}`}>{occupied ? "busy" : "free"}</div>
                </div>
              );
            })}
          </div>
        </Card>

        {/* AI Decisions */}
        <Card className="xl:col-span-4 col-span-2">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-accent-soft text-accent-strong"><Bot className="w-3.5 h-3.5" /></span>
              <CardTitle>AI Decisions</CardTitle>
            </div>
            <StatusBadge label="live" tone="green" />
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            {aiDecisions.slice(0, 4).map((d) => (
              <div key={d.label} className="rounded-2xl bg-slate-50/70 border border-line p-3 flex flex-col items-center gap-1.5">
                <Gauge value={d.value} size={72} stroke={7} label={d.label} />
              </div>
            ))}
          </div>
        </Card>

        {/* Performance Metrics */}
        <Card className="xl:col-span-4 col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <CardLabel>Performance</CardLabel>
              <CardTitle className="mt-1">Avg. Fleet Speed</CardTitle>
            </div>
            <span className="flex items-center gap-1 text-[10px] font-mono text-ink-faint"><Timer className="w-3 h-3" /> 3s samples</span>
          </div>
          <div className="mt-3">
            <AreaChart data={history.map((h) => h.speed)} height={92} />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <div className="rounded-2xl bg-slate-50/70 border border-line px-3 py-2">
              <div className="text-[9px] font-mono uppercase tracking-wide text-ink-faint">Utilization</div>
              <div className="text-base font-bold text-ink mt-0.5">{history.length ? history[history.length - 1].util.toFixed(0) : 0}%</div>
            </div>
            <div className="rounded-2xl bg-slate-50/70 border border-line px-3 py-2">
              <div className="text-[9px] font-mono uppercase tracking-wide text-ink-faint">Avg Speed</div>
              <div className="text-base font-bold text-ink mt-0.5">{history.length ? history[history.length - 1].speed.toFixed(1) : "—"} m/s</div>
            </div>
          </div>
        </Card>

        {/* Yard Statistics */}
        <Card className="xl:col-span-4 col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <CardLabel>Yard</CardLabel>
              <CardTitle className="mt-1">Network Statistics</CardTitle>
            </div>
            <Network className="w-4 h-4 text-ink-faint" />
          </div>
          <div className="mt-4 space-y-3">
            <StatRow label="Nodes" value={graph.nodes.length} pct={100} />
            <StatRow label="Corridors" value={graph.edges.length} pct={(graph.edges.length / 50) * 100} />
            <StatRow label="Charging Stations" value={metrics.chargingStations} pct={100} />
            <StatRow label="Quay Cranes" value={graph.nodes.filter((n) => n.type === "crane").length} pct={100} />
          </div>
          <div className="mt-3 rounded-2xl bg-navy text-white px-4 py-3 flex items-center justify-between">
            <div>
              <div className="text-[9px] font-mono uppercase tracking-wide text-white/60">Current load</div>
              <div className="text-xl font-bold mt-0.5">{metrics.capacity}%</div>
            </div>
            <Boxes className="w-6 h-6 text-white/50" />
          </div>
        </Card>

        {/* Live Activity */}
        <Card className="xl:col-span-6 col-span-2" hover={false}>
          <div className="flex items-center justify-between">
            <div>
              <CardLabel>Live Activity</CardLabel>
              <CardTitle className="mt-1">Event Stream</CardTitle>
            </div>
            <span className="flex items-center gap-1.5 text-[10px] font-mono text-emerald-600">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> live
            </span>
          </div>
          <div className="mt-3 space-y-1.5 max-h-[240px] overflow-y-auto soft-scroll pr-1">
            {recentEvents.length === 0 && (
              <div className="text-[11px] font-mono text-ink-faint py-6 text-center">Waiting for events…</div>
            )}
            <AnimatePresence initial={false}>
              {recentEvents.map((ev) => (
                <motion.div
                  key={ev.id}
                  initial={{ opacity: 0, x: -8 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.3 }}
                  className="flex items-start gap-2.5 rounded-xl border border-line bg-slate-50/50 px-3 py-2"
                >
                  <span className="mt-0.5">{severityDot(ev.severity)}</span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[9px] font-mono text-ink-faint">{formatTime(ev.timestamp)}</span>
                      {ev.agv_id && <span className="text-[9px] font-mono text-accent-strong">{ev.agv_id}</span>}
                      {ev.severity !== "info" && (
                        <StatusBadge label={ev.severity} tone={ev.severity === "critical" ? "red" : "amber"} />
                      )}
                    </div>
                    <div className="mt-0.5 text-[11px] text-ink leading-snug">{ev.message}</div>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        </Card>

        {/* Alerts */}
        <Card className="xl:col-span-6 col-span-2" hover={false}>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-rose-50 text-rose-500"><AlertTriangle className="w-3.5 h-3.5" /></span>
              <CardTitle>Alerts</CardTitle>
            </div>
            <StatusBadge label={`${metrics.critical + metrics.warnings} open`} tone={metrics.critical + metrics.warnings > 0 ? "red" : "green"} />
          </div>
          <div className="mt-3 space-y-1.5 max-h-[240px] overflow-y-auto soft-scroll pr-1">
            {alertEvents.length === 0 && (
              <div className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-[11px] font-mono text-ink-faint">
                No warnings or critical alerts
              </div>
            )}
            {alertEvents.map((ev) => (
              <div key={ev.id} className="flex items-start gap-2.5 rounded-xl border border-line bg-slate-50/50 px-3 py-2">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-500" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[9px] font-mono text-ink-faint">{formatTime(ev.timestamp)}</span>
                    {ev.agv_id && <span className="text-[9px] font-mono text-accent-strong">{ev.agv_id}</span>}
                    <span className="ml-auto text-[9px] font-mono text-ink-faint">{timeAgo(ev.timestamp)}</span>
                  </div>
                  <div className="mt-0.5 text-[11px] text-ink leading-snug">{ev.message}</div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      </section>
    </div>
  );
}

function StatRow({ label, value, pct }: { label: string; value: number; pct: number }) {
  return (
    <div>
      <div className="flex items-center justify-between text-[10px] font-mono">
        <span className="text-ink-soft">{label}</span>
        <span className="text-ink font-semibold">{value}</span>
      </div>
      <ProgressBar value={Math.min(pct, 100)} className="mt-1" barClassName="bg-blue-500" />
    </div>
  );
}

function severityDot(severity: string) {
  const cls =
    severity === "critical" ? "bg-rose-500" :
    severity === "warning" ? "bg-amber-400" :
    severity === "info" ? "bg-blue-400" : "bg-emerald-400";
  return <span className={`inline-block w-1.5 h-1.5 rounded-full ${cls}`} />;
}

function formatTime(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(11, 19);
}
