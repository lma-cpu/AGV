import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  CheckCircle2,
  Download,
  FlaskConical,
  GitCompareArrows,
  Loader2,
  MonitorPlay,
  Play,
  Plus,
  RotateCw,
  Trash2,
} from "lucide-react";
import { Card, CardLabel, CardTitle, PageHeader, StatusBadge } from "../ui/ui";
import { AreaChart } from "../dashboard/charts";
import * as plannerApi from "../../api/planner";
import ScenarioReplay from "./ScenarioReplay";
import type {
  AggregatedKpis,
  CompareResult,
  CompareRow,
  RecordingMeta,
  ScenarioListItem,
  ScenarioSpec,
} from "../../types";

const CHARGING_STATIONS = ["Charge-1", "Charge-2", "Charge-3", "Charge-4"];

const SWEEP_PARAMS: { key: keyof ScenarioSpec; label: string; suffix: string }[] = [
  { key: "fleet_size", label: "Fleet size", suffix: "AGVs" },
  { key: "crane_count", label: "Crane count", suffix: "cranes" },
  { key: "battery_threshold", label: "Battery threshold", suffix: "%" },
  { key: "charge_rate", label: "Charge rate", suffix: "%/s" },
  { key: "battery_drain_rate", label: "Drain rate", suffix: "%/s" },
  { key: "agv_speed", label: "AGV speed", suffix: "m/s" },
  { key: "congestion_sensitivity", label: "Congestion sensitivity", suffix: "" },
  { key: "task_arrival_rate", label: "Arrival rate", suffix: "tasks/min" },
  { key: "task_count", label: "Task count", suffix: "tasks" },
];

const DEFAULT_SPEC: ScenarioSpec = {
  name: "Baseline scenario",
  fleet_size: 8,
  crane_count: 2,
  battery_threshold: 35.0,
  charge_rate: 8.0,
  battery_drain_rate: 0.25,
  agv_speed: 2.0,
  algorithm: "astar",
  assignment_policy: "first_idle",
  congestion_sensitivity: 0.15,
  reservation_margin_s: 6.0,
  charging_stations: [...CHARGING_STATIONS],
  closed_edges: [],
  task_mode: "arrival",
  task_list: [],
  task_arrival_rate: 1.0,
  task_count: 12,
  seeds: 1,
  sim_time_cap: 7200.0,
  warmup_s: 60.0,
  stall_detect_s: 300.0,
  timeline_step_s: 30.0,
  record_interval_s: 0.5,
  agv_cost_per_hour: 25.0,
  energy_cost_per_battery_pct: 0.05,
};

const KPI_COLUMNS: { key: keyof AggregatedKpis; label: string; fmt: (v: number) => string }[] = [
  { key: "completion_rate", label: "Completion", fmt: (v) => `${v.toFixed(0)}%` },
  { key: "moves_per_hour", label: "Throughput", fmt: (v) => v.toFixed(1) },
  { key: "avg_task_latency_s", label: "Latency", fmt: (v) => fmtDur(v) },
  { key: "utilization_pct", label: "Utilization", fmt: (v) => `${v.toFixed(0)}%` },
  { key: "downtime_pct", label: "Downtime", fmt: (v) => `${v.toFixed(1)}%` },
  { key: "disabled_count", label: "Disabled", fmt: (v) => `${v.toFixed(0)}` },
  { key: "rescue_count", label: "Rescues", fmt: (v) => `${v.toFixed(0)}` },
  { key: "avg_rescue_recovery_s", label: "Recovery", fmt: (v) => fmtDur(v) },
  { key: "avg_queue_depth", label: "Max queue", fmt: (v) => v.toFixed(1) },
  { key: "cost_per_move", label: "Cost / move", fmt: (v) => `$${v.toFixed(2)}` },
  { key: "fleet_cost", label: "Fleet cost", fmt: (v) => `$${v.toFixed(0)}` },
  { key: "energy_cost", label: "Energy cost", fmt: (v) => `$${v.toFixed(0)}` },
];

function fmtDur(s: number): string {
  if (!s) return "—";
  if (s < 60) return `${s.toFixed(0)}s`;
  return `${(s / 60).toFixed(1)}m`;
}

function fmtTs(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(11, 19);
}

function downloadText(filename: string, content: string) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function PlannerView() {
  const [spec, setSpec] = useState<ScenarioSpec>({ ...DEFAULT_SPEC });
  const [scenarios, setScenarios] = useState<ScenarioListItem[]>([]);
  const [compare, setCompare] = useState<CompareResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [sweepParam, setSweepParam] = useState<keyof ScenarioSpec>("fleet_size");
  const [sweepValues, setSweepValues] = useState("4,6,8,10,12");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [closedEdgesText, setClosedEdgesText] = useState("");
  const [taskListText, setTaskListText] = useState("QC-1,a-entry\nQC-2,e-entry\nQC-3,f-entry\nGate,Yard");
  const [watching, setWatching] = useState<RecordingMeta | null>(null);

  const load = async () => {
    const list = await plannerApi.listScenarios();
    setScenarios(list);
    setSelected(new Set());
  };

  useEffect(() => {
    plannerApi.listScenarios().then(setScenarios).catch((e) => setError(String(e)));
  }, []);

  const setNum = (key: keyof ScenarioSpec, value: string) =>
    setSpec((s) => ({ ...s, [key]: Number(value) }));

  const patchClosedEdges = (text: string) => {
    setClosedEdgesText(text);
    setSpec((s) => ({
      ...s,
      closed_edges: text
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => l.split(",").map((p) => p.trim()).filter(Boolean)),
    }));
  };

  const patchTaskList = (text: string) => {
    setTaskListText(text);
    setSpec((s) => ({
      ...s,
      task_list: text
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => l.split(",").map((p) => p.trim()).filter(Boolean)),
    }));
  };

  const toggleStation = (id: string) =>
    setSpec((s) => ({
      ...s,
      charging_stations: s.charging_stations.includes(id)
        ? s.charging_stations.filter((x) => x !== id)
        : [...s.charging_stations, id],
    }));

  const toggleSelected = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const run = async (fn: () => Promise<unknown>, label: string) => {
    setBusy(label);
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleCreate = () =>
    run(async () => {
      const { id } = await plannerApi.createScenario(spec);
      await plannerApi.runScenario(id);
    }, "create");

  const handleRun = (id: string) => run(() => plannerApi.runScenario(id), id);

  const handleDelete = (id: string) =>
    run(async () => {
      await plannerApi.deleteScenario(id);
    }, id);

  const handleExport = (id: string) =>
    plannerApi.exportScenario(id).then(({ filename, content }) => downloadText(filename, content));

  const handleSweep = () =>
    run(async () => {
      const values = sweepValues.split(",").map((v) => v.trim()).filter(Boolean).map(Number);
      const res = await plannerApi.sweepScenarios(spec, String(sweepParam), values);
      setCompare(res);
    }, "sweep");

  const handleCompare = () =>
    run(async () => {
      const res = await plannerApi.compareScenarios([...selected]);
      setCompare(res);
    }, "compare");

  return (
    <div className="w-[min(1280px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        eyebrow="Headless what-if engine"
        title="Planner"
        subtitle="Parameterize a simulation run, compare fleet configurations and export KPIs"
        right={
          <div className="flex items-center gap-2">
            <StatusBadge label="engine 1.0.0" tone="blue" />
            {busy && (
              <StatusBadge label={`${busy} running…`} tone="amber" />
            )}
          </div>
        }
      />

      {error && (
        <div className="mb-4 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-600 font-mono">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Builder */}
        <Card className="xl:col-span-4" hover={false}>
          <div className="flex items-center justify-between mb-4">
            <div>
              <CardLabel>Scenario builder</CardLabel>
              <CardTitle className="mt-0.5">Configure run</CardTitle>
            </div>
            <button
              onClick={() => {
                setSpec({ ...DEFAULT_SPEC });
                setClosedEdgesText("");
                setTaskListText("");
              }}
              className="flex items-center gap-1 text-[10px] font-mono text-ink-faint hover:text-ink"
            >
              <RotateCw className="w-3 h-3" /> Reset
            </button>
          </div>

          <div className="space-y-4">
            <div>
              <FieldLabel>Scenario name</FieldLabel>
              <input
                value={spec.name}
                onChange={(e) => setSpec((s) => ({ ...s, name: e.target.value }))}
                className={inputCls}
              />
            </div>

            <div>
              <FieldLabel>Fleet & charging</FieldLabel>
              <div className="grid grid-cols-2 gap-2">
                <NumField label="AGVs" value={spec.fleet_size} min={1} max={40} step={1} onChange={(v) => setNum("fleet_size", v)} />
                <NumField label="Cranes" value={spec.crane_count} min={0} max={8} step={1} onChange={(v) => setNum("crane_count", v)} />
                <NumField label="Battery %" value={spec.battery_threshold} min={0} max={100} step={1} onChange={(v) => setNum("battery_threshold", v)} />
                <NumField label="Charge %/s" value={spec.charge_rate} min={0.1} max={50} step={0.5} onChange={(v) => setNum("charge_rate", v)} />
                <NumField label="Drain %/s" value={spec.battery_drain_rate} min={0.01} max={5} step={0.05} onChange={(v) => setNum("battery_drain_rate", v)} />
                <NumField label="Speed m/s" value={spec.agv_speed} min={0.5} max={8} step={0.5} onChange={(v) => setNum("agv_speed", v)} />
              </div>
              <div className="mt-2 space-y-1">
                {CHARGING_STATIONS.map((s) => (
                  <label key={s} className="flex items-center gap-2 text-[11px] text-ink-soft">
                    <input
                      type="checkbox"
                      checked={spec.charging_stations.includes(s)}
                      onChange={() => toggleStation(s)}
                      className="accent-[var(--color-accent)]"
                    />
                    <span className="font-mono">{s}</span>
                  </label>
                ))}
              </div>
            </div>

            <div>
              <FieldLabel>Routing</FieldLabel>
              <div className="grid grid-cols-2 gap-2">
                <SelectField
                  label="Algorithm"
                  value={spec.algorithm}
                  options={[["astar", "A*"], ["dijkstra", "Dijkstra"]]}
                  onChange={(v) => setSpec((s) => ({ ...s, algorithm: v as ScenarioSpec["algorithm"] }))}
                />
                <SelectField
                  label="Assignment"
                  value={spec.assignment_policy}
                  options={[
                    ["first_idle", "First idle"],
                    ["nearest", "Nearest"],
                    ["highest_battery", "Highest battery"],
                    ["round_robin", "Round robin"],
                  ]}
                  onChange={(v) => setSpec((s) => ({ ...s, assignment_policy: v as ScenarioSpec["assignment_policy"] }))}
                />
                <NumField label="Congestion" value={spec.congestion_sensitivity} min={0} max={1} step={0.05} onChange={(v) => setNum("congestion_sensitivity", v)} />
                <NumField label="Reservation s" value={spec.reservation_margin_s} min={0} max={60} step={1} onChange={(v) => setNum("reservation_margin_s", v)} />
              </div>
            </div>

            <div>
              <FieldLabel>Tasks</FieldLabel>
              <div className="grid grid-cols-2 gap-2">
                <SelectField
                  label="Mode"
                  value={spec.task_mode}
                  options={[["arrival", "Stochastic arrival"], ["list", "Fixed list"]]}
                  onChange={(v) => setSpec((s) => ({ ...s, task_mode: v as ScenarioSpec["task_mode"] }))}
                />
                {spec.task_mode === "arrival" ? (
                  <>
                    <NumField label="Rate /min" value={spec.task_arrival_rate} min={0.1} max={30} step={0.5} onChange={(v) => setNum("task_arrival_rate", v)} />
                    <NumField label="Count" value={spec.task_count} min={1} max={500} step={1} onChange={(v) => setNum("task_count", v)} />
                  </>
                ) : null}
              </div>
              {spec.task_mode === "list" ? (
                <div className="mt-2">
                  <FieldLabel>Task list (pickup,dropoff per line)</FieldLabel>
                  <textarea value={taskListText} onChange={(e) => patchTaskList(e.target.value)} rows={4} className={`${inputCls} font-mono text-[11px]`} />
                </div>
              ) : null}
            </div>

            <div>
              <FieldLabel>Timing</FieldLabel>
              <div className="grid grid-cols-2 gap-2">
                <NumField label="Sim cap s" value={spec.sim_time_cap} min={60} max={86400} step={60} onChange={(v) => setNum("sim_time_cap", v)} />
                <NumField label="Warmup s" value={spec.warmup_s} min={0} max={86400} step={60} onChange={(v) => setNum("warmup_s", v)} />
                <NumField label="Stall detect s" value={spec.stall_detect_s} min={10} max={86400} step={30} onChange={(v) => setNum("stall_detect_s", v)} />
                <NumField label="Seeds" value={spec.seeds} min={1} max={10} step={1} onChange={(v) => setNum("seeds", v)} />
              </div>
            </div>

            <div>
              <FieldLabel>Closed edges (n1,n2 per line)</FieldLabel>
              <textarea value={closedEdgesText} onChange={(e) => patchClosedEdges(e.target.value)} rows={2} placeholder="e.g. QC-1,M-1" className={`${inputCls} font-mono text-[11px]`} />
            </div>

            <div>
              <FieldLabel>Costs</FieldLabel>
              <div className="grid grid-cols-2 gap-2">
                <NumField label="$/AGV/hr" value={spec.agv_cost_per_hour} min={0} max={500} step={1} onChange={(v) => setNum("agv_cost_per_hour", v)} />
                <NumField label="$/batt%" value={spec.energy_cost_per_battery_pct} min={0} max={10} step={0.01} onChange={(v) => setNum("energy_cost_per_battery_pct", v)} />
              </div>
            </div>

            <button
              onClick={handleCreate}
              disabled={busy !== null}
              className="w-full flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-navy text-white text-xs font-semibold hover:opacity-90 transition-opacity disabled:opacity-50"
            >
              {busy === "create" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
              Save & run scenario
            </button>
          </div>
        </Card>

        {/* Right column */}
        <div className="xl:col-span-8 space-y-4">
          {/* Scenarios */}
          <Card hover={false}>
            <div className="flex items-center justify-between mb-3">
              <div>
                <CardLabel>Saved configurations</CardLabel>
                <CardTitle className="mt-0.5">Scenarios</CardTitle>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setCompare(null)}
                  disabled={busy !== null}
                  className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-line text-[10px] font-mono text-ink-soft hover:bg-slate-50 disabled:opacity-50"
                >
                  <RotateCw className="w-3 h-3" /> Refresh
                </button>
                <button
                  onClick={handleCompare}
                  disabled={busy !== null || selected.size === 0}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-accent text-white text-[11px] font-semibold hover:opacity-90 disabled:opacity-40"
                >
                  <GitCompareArrows className="w-3.5 h-3.5" /> Compare ({selected.size})
                </button>
              </div>
            </div>

            {scenarios.length === 0 ? (
              <div className="py-10 text-center text-xs text-ink-faint font-mono">
                No scenarios yet — configure and run one on the left.
              </div>
            ) : (
              <div className="space-y-2">
                {scenarios.map((s) => (
                  <ScenarioRow
                    key={s.id}
                    item={s}
                    busy={busy}
                    selected={selected.has(s.id)}
                    onToggle={() => toggleSelected(s.id)}
                    onRun={() => handleRun(s.id)}
                    onDelete={() => handleDelete(s.id)}
                    onExport={() => handleExport(s.id)}
                    onWatch={s.latest?.recording ? () => setWatching(s.latest!.recording!) : undefined}
                  />
                ))}
              </div>
            )}
          </Card>

          {/* Sweep */}
          <Card hover={false}>
            <div className="flex items-center justify-between mb-3">
              <div>
                <CardLabel>Parameter sweep</CardLabel>
                <CardTitle className="mt-0.5">Vary one knob</CardTitle>
              </div>
              <FlaskConical className="w-4 h-4 text-ink-faint" />
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <FieldLabel>Parameter</FieldLabel>
                <select value={String(sweepParam)} onChange={(e) => setSweepParam(e.target.value as keyof ScenarioSpec)} className={inputCls}>
                  {SWEEP_PARAMS.map((p) => (
                    <option key={p.key} value={String(p.key)}>{p.label}</option>
                  ))}
                </select>
              </div>
              <div className="flex-1 min-w-40">
                <FieldLabel>Values (comma-separated)</FieldLabel>
                <input value={sweepValues} onChange={(e) => setSweepValues(e.target.value)} className={inputCls} />
              </div>
              <button
                onClick={handleSweep}
                disabled={busy !== null}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-navy text-white text-xs font-semibold hover:opacity-90 disabled:opacity-50"
              >
                {busy === "sweep" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
                Run sweep
              </button>
            </div>
          </Card>

          {/* Results */}
          {compare && <CompareTable compare={compare} />}
        </div>
      </div>

      {watching && (
        <ScenarioReplay meta={watching} onClose={() => setWatching(null)} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Sub-components                                                      */
/* ------------------------------------------------------------------ */

function ScenarioRow({
  item,
  busy,
  selected,
  onToggle,
  onRun,
  onDelete,
  onExport,
  onWatch,
}: {
  item: ScenarioListItem;
  busy: string | null;
  selected: boolean;
  onToggle: () => void;
  onRun: () => void;
  onDelete: () => void;
  onExport: () => void;
  onWatch?: () => void;
}) {
  const agg = item.latest?.aggregated;
  return (
    <div className="rounded-xl border border-line bg-slate-50/40 px-3 py-2.5">
      <div className="flex items-center gap-3">
        <button
          onClick={onToggle}
          className={`w-4 h-4 shrink-0 rounded border flex items-center justify-center text-[10px] ${
            selected ? "bg-accent border-accent text-white" : "border-line text-transparent"
          }`}
          title="Add to comparison"
        >
          ✓
        </button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="text-xs font-semibold text-ink truncate">{item.name}</span>
            <span className="text-[9px] font-mono text-ink-faint">{fmtTs(item.created_at)}</span>
          </div>
          <div className="mt-0.5 text-[10px] font-mono text-ink-soft">
            {item.latest
              ? `${item.latest.spec.fleet_size} AGVs · ${item.latest.spec.task_mode} mode · ${item.latest.spec.algorithm}`
              : "Not run yet"}
          </div>
        </div>
        {item.latest && agg && (
          <div className="hidden md:flex items-center gap-2">
            <KpiChip label="Done" value={`${agg.completion_rate.mean.toFixed(0)}%`} tone="green" />
            <KpiChip label="Thru" value={agg.moves_per_hour.mean.toFixed(1)} />
            <KpiChip label="Lat" value={fmtDur(agg.avg_task_latency_s.mean)} />
            <KpiChip label="Resc" value={`${agg.rescue_count.mean.toFixed(0)}`} tone="amber" />
          </div>
        )}
        <div className="flex items-center gap-1">
          <IconBtn onClick={onRun} disabled={busy !== null} title="Run scenario" className="text-accent-strong hover:bg-accent-soft">
            {busy === item.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
          </IconBtn>
          {onWatch && (
            <IconBtn onClick={onWatch} disabled={busy !== null} title="Watch replay" className="text-accent-strong hover:bg-accent-soft">
              <MonitorPlay className="w-3.5 h-3.5" />
            </IconBtn>
          )}
          <IconBtn onClick={onExport} disabled={!item.latest || busy !== null} title="Export CSV">
            <Download className="w-3.5 h-3.5" />
          </IconBtn>
          <IconBtn onClick={onDelete} disabled={busy !== null} title="Delete" className="text-rose-500 hover:bg-rose-50">
            <Trash2 className="w-3.5 h-3.5" />
          </IconBtn>
        </div>
      </div>
    </div>
  );
}

function CompareTable({ compare }: { compare: CompareResult }) {
  const completionSeries = useMemo(
    () =>
      compare.rows.map((r) => ({
        name: r.name,
        line: r.timeline.map((p) => p.completed),
        sim: r.sim_seconds,
      })),
    [compare],
  );

  return (
    <Card hover={false}>
      <div className="flex items-center justify-between mb-3">
        <div>
          <CardLabel>Head-to-head</CardLabel>
          <CardTitle className="mt-0.5">KPI comparison</CardTitle>
        </div>
        <CheckCircle2 className="w-4 h-4 text-emerald-500" />
      </div>

      {compare.rows.length > 1 && (
        <div className="mb-4">
          <FieldLabel>Tasks completed over time</FieldLabel>
          <div className="space-y-3 mt-1">
            {completionSeries.map((c, i) => (
              <div key={c.name}>
                <div className="flex items-center justify-between text-[10px] font-mono text-ink-soft">
                  <span className="truncate">{c.name}</span>
                  <span className="text-ink">{c.line[c.line.length - 1] ?? 0} done · {fmtDur(c.sim)}</span>
                </div>
                <AreaChart data={c.line} height={54} stroke={strokeFor(i)} fill={strokeFor(i)} />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-slate-50/70 border-b border-line">
              <th className="text-left px-3 py-2 text-[10px] font-mono font-medium text-ink-faint uppercase tracking-wide">Scenario</th>
              {KPI_COLUMNS.map((c) => (
                <th key={c.key} className="text-right px-3 py-2 text-[10px] font-mono font-medium text-ink-faint uppercase tracking-wide whitespace-nowrap">
                  {c.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {compare.rows.map((r) => (
              <CompareRowView key={r.name + r.scenario_id} row={r} />
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function CompareRowView({ row }: { row: CompareRow }) {
  return (
    <tr className="border-b border-line">
      <td className="px-3 py-2.5">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-ink whitespace-nowrap">{row.name}</span>
          <span className="hidden md:flex items-center gap-1">
            {row.termination_reasons.map((r) => (
              <span key={r}>
                {r === "all_completed" ? (
                  <StatusBadge label="done" tone="green" />
                ) : r === "stalled" ? (
                  <StatusBadge label="stalled" tone="red" />
                ) : (
                  <StatusBadge label="time cap" tone="amber" />
                )}
              </span>
            ))}
          </span>
        </div>
        <div className="mt-0.5 text-[9px] font-mono text-ink-faint">
          {row.spec.fleet_size} AGVs · {row.spec.assignment_policy} · {row.spec.algorithm} · {row.wall_time_ms.toFixed(0)}ms
        </div>
      </td>
      {KPI_COLUMNS.map((c) => (
        <td key={c.key} className="px-3 py-2.5 text-right font-mono text-[11px] text-ink-soft whitespace-nowrap">
          {c.fmt(row.aggregated[c.key]?.mean ?? 0)}
        </td>
      ))}
    </tr>
  );
}

function strokeFor(i: number): string {
  return ["var(--color-accent)", "#34d399", "#f59e0b", "#f43f5e", "#6366f1"][i % 5];
}

/* ------------------------------------------------------------------ */
/* Form field helpers                                                  */
/* ------------------------------------------------------------------ */

const inputCls =
  "w-full px-2.5 py-1.5 text-xs bg-slate-50 border border-line rounded-lg focus:outline-none focus:ring-2 focus:ring-accent/30";

function FieldLabel({ children }: { children: string }) {
  return <div className="mb-1 text-[9px] font-mono uppercase tracking-[0.12em] text-ink-faint">{children}</div>;
}

function NumField({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: string) => void;
}) {
  return (
    <label className="block">
      <FieldLabel>{label}</FieldLabel>
      <input
        type="number"
        value={value}
        min={min}
        max={max}
        step={step}
        onChange={(e) => onChange(e.target.value)}
        className={inputCls}
      />
    </label>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: [string, string][];
  onChange: (v: string) => void;
}) {
  return (
    <label className="block">
      <FieldLabel>{label}</FieldLabel>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>{l}</option>
        ))}
      </select>
    </label>
  );
}

function KpiChip({ label, value, tone = "neutral" }: { label: string; value: string; tone?: string }) {
  const tones: Record<string, string> = {
    neutral: "bg-slate-100 text-slate-600",
    green: "bg-emerald-50 text-emerald-600",
    amber: "bg-amber-50 text-amber-600",
  };
  return (
    <span className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[10px] font-mono ${tones[tone]}`}>
      <span className="text-ink-faint">{label}</span>
      <span className="font-semibold">{value}</span>
    </span>
  );
}

function IconBtn({
  children,
  onClick,
  disabled,
  title,
  className = "text-ink-soft hover:bg-slate-100",
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  title: string;
  className?: string;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors disabled:opacity-30 ${className}`}
    >
      {children}
    </button>
  );
}
