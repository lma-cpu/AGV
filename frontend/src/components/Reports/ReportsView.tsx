import { useMemo } from "react";
import { Download, FileSpreadsheet, FileText, Printer } from "lucide-react";
import { useStore } from "../../stores/useStore";
import { Card, CardTitle, PageHeader, StatusBadge, Stat } from "../ui/ui";

const REPORTS = [
  { key: "shift", label: "Shift Operations Summary", desc: "AGV movements, tasks executed and delays for the current shift.", accent: true },
  { key: "battery", label: "Battery & Charging Report", desc: "Battery levels, charging sessions and station utilization." },
  { key: "congestion", label: "Congestion Analysis", desc: "Lane load, hotspots and recommended re-routing actions." },
  { key: "efficiency", label: "Fleet Efficiency Report", desc: "Utilization, average speed and route efficiency metrics." },
  { key: "maintenance", label: "Maintenance Log", desc: "Vehicles in maintenance and downtime summaries." },
  { key: "tasks", label: "Task Fulfillment Report", desc: "Throughput, completion rates and SLA adherence." },
];

export default function ReportsView() {
  const { fleet, events, tasks } = useStore();

  const summary = useMemo(() => {
    const enRoute = fleet.filter((a) => a.status === "en_route").length;
    const avgBattery = fleet.length ? fleet.reduce((s, a) => s + a.battery, 0) / fleet.length : 0;
    const totalTasks = tasks.pending.length + tasks.active.length + tasks.completed.length;
    const warnings = events.filter((e) => e.severity !== "info").length;
    return { fleet: fleet.length, enRoute, avgBattery, totalTasks, warnings };
  }, [fleet, events, tasks]);

  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        eyebrow="Documents & Exports"
        title="Reports"
        subtitle="Generated summaries of fleet operations and yard activity"
        right={
          <div className="flex items-center gap-2">
            <StatusBadge label="auto-generated" tone="blue" />
            <button className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-navy text-white text-xs font-medium hover:opacity-90 transition-opacity">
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

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {REPORTS.map((r) => (
          <Card key={r.key} className="flex flex-col">
            <div className="flex items-start justify-between gap-3">
              <span className={`p-2.5 rounded-xl ${r.accent ? "bg-accent-soft text-accent-strong" : "bg-slate-50 text-slate-500"}`}>
                <FileText className="w-4 h-4" />
              </span>
              <button
                className="flex items-center gap-1 text-[10px] font-mono text-ink-faint hover:text-ink transition-colors"
                title={`Download ${r.label}`}
              >
                <Download className="w-3 h-3" /> PDF
              </button>
            </div>
            <CardTitle className="mt-3">{r.label}</CardTitle>
            <p className="mt-1 text-xs text-ink-soft leading-relaxed flex-1">{r.desc}</p>
            <div className="mt-3 pt-3 border-t border-line flex items-center justify-between">
              <span className="text-[9px] font-mono text-ink-faint uppercase tracking-wide">Updated just now</span>
              <button className="text-[10px] font-mono text-accent-strong hover:underline">Open →</button>
            </div>
          </Card>
        ))}
      </div>

      <div className="mt-4 flex items-center justify-between card !p-3">
        <div className="flex items-center gap-2 text-xs text-ink-soft">
          <Printer className="w-3.5 h-3.5 text-ink-faint" />
          Reports are generated from live telemetry. Schedule automated delivery from <span className="font-mono text-ink">Settings → Notifications</span>.
        </div>
        <StatusBadge label={`${summary.enRoute} AGVs active`} tone="green" />
      </div>
    </div>
  );
}
