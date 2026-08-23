import { useEffect, useMemo, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { AlertTriangle, Activity, ChevronDown, Truck } from "lucide-react";
import { useStore } from "../../stores/useStore";
import { Card, CardLabel, CardTitle, StatusBadge, ProgressBar, CountUp, ScrambleText, kpiTones, Skeleton } from "../ui/ui";
import { Donut, Bars } from "./charts";
import HeroScene from "./HeroScene";
import { batteryColor, isChargingOrRouting } from "../../helpers/battery";
import { DEFAULT_LOW_BATTERY_THRESHOLD } from "../../helpers/battery";
import { formatUtc } from "../../helpers/time";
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
        <span className="block text-[9px] font-mono uppercase tracking-[0.08em] text-ink-faint whitespace-nowrap truncate">{label}</span>
        <span className="block mt-px text-sm font-bold text-ink leading-tight tabular-nums">{value}</span>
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

function timeAgo(ts: number): string {
  const s = Date.now() / 1000 - ts;
  if (s < 5) return "just now";
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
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
  const { graph, fleet, events, tasks, selectedAgvId, selectAgv, activeSpec } = useStore();

  // First WS push hasn't landed yet — render skeletons instead of zeros that
  // snap to real values a moment later.
  const dataReady = fleet.length > 0 && graph.nodes.length > 0;

  // timeAgo() reads Date.now() at render; without a ticker the labels freeze
  // until the next WS push forces a re-render.
  const [, setTimeTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTimeTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  // The low-battery count follows the configured charge threshold (scenario
  // spec) instead of a hardcoded number that disagrees with every other view.
  const lowBatteryThreshold = activeSpec?.battery_threshold ?? DEFAULT_LOW_BATTERY_THRESHOLD;

  const metrics = useMemo(() => {
    const fleetAgvs = agvsOnly(fleet);
    const active = activeCount(fleetAgvs);
    const charging = fleetAgvs.filter((a) => isChargingOrRouting(a) || a.is_charging).length;
    const idle = fleetAgvs.filter((a) => a.status === "idle").length;
    const maintenance = fleetAgvs.filter((a) => a.status === "maintenance").length;
    const disabled = fleetAgvs.filter((a) => a.status === "disabled").length;
    const avgBattery = fleetAgvs.length ? fleetAgvs.reduce((s, a) => s + a.battery, 0) / fleetAgvs.length : 0;
    const minBattery = fleetAgvs.length ? Math.min(...fleetAgvs.map((a) => a.battery)) : 0;
    const lowBattery = fleetAgvs.filter((a) => a.battery <= lowBatteryThreshold).length;
    const critical = events.filter((e) => e.severity === "critical").length;
    const warnings = events.filter((e) => e.severity === "warning").length;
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
      avgBattery,
      minBattery,
      lowBattery,
      critical,
      warnings,
      chargingStations,
      stationsOccupied,
    };
  }, [fleet, events, graph, lowBatteryThreshold]);

  const batteryBreakdown = useMemo(() => {
    // Same thresholds as batteryColor() for high, and the configured low
    // threshold for the low bucket — the old hardcoded 20% disagreed with
    // every threshold-driven surface.
    const buckets = { high: 0, mid: 0, low: 0 };
    for (const a of agvsOnly(fleet)) {
      if (a.battery > 50) buckets.high += 1;
      else if (a.battery > lowBatteryThreshold) buckets.mid += 1;
      else buckets.low += 1;
    }
    return buckets;
  }, [fleet, lowBatteryThreshold]);

  const taskBars = useMemo(
    () => [
      { label: "Pending", value: tasks.pending.length },
      { label: "Active", value: tasks.active.length },
      // Never cap silently — a capped bar flatlines and lies.
      { label: "Done", value: tasks.completed.length },
    ],
    [tasks]
  );

  const alertEvents = useMemo(
    () => events.filter((e) => e.severity !== "info").sort((a, b) => b.timestamp - a.timestamp).slice(0, 8),
    [events]
  );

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

  const scrollToAlerts = () => {
    document.getElementById("alerts-panel")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  // Utilization is meaningful even at 0% — hiding the KPI reads as a glitch.
  const utilization = metrics.agvCount > 0 ? Math.round((metrics.active / metrics.agvCount) * 100) : 0;
  const alertTotal = metrics.critical + metrics.warnings;

  return (
    <div className="pb-8 flex flex-col gap-5">
      {/* ------------------------------- HERO ------------------------------- */}
      <section
        className="relative w-full overflow-hidden"
        style={{ height: "100dvh", minHeight: 420 }}
      >
        <div className="absolute inset-0 bg-gradient-to-b from-canvas/40 via-transparent to-transparent pointer-events-none" />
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
                className="flex items-center gap-0.5 px-1.5 py-1 sm:px-2 rounded-2xl border border-white/70 bg-white/75 shadow-[0_18px_44px_-22px_rgba(15,39,68,0.45)] backdrop-blur-xl"
              >
                <KpiStat
                  label="Active"
                  value={<><CountUp to={metrics.active} /> <span className="text-[11px] font-mono text-ink-faint">/ {metrics.agvCount}</span></>}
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
                <KpiDivider />
                <KpiStat
                  label="Alerts"
                  value={
                    <><CountUp to={alertTotal} /> {metrics.critical > 0 && <span className="text-[11px] font-mono text-rose-600">({metrics.critical} crit)</span>}</>
                  }
                  icon={<AlertTriangle className="w-3.5 h-3.5" />}
                  tone={alertTotal > 0 ? "red" : "green"}
                  onClick={scrollToAlerts}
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
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border border-white/70 bg-white/75 shadow-lg backdrop-blur-xl text-[10px] font-mono text-ink-soft hover:text-ink transition-colors"
              >
                <ChevronDown className="w-3.5 h-3.5 rotate-180" /> KPI
              </motion.button>
            )}
          </AnimatePresence>
        </div>
        )}

        {/* Bottom-left hero chip: live legend */}
        {/* Bottom-right hero chip: click hint */}
        {selectedAgvId ? (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2">
            <motion.button
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              onClick={() => selectAgv(null)}
              className="chip !px-3 !py-1.5 text-[11px] font-medium text-accent-strong"
            >
              Clear selection
            </motion.button>
          </div>
        ) : (
          <div className="absolute bottom-3 left-1/2 -translate-x-1/2 hidden lg:block">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.6 }}
              className="card !py-1.5 !px-3 text-[10px] font-mono text-ink-faint pointer-events-none"
            >
              Click an AGV · details open in Fleet
            </motion.div>
          </div>
        )}
      </section>

      {/* ---------------------------- LOWER GRID ---------------------------- */}
      <div className="w-[min(1240px,100%-2rem)] mx-auto">
        {dataReady ? (
        <section className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-12 gap-5">
        {/* Task Queue */}
        <Card className="xl:col-span-4 col-span-2" tilt>
          <div className="flex items-start justify-between">
            <div>
              <CardLabel>Task Queue</CardLabel>
              <CardTitle className="mt-1">{tasks.active.length} active · {tasks.pending.length} queued</CardTitle>
            </div>
            <StatusBadge label={tasks.active.length > 0 ? "dispatching" : "clear"} tone="blue" />
          </div>
          <div className="mt-5">
            <Bars data={taskBars} height={92} />
          </div>
          <div className="mt-3 space-y-1.5">
            {tasks.active.slice(0, 2).map((t) => (
              <div key={t.id} className="flex items-center gap-2 text-[10px]">
                <span className="w-1.5 h-1.5 rounded-full bg-accent shrink-0" />
                {/* AGV id hugs the route (fixed gap) — ml-auto pushed it to
                    the card edge where it read as the next row's label. */}
                <span className="font-mono text-ink-soft truncate flex-1">{t.pickup_node} → {t.dropoff_node}</span>
                {t.assigned_agv && <span className="font-mono text-ink-faint shrink-0">{t.assigned_agv}</span>}
              </div>
            ))}
            {tasks.active.length === 0 && (
              <div className="text-[11px] font-mono text-ink-faint pt-1">No active tasks — fleet standing by</div>
            )}
          </div>
        </Card>

        {/* Battery Status */}
        <Card className="xl:col-span-4 col-span-2" tilt>
          <CardLabel>Battery Status</CardLabel>
          <CardTitle className="mt-1">
            <CountUp to={metrics.avgBattery} decimals={1} suffix="%" /> avg
          </CardTitle>
          <div className="mt-5">
            <Donut value={metrics.avgBattery} size={104} stroke={11} color={batteryColor(metrics.avgBattery)} sub="fleet avg" />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-1.5 text-center">
            <div className="rounded-lg bg-emerald-50 py-1.5">
              <div className="text-sm font-bold text-emerald-600">{batteryBreakdown.high}</div>
              <div className="text-[9px] font-mono text-emerald-600/70">High &gt;50</div>
            </div>
            <div className="rounded-lg bg-amber-50 py-1.5">
              <div className="text-sm font-bold text-amber-600">{batteryBreakdown.mid}</div>
              <div className="text-[9px] font-mono text-amber-600/70">{Math.round(lowBatteryThreshold)}–50</div>
            </div>
            <div className="rounded-lg bg-rose-50 py-1.5">
              <div className="text-sm font-bold text-rose-600">{batteryBreakdown.low}</div>
              <div className="text-[9px] font-mono text-rose-600/70">Low ≤{Math.round(lowBatteryThreshold)}</div>
            </div>
          </div>
          {metrics.lowBattery > 0 && (
            <div className="mt-2 text-[10px] font-mono text-rose-600">{metrics.lowBattery} AGV(s) need charging</div>
          )}
        </Card>

        {/* Charging Stations */}
        <Card className="xl:col-span-4 col-span-2" tilt>
          <CardLabel>Charging Stations</CardLabel>
          <CardTitle className="mt-1">{metrics.chargingStations} stations</CardTitle>
          <div className="mt-5 flex items-center gap-4">
            <div className="flex-1">
              {metrics.stationsOccupied}/{metrics.chargingStations} occupied
              <div className="mt-1.5"><ProgressBar value={(metrics.stationsOccupied / Math.max(metrics.chargingStations, 1)) * 100} /></div>
            </div>
          </div>
          <div className="mt-3 grid grid-cols-3 gap-1.5">
            {graph.nodes.filter((n) => n.type === "charging").map((s) => {
              const occupied = fleet.some((a) => a.charging_station_destination === s.id);
              return (
                <div key={s.id} className={`rounded-lg border py-2 text-center ${occupied ? "border-emerald-500/30 bg-emerald-50" : "border-line bg-slate-50/60"}`}>
                  <div className={`mx-auto w-1.5 h-1.5 rounded-full ${occupied ? "bg-emerald-400" : "bg-slate-300"}`} />
                  <div className="mt-1 text-[9px] font-mono text-ink-soft truncate px-1">{s.id}</div>
                  <div className={`text-[9px] font-mono ${occupied ? "text-emerald-600" : "text-ink-faint"}`}>{occupied ? "busy" : "free"}</div>
                </div>
              );
            })}
          </div>
        </Card>

        {/* Live Activity */}
        <Card className="xl:col-span-6 col-span-2 scroll-mt-24" hover={false} id="event-stream">
          <div className="flex items-center justify-between">
            <div>
              <CardLabel>Live Activity</CardLabel>
              <CardTitle className="mt-1"><ScrambleText text="Event Stream" /></CardTitle>
            </div>
            <span className="flex items-center gap-1.5 text-[10px] font-mono text-emerald-600">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> live
            </span>
          </div>
          <div className="mt-3 space-y-1.5 max-h-[240px] overflow-y-auto soft-scroll pr-1">
            {groupedRecent.length === 0 && (
              <div className="text-[11px] font-mono text-ink-faint py-6 text-center">Waiting for events…</div>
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
                          <span className="text-[9px] font-mono text-ink-faint">{formatUtc(latest.timestamp)}</span>
                          {latest.agv_id && <span className="text-[9px] font-mono text-accent-strong">{latest.agv_id}</span>}
                          {latest.severity !== "info" && (
                            <StatusBadge label={latest.severity} tone={latest.severity === "critical" ? "red" : "amber"} />
                          )}
                          {multi && (
                            <span className="ml-auto text-[9px] font-mono text-ink-faint">
                              {g.agvIds.size > 1 ? `${g.agvIds.size} AGVs` : `${g.events.length}×`}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-ink leading-snug">{s.title}</div>
                        {s.sub && <div className="mt-0.5 text-[10px] font-mono text-ink-faint">{s.sub}</div>}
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
                              <div key={e.id} className="flex items-start gap-2 text-[10px] font-mono text-ink-soft pt-1.5">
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

        {/* Alerts */}
        <Card className="xl:col-span-6 col-span-2 scroll-mt-24" hover={false} id="alerts-panel">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="p-1.5 rounded-lg bg-rose-50 text-rose-600"><AlertTriangle className="w-3.5 h-3.5" /></span>
              <CardTitle><ScrambleText text="Alerts" /></CardTitle>
            </div>
            <StatusBadge label={`${alertTotal} open`} tone={alertTotal > 0 ? "red" : "green"} />
          </div>
          <div className="mt-3 space-y-1.5 max-h-[240px] overflow-y-auto soft-scroll pr-1">
            {alertEvents.length === 0 && (
              <div className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-[11px] font-mono text-ink-faint">
                No warnings or critical alerts
              </div>
            )}
            {alertEvents.map((ev) => {
              const target = eventTargetView(ev);
              const row = (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-500" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-[9px] font-mono text-ink-faint">{formatUtc(ev.timestamp)}</span>
                      {ev.agv_id && <span className="text-[9px] font-mono text-accent-strong">{ev.agv_id}</span>}
                      <span className="ml-auto text-[9px] font-mono text-ink-faint">{timeAgo(ev.timestamp)}</span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-ink leading-snug">{ev.message}</div>
                  </div>
                </>
              );
              return target ? (
                <button
                  key={ev.id}
                  onClick={() => focusEventTarget(ev)}
                  title={target === "fleet" ? `Go to ${ev.agv_id}` : "Go to Tasks"}
                  className="w-full text-left flex items-start gap-2.5 rounded-xl border border-line bg-slate-50/50 px-3 py-2 cursor-pointer transition-colors hover:border-accent/40 hover:bg-accent-soft/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
                >
                  {row}
                </button>
              ) : (
                <div key={ev.id} className="flex items-start gap-2.5 rounded-xl border border-line bg-slate-50/50 px-3 py-2">
                  {row}
                </div>
              );
            })}
          </div>
        </Card>
        </section>
        ) : (
          <LowerGridSkeleton />
        )}
      </div>
    </div>
  );
}

/* Mirrors the lower grid's layout so the swap to real cards doesn't jump. */
function LowerGridSkeleton() {
  return (
    <section className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-12 gap-5">
      {[0, 1, 2].map((i) => (
        <Card key={i} className="xl:col-span-4 col-span-2" hover={false}>
          <Skeleton className="h-2.5 w-20" />
          <Skeleton className="mt-2 h-5 w-36" />
          <Skeleton className="mt-6 h-[92px] w-full" />
          <div className="mt-3 space-y-1.5">
            <Skeleton className="h-3 w-full" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        </Card>
      ))}
      {[0, 1].map((i) => (
        <Card key={`p${i}`} className="xl:col-span-6 col-span-2" hover={false}>
          <Skeleton className="h-2.5 w-16" />
          <Skeleton className="mt-2 h-5 w-28" />
          <div className="mt-4 space-y-2">
            {[0, 1, 2, 3, 4].map((j) => (
              <Skeleton key={j} className="h-11 w-full" />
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
