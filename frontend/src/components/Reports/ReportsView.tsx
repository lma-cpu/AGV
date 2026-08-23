import { useMemo, useState } from "react";
import {
  AlertTriangle,
  BatteryCharging,
  BatteryLow,
  CheckCircle2,
  Download,
  LifeBuoy,
  OctagonX,
  Receipt,
  Repeat,
  X,
} from "lucide-react";
import { useStore } from "../../stores/useStore";
import { Card, CardLabel, CardTitle, PageHeader, StatusBadge, ProgressBar, GlowButton } from "../ui/ui";
import { formatUtc } from "../../helpers/time";
import { focusEventTarget } from "../../helpers/events";
import { DEFAULT_LOW_BATTERY_THRESHOLD } from "../../helpers/battery";
import type { LogEvent, Task } from "../../types";
import { agvsOnly } from "../../helpers/fleet";

type ReportKey = "battery" | "tasks";

interface BatteryReport {
  rows: { id: string; battery: number; status: string; charging_state: string; destination: string }[];
  stations: { id: string; busy: boolean; routing: number }[];
  avgBattery: number;
  charging: number;
  routing: number;
  low: number;
  total: number;
}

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
  rows: Task[];
}

const REPORTS: { key: ReportKey; label: string; desc: string; icon: typeof BatteryCharging; file: string }[] = [
  {
    key: "battery",
    label: "Battery & Charging Report",
    desc: "Snapshot of battery levels, charging sessions and station utilization.",
    icon: BatteryCharging,
    file: "battery-charging-report.csv",
  },
  {
    key: "tasks",
    label: "Task Fulfillment Report",
    desc: "Task throughput, completion progress and durations for the selected window.",
    icon: CheckCircle2,
    file: "task-fulfillment-report.csv",
  },
];

/* Sim-time windows. Events/task timestamps are simulation seconds, so these
   compare against the sim clock — wall-clock windows break when speed ≠ 1. */
const WINDOWS: { key: string; label: string; long: string; seconds: number | null }[] = [
  { key: "30m", label: "30m", long: "last 30m", seconds: 1800 },
  { key: "1h", label: "1h", long: "last 1h", seconds: 3600 },
  { key: "all", label: "All", long: "whole run", seconds: null },
];

/* Exception taxonomy — the first thing an ops manager reads. */
interface ExceptionGroup {
  key: string;
  label: string;
  match: (type: string) => boolean;
  icon: typeof AlertTriangle;
}

const EXCEPTION_GROUPS: ExceptionGroup[] = [
  { key: "stuck", label: "Stuck vehicles", match: (t) => t === "stuck", icon: AlertTriangle },
  { key: "depleted", label: "Battery depleted", match: (t) => t === "battery_depleted", icon: BatteryLow },
  { key: "disabled", label: "AGVs disabled", match: (t) => t === "agv_disabled", icon: OctagonX },
  { key: "rescue", label: "Rescues dispatched", match: (t) => t.startsWith("rescue"), icon: LifeBuoy },
  { key: "thrash", label: "Reroute thrashing", match: (t) => t === "reroute_thrashing", icon: Repeat },
];

function downloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const nowISO = () => new Date().toISOString().slice(0, 19).replace("T", " ");

// Quote a CSV cell when it contains separators/quotes so stray commas in
// node names or statuses can't corrupt rows.
const csvCell = (v: unknown): string => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const csvRow = (...cells: unknown[]): string => cells.map(csvCell).join(",");

function fmtDur(s: number): string {
  if (!s) return "—";
  if (s < 60) return `${s.toFixed(0)}s`;
  if (s < 3600) return `${(s / 60).toFixed(1)}m`;
  return `${(s / 3600).toFixed(2)}h`;
}

export default function ReportsView() {
  const { fleet, events, tasks, graph, kpis, simTime, activeSpec, pushToast } = useStore();
  const [open, setOpen] = useState<ReportKey[]>([]);
  const [winKey, setWinKey] = useState("all");
  // Stamp of the most recent CSV generation. It updates on every download —
  // a mount-frozen stamp claimed files were generated minutes before they
  // actually were.
  const [generatedAt, setGeneratedAt] = useState(nowISO);

  const win = WINDOWS.find((w) => w.key === winKey) ?? WINDOWS[2];

  const toggleOpen = (key: ReportKey) => {
    setOpen((prev) => {
      const isOpen = prev.includes(key);
      if (!isOpen) {
        requestAnimationFrame(() => {
          document.getElementById(`report-detail-${key}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
        });
      }
      return isOpen ? prev.filter((k) => k !== key) : [...prev, key];
    });
  };

  // Same configured threshold the Dashboard and Simulation pages use — this
  // report previously hardcoded 20% and disagreed with every other view.
  const lowThreshold = activeSpec?.battery_threshold ?? DEFAULT_LOW_BATTERY_THRESHOLD;

  const batteryReport = useMemo<BatteryReport>(() => {
    const agvFleet = agvsOnly(fleet);
    const rows = agvFleet.map((a) => ({
      id: a.id,
      battery: a.battery,
      status: a.status,
      charging_state: a.charging_state,
      destination: a.charging_station_destination || a.destination || "—",
    }));
    const stations = graph.nodes
      .filter((n) => n.type === "charging")
      .map((s) => {
        const busy = agvFleet.some(
          (a) => (a.status === "charging" && a.current_node === s.id) || (a.charging_state === "charging" && a.charging_station_destination === s.id)
        );
        const routing = agvFleet.filter((a) => a.status === "en_route" && a.charging_station_destination === s.id).length;
        return { id: s.id, busy, routing };
      });
    const avgBattery = agvFleet.length ? agvFleet.reduce((s, a) => s + a.battery, 0) / agvFleet.length : 0;
    const charging = agvFleet.filter((a) => a.status === "charging").length;
    const routing = agvFleet.filter((a) => a.charging_state === "routing_to_station").length;
    const low = agvFleet.filter((a) => a.battery <= lowThreshold).length;
    return { rows, stations, avgBattery, charging, routing, low, total: agvFleet.length };
  }, [fleet, graph, lowThreshold]);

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
    const rows = [...tasks.completed, ...tasks.active, ...tasks.pending].sort(
      (a, b) => (b.completed_at || b.created_at) - (a.completed_at || a.created_at)
    );
    return {
      pending: tasks.pending.length,
      active: tasks.active.length,
      completed: tasks.completed.length,
      total,
      completionRate,
      windowS: w,
      completedInWindow: completedInWindow.length,
      avgMinutes,
      rows,
    };
  }, [tasks, simTime, winKey]);

  const exceptionRows = useMemo(() => {
    const now = simTime;
    const w = WINDOWS.find((x) => x.key === winKey)?.seconds ?? null;
    const inWindow = (ts: number) => w === null || now - ts <= w;
    return EXCEPTION_GROUPS.map((g) => {
      const evs = events
        .filter((e) => g.match(e.type) && inWindow(e.timestamp))
        .sort((a, b) => b.timestamp - a.timestamp);
      return {
        ...g,
        count: evs.length,
        last: evs[0] as LogEvent | undefined,
      };
    });
  }, [events, simTime, winKey]);
  const exceptionTotal = exceptionRows.reduce((s, g) => s + g.count, 0);

  // CSV builders take the generation stamp at call time so downloads are
  // stamped when they actually happen, not when the page was mounted.
  const buildBatteryCsv = (stamp: string): string => {
    const lines = [
      "Battery & Charging Report",
      `Generated,${stamp}`,
      "Scope,live snapshot (current sim state)",
      "",
      "Fleet size," + batteryReport.total,
      `Average battery,${batteryReport.avgBattery.toFixed(1)}%`,
      `Charging,${batteryReport.charging}`,
      `Routing to station,${batteryReport.routing}`,
      `Low battery (<=${lowThreshold}%),${batteryReport.low}`,
      "",
      "Station,Status,Routing",
      ...batteryReport.stations.map((s) => csvRow(s.id, s.busy ? "busy" : "free", s.routing)),
      "",
      "AGV ID,Battery %,Status,Charging state,Destination",
      ...batteryReport.rows.map((r) =>
        csvRow(r.id, r.battery.toFixed(1), r.status, r.charging_state, r.destination)
      ),
    ];
    return lines.join("\n");
  };

  const buildTasksCsv = (stamp: string): string => {
    const lines = [
      "Task Fulfillment Report",
      `Generated,${stamp}`,
      `Window,${win.long} (simulation time)`,
      "",
      "Total tasks," + taskReport.total,
      `Pending,${taskReport.pending}`,
      `Active,${taskReport.active}`,
      `Completed (whole run),${taskReport.completed}`,
      `Completed share of all tasks (%),${taskReport.completionRate}`,
      `Completed in window (${win.long}),${taskReport.completedInWindow}`,
      `Avg completion time in window (min),${taskReport.avgMinutes !== null ? taskReport.avgMinutes.toFixed(1) : "—"}`,
    ];
    if (kpis) {
      lines.push(
        `Throughput (moves/hr),${kpis.moves_per_hour.toFixed(2)}`,
        `p50 task latency (s),${kpis.p50_task_latency_s.toFixed(1)}`,
        `p95 task latency (s),${kpis.p95_task_latency_s.toFixed(1)}`,
        `Fleet cost ($),${kpis.fleet_cost.toFixed(2)}`,
        `Energy cost ($),${kpis.energy_cost.toFixed(2)}`,
        `Cost per move ($),${kpis.cost_per_move.toFixed(3)}`
      );
    }
    lines.push(
      "",
      "Task ID,Pickup,Dropoff,Priority,Status,Assigned AGV,Created,Completed,Duration (min)",
      ...taskReport.rows.map((t) =>
        csvRow(
          t.id,
          t.pickup_node,
          t.dropoff_node,
          t.priority,
          t.status,
          t.assigned_agv || "—",
          t.created_at ? new Date(t.created_at * 1000).toISOString().slice(0, 19).replace("T", " ") : "—",
          t.completed_at ? new Date(t.completed_at * 1000).toISOString().slice(0, 19).replace("T", " ") : "—",
          t.completed_at && t.created_at ? ((t.completed_at - t.created_at) / 60).toFixed(1) : "—"
        )
      )
    );
    return lines.join("\n");
  };

  const generateCsv = (key: ReportKey): { file: string; content: string } => {
    const stamp = nowISO();
    setGeneratedAt(stamp);
    return key === "battery"
      ? { file: REPORTS[0].file, content: buildBatteryCsv(stamp) }
      : { file: REPORTS[1].file, content: buildTasksCsv(stamp) };
  };

  const exportAll = async () => {
    downloadText(REPORTS[0].file, generateCsv("battery").content);
    // Browsers can block a second programmatic download fired in the same
    // tick — space them out.
    await new Promise((r) => setTimeout(r, 400));
    downloadText(REPORTS[1].file, generateCsv("tasks").content);
    pushToast(`Reports exported (${win.long}).`, "success");
  };

  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        title="Reports"
        right={
          <div className="flex flex-wrap items-center gap-2">
            {/* Sim-time window selector — drives task metrics + exceptions */}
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
                  className={`px-2.5 py-1 rounded-lg text-[10px] font-mono transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
                    winKey === w.key
                      ? "bg-gradient-to-r from-indigo-500 to-violet-600 text-white shadow-[0_6px_16px_-8px_rgba(99,102,241,0.9)]"
                      : "text-ink-soft hover:text-ink"
                  }`}
                >
                  {w.label}
                </button>
              ))}
            </div>
            <GlowButton onClick={exportAll} className="px-3 py-2 text-xs font-medium">
              <Download className="w-3.5 h-3.5" /> Export All
            </GlowButton>
          </div>
        }
      />

      {/* The old summary stat strip was removed — every number it showed was
          repeated verbatim by a report card directly beneath it. */}

      {/* Cost + Exceptions row */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
        <Card hover={false}>
          <div className="flex items-center gap-2 mb-4">
            <span className="flex w-8 h-8 items-center justify-center rounded-lg bg-accent-soft text-accent-strong">
              <Receipt className="w-4 h-4" />
            </span>
            <div>
              <CardLabel>Operating Economics</CardLabel>
              <CardTitle className="mt-0.5">Cost & Energy</CardTitle>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2">
            <MiniStat label="Fleet cost" value={kpis ? `$${kpis.fleet_cost.toFixed(2)}` : "—"} />
            <MiniStat label="Energy cost" value={kpis ? `$${kpis.energy_cost.toFixed(2)}` : "—"} />
            <MiniStat label="Cost / move" value={kpis ? `$${kpis.cost_per_move.toFixed(3)}` : "—"} />
          </div>
          <p className="mt-2.5 text-[10px] font-mono text-ink-faint">
            Cumulative since scenario start · configured rates live in Simulation → Costs.
          </p>
        </Card>

        <Card hover={false}>
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <span className={`flex w-8 h-8 items-center justify-center rounded-lg ${exceptionTotal > 0 ? "bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400" : "bg-emerald-50 text-emerald-600 dark:bg-emerald-500/15 dark:text-emerald-400"}`}>
                <AlertTriangle className="w-4 h-4" />
              </span>
              <div>
                <CardLabel>What went wrong · {win.long}</CardLabel>
                <CardTitle className="mt-0.5">Exceptions</CardTitle>
              </div>
            </div>
            <StatusBadge label={`${exceptionTotal} in window`} tone={exceptionTotal > 0 ? "red" : "green"} />
          </div>
          <div className="space-y-1.5">
            {exceptionRows.map((g) => {
              const Icon = g.icon;
              return (
                <button
                  key={g.key}
                  onClick={() => g.last && focusEventTarget(g.last)}
                  disabled={!g.last}
                  title={g.last ? "Go to source" : undefined}
                  className={`w-full flex items-center gap-3 rounded-xl border px-3 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
                    g.last
                      ? "border-line bg-slate-500/10 cursor-pointer hover:border-accent/40 hover:bg-accent-soft/60"
                      : "border-line/50 bg-transparent cursor-default opacity-60"
                  }`}
                >
                  <span className={`p-1.5 rounded-lg shrink-0 ${
                    g.count > 0
                      ? "bg-rose-50 text-rose-600 dark:bg-rose-500/15 dark:text-rose-400"
                      : "bg-slate-100 text-slate-400 dark:bg-slate-200 dark:text-slate-700"
                  }`}>
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[11px] font-medium text-ink">{g.label}</span>
                    <span className="block text-[9px] font-mono text-ink-faint truncate">
                      {g.last ? `${formatUtc(g.last.timestamp)} · ${g.last.agv_id ? `${g.last.agv_id}: ` : ""}${g.last.message}` : "none in window"}
                    </span>
                  </span>
                  <span className={`font-mono text-sm font-bold shrink-0 ${g.count > 0 ? "text-ink" : "text-ink-faint"}`}>{g.count}</span>
                </button>
              );
            })}
            <p className="pt-1 text-[10px] font-mono text-ink-faint">
              From the live event buffer (~{events.length} recent events).
            </p>
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {REPORTS.map((r) => {
          const Icon = r.icon;
          const isOpen = open.includes(r.key);
          return (
            <Card key={r.key} className="flex flex-col" hover={false}>
              <div className="flex items-start justify-between gap-3">
                <span className="flex w-9 h-9 items-center justify-center rounded-xl bg-accent/15 text-accent-strong">
                  <Icon className="w-4 h-4" />
                </span>
                <button
                  onClick={() => {
                    const { file, content } = generateCsv(r.key);
                    downloadText(file, content);
                  }}
                  className="flex items-center gap-1 text-[10px] font-mono text-ink-faint hover:text-ink transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded-md"
                  title={`Download ${r.label} as CSV`}
                >
                  <Download className="w-3 h-3" /> CSV
                </button>
              </div>
              <CardTitle className="mt-3">{r.label}</CardTitle>
              <p className="mt-1 text-xs text-ink-soft leading-relaxed flex-1">{r.desc}</p>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {r.key === "battery" ? (
                  <>
                    <MiniStat label="Avg battery" value={`${batteryReport.avgBattery.toFixed(1)}%`} />
                    <MiniStat label="Charging / routing" value={`${batteryReport.charging} / ${batteryReport.routing}`} />
                    <MiniStat label={`Low (≤${Math.round(lowThreshold)}%)`} value={`${batteryReport.low}`} />
                    {kpis && (
                      <MiniStat label="Charging sessions" value={`${kpis.charging_sessions}`} />
                    )}
                  </>
                ) : (
                  <>
                    <MiniStat label="Completion progress" value={`${taskReport.completionRate}%`} />
                    <MiniStat label={`Completed · ${win.label === "All" ? "run" : win.label}`} value={`${taskReport.completedInWindow}`} />
                    <MiniStat label="Avg duration · window" value={taskReport.avgMinutes !== null ? `${taskReport.avgMinutes.toFixed(1)}m` : "—"} />
                    {kpis && (
                      <>
                        <MiniStat label="Throughput" value={`${kpis.moves_per_hour.toFixed(1)}/hr`} />
                        <MiniStat label="P95 latency" value={fmtDur(kpis.p95_task_latency_s)} />
                      </>
                    )}
                  </>
                )}
              </div>
              <div className="mt-3 pt-3 border-t border-line/60 flex items-center justify-between">
                <span className="text-[9px] font-mono text-ink-faint uppercase tracking-wide" title="When this report was last generated/exported">{generatedAt}</span>
                <button
                  onClick={() => toggleOpen(r.key)}
                  aria-expanded={isOpen}
                  className="text-[10px] font-mono text-accent-strong hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded-md"
                >
                  {isOpen ? "Close ↑" : "Open ↓"}
                </button>
              </div>
            </Card>
          );
        })}
      </div>

      {open.map((key) => (
        <Card key={key} id={`report-detail-${key}`} className="mt-4 scroll-mt-24" hover={false}>
          <div className="flex items-center justify-between mb-4">
            <CardTitle>{key === "battery" ? "Battery & Charging Report" : "Task Fulfillment Report"}</CardTitle>
            <button
              onClick={() => setOpen((prev) => prev.filter((k) => k !== key))}
              aria-label="Close report"
              className="text-ink-faint hover:text-ink"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          {key === "battery" ? <BatteryDetail report={batteryReport} threshold={lowThreshold} /> : <TaskDetail report={taskReport} winLong={win.long} />}
        </Card>
      ))}

      <div className="mt-4 flex items-center justify-between card glass-panel !p-3">
        <div className="flex items-center gap-2 text-xs text-ink-soft">
          Reports are generated from the live simulation.
        </div>
        <StatusBadge
          label={`${agvsOnly(fleet).filter((a) => a.status === "en_route").length} AGVs active`}
          tone="green"
        />
      </div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-500/10 border border-line/60 px-3 py-2">
      <div className="text-[9px] font-mono uppercase tracking-wide text-ink-faint">{label}</div>
      <div className="text-sm font-bold text-ink mt-0.5 tabular-nums">{value}</div>
    </div>
  );
}

function BatteryDetail({ report, threshold }: { report: BatteryReport; threshold: number }) {
  const busyCount = report.stations.filter((s) => s.busy).length;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <MiniStat label="Fleet size" value={`${report.total}`} />
        <MiniStat label="Avg battery" value={`${report.avgBattery.toFixed(1)}%`} />
        <MiniStat label="Charging" value={`${report.charging}`} />
        <MiniStat label="Routing" value={`${report.routing}`} />
        <MiniStat label={`Low (≤${Math.round(threshold)}%)`} value={`${report.low}`} />
      </div>

      <div>
        <div className="text-[9px] font-mono text-ink-faint uppercase tracking-wide mb-2">Station utilization — {busyCount}/{report.stations.length} busy</div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {report.stations.map((s) => (
            <div key={s.id} className={`rounded-xl border px-3 py-2 ${s.busy ? "border-emerald-500/30 bg-emerald-500/10" : "border-line/60 bg-slate-500/10"}`}>
              <div className="flex items-center justify-between text-[10px] font-mono">
                <span className="text-ink-soft">{s.id}</span>
                <span className={s.busy ? "text-emerald-600 dark:text-emerald-400 font-semibold" : "text-ink-faint"}>{s.busy ? "busy" : "free"}</span>
              </div>
              {s.routing > 0 && <div className="text-[9px] font-mono text-amber-600 dark:text-amber-400 mt-0.5">{s.routing} routing</div>}
            </div>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-slate-500/10 border-b border-line/60">
              {["ID", "Battery", "Status", "Charging state", "Destination"].map((h) => (
                <th key={h} className="text-left px-3 py-2 text-[10px] font-mono font-medium text-ink-faint uppercase tracking-wide">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.rows.map((r) => (
              <tr key={r.id} className="border-b border-line/40">
                <td className="px-3 py-2 font-mono text-xs text-ink font-medium">{r.id}</td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-2 w-32">
                    <ProgressBar value={r.battery} className="!h-1.5" barClassName="" />
                    <span className="font-mono text-[11px] text-ink-soft whitespace-nowrap">{r.battery.toFixed(0)}%</span>
                  </div>
                </td>
                <td className="px-3 py-2 font-mono text-[11px] text-ink-soft">{r.status}</td>
                <td className="px-3 py-2 font-mono text-[11px] text-ink-soft">{r.charging_state}</td>
                <td className="px-3 py-2 font-mono text-[11px] text-ink-soft">{r.destination}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function TaskDetail({ report, winLong }: { report: TaskReport; winLong: string }) {
  const { kpis } = useStore();
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-7 gap-3">
        <MiniStat label="Total" value={`${report.total}`} />
        <MiniStat label="Pending" value={`${report.pending}`} />
        <MiniStat label="Active" value={`${report.active}`} />
        <MiniStat label="Completed (run)" value={`${report.completed}`} />
        <MiniStat label={`Done · ${winLong}`} value={`${report.completedInWindow}`} />
        <MiniStat label="p50 latency" value={kpis ? fmtDur(kpis.p50_task_latency_s) : "—"} />
        <MiniStat label="p95 latency" value={kpis ? fmtDur(kpis.p95_task_latency_s) : "—"} />
      </div>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[10px] font-mono text-ink-soft">
        <span>Window: <span className="font-semibold text-ink">{winLong}</span></span>
        <span>Completed in window: <span className="font-semibold text-ink">{report.completedInWindow}</span></span>
        <span>Avg duration in window: <span className="font-semibold text-ink">{report.avgMinutes !== null ? `${report.avgMinutes.toFixed(1)}m` : "—"}</span></span>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-slate-500/10 border-b border-line/60">
              {["Task", "Route", "Priority", "Status", "AGV", "Created", "Completed", "Duration"].map((h) => (
                <th key={h} className="text-left px-3 py-2 text-[10px] font-mono font-medium text-ink-faint uppercase tracking-wide">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.rows.length === 0 && (
              <tr><td colSpan={8} className="px-3 py-8 text-center text-xs text-ink-faint font-mono">No tasks yet</td></tr>
            )}
            {report.rows.map((t) => (
              <tr key={t.id} className="border-b border-line/40">
                <td className="px-3 py-2 font-mono text-xs text-ink font-medium">{t.id}</td>
                <td className="px-3 py-2 font-mono text-[11px] text-ink-soft">{t.pickup_node} → {t.dropoff_node}</td>
                <td className="px-3 py-2 font-mono text-[11px] text-ink-soft">{t.priority}</td>
                <td className="px-3 py-2"><StatusBadge label={t.status} tone={t.status === "completed" ? "green" : t.status === "active" ? "blue" : "amber"} /></td>
                <td className="px-3 py-2 font-mono text-[11px] text-ink-soft">{t.assigned_agv || "—"}</td>
                <td className="px-3 py-2 font-mono text-[11px] text-ink-faint">{fmtTs(t.created_at)}</td>
                <td className="px-3 py-2 font-mono text-[11px] text-ink-faint">{t.completed_at ? fmtTs(t.completed_at) : "—"}</td>
                <td className="px-3 py-2 font-mono text-[11px] text-ink-soft">
                  {t.completed_at && t.created_at ? `${((t.completed_at - t.created_at) / 60).toFixed(1)}m` : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function fmtTs(ts: number): string {
  return formatUtc(ts);
}
