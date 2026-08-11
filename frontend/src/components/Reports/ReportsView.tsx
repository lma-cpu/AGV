import { useMemo, useState } from "react";
import { BatteryCharging, CheckCircle2, Download, FileSpreadsheet, FileText, Printer, X } from "lucide-react";
import { useStore } from "../../stores/useStore";
import { Card, CardTitle, PageHeader, StatusBadge, ProgressBar, Stat } from "../ui/ui";
import type { Task } from "../../types";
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
  lastHour: number;
  lastDay: number;
  avgMinutes: number | null;
  rows: Task[];
}

const REPORTS: { key: ReportKey; label: string; desc: string; icon: typeof BatteryCharging }[] = [
  {
    key: "battery",
    label: "Battery & Charging Report",
    desc: "Battery levels, charging sessions and station utilization.",
    icon: BatteryCharging,
  },
  {
    key: "tasks",
    label: "Task Fulfillment Report",
    desc: "Throughput, completion rates and SLA adherence.",
    icon: CheckCircle2,
  },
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

function fmtDur(s: number): string {
  if (!s) return "—";
  if (s < 60) return `${s.toFixed(0)}s`;
  if (s < 3600) return `${(s / 60).toFixed(1)}m`;
  return `${(s / 3600).toFixed(2)}h`;
}

export default function ReportsView() {
  const { fleet, events, tasks, graph, kpis, simTime } = useStore();
  const [open, setOpen] = useState<ReportKey | null>(null);
  const [exported, setExported] = useState(false);

  const summary = useMemo(() => {
    const agvFleet = agvsOnly(fleet);
    const enRoute = agvFleet.filter((a) => a.status === "en_route").length;
    const avgBattery = agvFleet.length ? agvFleet.reduce((s, a) => s + a.battery, 0) / agvFleet.length : 0;
    const totalTasks = tasks.pending.length + tasks.active.length + tasks.completed.length;
    const warnings = events.filter((e) => e.severity !== "info").length;
    return { fleet: agvFleet.length, enRoute, avgBattery, totalTasks, warnings };
  }, [fleet, events, tasks]);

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
    const low = agvFleet.filter((a) => a.battery <= 20).length;
    return { rows, stations, avgBattery, charging, routing, low, total: agvFleet.length };
  }, [fleet, graph]);

  const taskReport = useMemo<TaskReport>(() => {
    const total = tasks.pending.length + tasks.active.length + tasks.completed.length;
    const completionRate = total ? Math.round((tasks.completed.length / total) * 100) : 0;
    const now = simTime;
    const lastHour = tasks.completed.filter((t) => (t.completed_at || 0) > now - 3600).length;
    const lastDay = tasks.completed.filter((t) => (t.completed_at || 0) > now - 86400).length;
    const durations = tasks.completed
      .filter((t) => t.completed_at && t.created_at)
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
      lastHour,
      lastDay,
      avgMinutes,
      rows,
    };
  }, [tasks, simTime]);

  const batteryCsv = useMemo(() => {
    const lines = [
      "Battery & Charging Report",
      `Generated,${nowISO()}`,
      "",
      "Fleet size," + batteryReport.total,
      `Average battery,${batteryReport.avgBattery.toFixed(1)}%`,
      `Charging,${batteryReport.charging}`,
      `Routing to station,${batteryReport.routing}`,
      `Low battery (<=20%),${batteryReport.low}`,
      "",
      "Station,Status,Routing",
      ...batteryReport.stations.map((s) => `${s.id},${s.busy ? "busy" : "free"},${s.routing}`),
      "",
      "AGV ID,Battery %,Status,Charging state,Destination",
      ...batteryReport.rows.map((r) => `${r.id},${r.battery.toFixed(1)},${r.status},${r.charging_state},${r.destination}`),
    ];
    return lines.join("\n");
  }, [batteryReport]);

  const tasksCsv = useMemo(() => {
    const lines = [
      "Task Fulfillment Report",
      `Generated,${nowISO()}`,
      "",
      "Total tasks," + taskReport.total,
      `Pending,${taskReport.pending}`,
      `Active,${taskReport.active}`,
      `Completed,${taskReport.completed}`,
      `Completion rate,${taskReport.completionRate}%`,
      `Completed last hour,${taskReport.lastHour}`,
      `Completed last 24h,${taskReport.lastDay}`,
      `Avg completion time (min),${taskReport.avgMinutes !== null ? taskReport.avgMinutes.toFixed(1) : "—"}`,
      "",
      "Task ID,Pickup,Dropoff,Priority,Status,Assigned AGV,Created,Completed,Duration (min)",
      ...taskReport.rows.map((t) =>
        [
          t.id,
          t.pickup_node,
          t.dropoff_node,
          t.priority,
          t.status,
          t.assigned_agv || "—",
          t.created_at ? new Date(t.created_at * 1000).toISOString().slice(0, 19).replace("T", " ") : "—",
          t.completed_at ? new Date(t.completed_at * 1000).toISOString().slice(0, 19).replace("T", " ") : "—",
          t.completed_at && t.created_at ? ((t.completed_at - t.created_at) / 60).toFixed(1) : "—",
        ].join(",")
      ),
    ];
    return lines.join("\n");
  }, [taskReport]);

  const exportAll = () => {
    downloadText("battery-charging-report.csv", batteryCsv);
    downloadText("task-fulfillment-report.csv", tasksCsv);
    setExported(true);
    setTimeout(() => setExported(false), 2000);
  };

  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        eyebrow="Documents & Exports"
        title="Reports"
        subtitle="Generated summaries of fleet operations and yard activity"
        right={
          <div className="flex items-center gap-2">
            <StatusBadge label={exported ? "exported" : "auto-generated"} tone={exported ? "green" : "blue"} />
            <button
              onClick={exportAll}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-navy text-white text-xs font-medium hover:opacity-90 transition-opacity"
            >
              <Download className="w-3.5 h-3.5" /> Export All
            </button>
          </div>
        }
      />

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6">
        <Stat label="Fleet size" value={summary.fleet} icon={<FileText className="w-3.5 h-3.5" />} />
        <Stat label="Tasks this window" value={summary.totalTasks} icon={<FileSpreadsheet className="w-3.5 h-3.5" />} tone="blue" />
        <Stat label="Avg battery" value={`${summary.avgBattery.toFixed(0)}%`} icon={<FileText className="w-3.5 h-3.5" />} tone="green" />
        <Stat label="Warnings flagged" value={summary.warnings} icon={<FileText className="w-3.5 h-3.5" />} tone={summary.warnings > 0 ? "amber" : "green"} />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {REPORTS.map((r) => {
          const Icon = r.icon;
          const isOpen = open === r.key;
          return (
            <Card key={r.key} className="flex flex-col" hover={false}>
              <div className="flex items-start justify-between gap-3">
                <span className="p-2.5 rounded-xl bg-accent/15 text-accent-strong">
                  <Icon className="w-4 h-4" />
                </span>
                <button
                  onClick={() => downloadText(`${r.key}-report.csv`, r.key === "battery" ? batteryCsv : tasksCsv)}
                  className="flex items-center gap-1 text-[10px] font-mono text-ink-faint hover:text-ink transition-colors"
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
                    {kpis && (
                      <>
                        <MiniStat label="Charging sessions" value={`${kpis.charging_sessions}`} />
                        <MiniStat label="Rescues" value={`${kpis.rescue_count}`} />
                      </>
                    )}
                  </>
                ) : (
                  <>
                    <MiniStat label="Completion rate" value={`${taskReport.completionRate}%`} />
                    <MiniStat label="Completed 24h" value={`${taskReport.lastDay}`} />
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
                <span className="text-[9px] font-mono text-ink-faint uppercase tracking-wide">{nowISO()}</span>
                <button
                  onClick={() => setOpen(isOpen ? null : r.key)}
                  className="text-[10px] font-mono text-accent-strong hover:underline"
                >
                  {isOpen ? "Close ↑" : "Open →"}
                </button>
              </div>
            </Card>
          );
        })}
      </div>

      {open && (
        <Card className="mt-4" hover={false}>
          <div className="flex items-center justify-between mb-4">
            <CardTitle>{open === "battery" ? "Battery & Charging Report" : "Task Fulfillment Report"}</CardTitle>
            <button onClick={() => setOpen(null)} className="text-ink-faint hover:text-ink">
              <X className="w-4 h-4" />
            </button>
          </div>
          {open === "battery" ? <BatteryDetail report={batteryReport} /> : <TaskDetail report={taskReport} />}
        </Card>
      )}

      <div className="mt-4 flex items-center justify-between card glass-panel !p-3">
        <div className="flex items-center gap-2 text-xs text-ink-soft">
          <Printer className="w-3.5 h-3.5 text-ink-faint" />
          Reports are generated from the live simulation.
        </div>
        <StatusBadge label={`${summary.enRoute} AGVs active`} tone="green" />
      </div>
    </div>
  );
}

function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-500/10 border border-line/60 px-3 py-2">
      <div className="text-[9px] font-mono uppercase tracking-wide text-ink-faint">{label}</div>
      <div className="text-sm font-bold text-ink mt-0.5">{value}</div>
    </div>
  );
}

function BatteryDetail({ report }: { report: BatteryReport }) {
  const busyCount = report.stations.filter((s) => s.busy).length;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <MiniStat label="Fleet size" value={`${report.total}`} />
        <MiniStat label="Avg battery" value={`${report.avgBattery.toFixed(1)}%`} />
        <MiniStat label="Charging" value={`${report.charging}`} />
        <MiniStat label="Routing" value={`${report.routing}`} />
        <MiniStat label="Low (≤20%)" value={`${report.low}`} />
      </div>

      <div>
        <div className="text-[9px] font-mono text-ink-faint uppercase tracking-wide mb-2">Station utilization — {busyCount}/{report.stations.length} busy</div>
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          {report.stations.map((s) => (
            <div key={s.id} className={`rounded-xl border px-3 py-2 ${s.busy ? "border-emerald-500/30 bg-emerald-500/10" : "border-line/60 bg-slate-500/10"}`}>
              <div className="flex items-center justify-between text-[10px] font-mono">
                <span className="text-ink-soft">{s.id}</span>
                <span className={s.busy ? "text-emerald-400 font-semibold" : "text-ink-faint"}>{s.busy ? "busy" : "free"}</span>
              </div>
              {s.routing > 0 && <div className="text-[9px] font-mono text-amber-400 mt-0.5">{s.routing} routing</div>}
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

function TaskDetail({ report }: { report: TaskReport }) {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <MiniStat label="Total" value={`${report.total}`} />
        <MiniStat label="Pending" value={`${report.pending}`} />
        <MiniStat label="Active" value={`${report.active}`} />
        <MiniStat label="Completed" value={`${report.completed}`} />
        <MiniStat label="Completion rate" value={`${report.completionRate}%`} />
        <MiniStat label="Avg duration" value={report.avgMinutes !== null ? `${report.avgMinutes.toFixed(1)}m` : "—"} />
      </div>

      <div className="flex items-center gap-6 text-[10px] font-mono text-ink-soft">
        <span>Completed last hour: <span className="font-semibold text-ink">{report.lastHour}</span></span>
        <span>Completed last 24h: <span className="font-semibold text-ink">{report.lastDay}</span></span>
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
  return new Date(ts * 1000).toISOString().slice(11, 19);
}
