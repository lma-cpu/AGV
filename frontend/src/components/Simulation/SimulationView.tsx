import { useEffect, useState } from "react";
import { Loader2, Play, RotateCw, Timer, ChevronDown } from "lucide-react";
import { Card, CardTitle, PageHeader, StatusBadge, GlowButton } from "../ui/ui";
import { useStore } from "../../stores/useStore";
import { configureSim } from "../../api/sim";
import { apiReq } from "../../api/request";
import { DEFAULT_LOW_BATTERY_THRESHOLD } from "../../helpers/battery";
import { formatSimClock } from "../../helpers/time";
import type { ScenarioSpec } from "../../types";

const DEFAULT_SPEC: ScenarioSpec = {
  name: "Live scenario",
  fleet_size: 12,
  crane_count: 2,
  battery_threshold: DEFAULT_LOW_BATTERY_THRESHOLD,
  charge_rate: 8.0,
  battery_drain_rate: 0.25,
  agv_speed: 2.0,
  algorithm: "astar",
  assignment_policy: "prolog",
  congestion_sensitivity: 0.15,
  reservation_margin_s: 6.0,
  charging_stations: ["Charge-1", "Charge-2", "Charge-3", "Charge-4"],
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
  agv_cost_per_hour: 25.0,
  energy_cost_per_battery_pct: 0.05,
  container_seed: null,
};

const SPEEDS = [1, 5, 10];

/* Per-node default container stock — mirrors backend/inventory.py
 * DEFAULT_COUNTS so the fields start filled like the other builder cards. */
const CONTAINER_STOCK_NODES = ["QC-1", "QC-2", "QC-3", "Gate", "a-entry", "b-entry", "c-entry", "d-entry", "e-entry", "f-entry", "Yard"] as const;
const DEFAULT_CONTAINER_STOCK: Record<string, number> = {
  "QC-1": 24,
  "QC-2": 24,
  "QC-3": 24,
  Gate: 18,
  "a-entry": 10,
  "b-entry": 10,
  "c-entry": 10,
  "d-entry": 10,
  "e-entry": 10,
  "f-entry": 10,
  Yard: 14,
};
const defaultSeedValues = (): Record<string, string> =>
  Object.fromEntries(CONTAINER_STOCK_NODES.map((n) => [n, String(DEFAULT_CONTAINER_STOCK[n])]));

const tasksToText = (tasks: string[][]) => tasks.map((t) => t.join(",")).join("\n");

export default function SimulationView() {
  const { simTime, activeSpec, setActiveSpec, simSpeed, setSimSpeed, engineVersion, pushToast, batteryThreshold } = useStore();
  const [spec, setSpec] = useState<ScenarioSpec>(() => ({
    ...(activeSpec ?? DEFAULT_SPEC),
    battery_threshold: activeSpec?.battery_threshold ?? batteryThreshold,
    algorithm: "astar",
  }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [taskListText, setTaskListText] = useState("");
  const [resetArmed, setResetArmed] = useState(false);
  const [seedOpen, setSeedOpen] = useState(false);
  const [seedValues, setSeedValues] = useState<Record<string, string>>(defaultSeedValues);

  const buildContainerSeed = (): Record<string, number> | null => {
    const out: Record<string, number> = {};
    let any = false;
    for (const node of CONTAINER_STOCK_NODES) {
      const raw = seedValues[node];
      if (raw !== undefined && raw !== "") {
        const n = Number(raw);
        if (Number.isFinite(n) && n >= 0) {
          out[node] = Math.floor(n);
          any = true;
        }
      }
    }
    return any ? out : null;
  };

  const speed = simSpeed;

  useEffect(() => {
    if (activeSpec) {
      setSpec({ ...activeSpec, algorithm: "astar" });
      setTaskListText(tasksToText(activeSpec.task_list ?? []));
    }
  }, [activeSpec]);

  const setNum = (key: keyof ScenarioSpec, value: string) =>
    setSpec((s) => {
      const n = Number(value);
      return { ...s, [key]: value !== "" && Number.isFinite(n) ? n : s[key] };
    });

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

  const changeSpeed = async (v: number) => {
    setSimSpeed(v);
    try {
      await apiReq("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ simulation_speed: v }),
      });
    } catch {
      // non-fatal
    }
  };

  const handleApply = async () => {
    setBusy(true);
    setError("");
    try {
      const container_seed = buildContainerSeed();
      // Continuous (arrival) mode generates tasks indefinitely for every idle
      // AGV; task_count=0 means "unlimited" on the engine. A finite task_count
      // (e.g. the default 12) would cap total generated tasks and leave the
      // surplus AGVs with no work in larger fleets.
      const payload: ScenarioSpec = {
        ...spec,
        container_seed,
        algorithm: "astar",
        task_count: spec.task_mode === "arrival" ? 0 : spec.task_count,
      };
      const res = await configureSim(payload);
      setActiveSpec(res.spec);
      pushToast("Scenario applied — the live app has been reconfigured.", "success");
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      pushToast(`Scenario rejected: ${msg}`, "error");
    } finally {
      setBusy(false);
    }
  };

  const handleReset = () => {
    if (!resetArmed) {
      setResetArmed(true);
      setTimeout(() => setResetArmed(false), 3000);
      return;
    }
    setResetArmed(false);
    setSpec({ ...DEFAULT_SPEC, battery_threshold: useStore.getState().batteryThreshold });
    setTaskListText("");
    setSeedValues(defaultSeedValues());
    pushToast("Form restored to defaults (not yet applied).", "info");
  };

  return (
    <div className="w-[min(1280px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        right={
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1.5 text-xs font-mono text-emerald-600">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> running
            </span>
            <div className="flex items-center gap-2 md:hidden">
              <span className="flex items-center gap-1 px-2 py-1 rounded-lg bg-navy text-white text-[13px] font-dot tabular-nums">
                <Timer className="w-3 h-3" /> {formatSimClock(simTime)}
              </span>
              <select
                value={speed}
                onChange={(e) => changeSpeed(Number(e.target.value))}
                title="Simulation speed"
                className="text-[13px] font-mono bg-slate-500/10 border border-line/60 rounded-lg px-1.5 py-1 focus:outline-none focus:ring-2 focus:ring-accent/30 text-ink"
              >
                {SPEEDS.map((s) => (
                  <option key={s} value={s} className="bg-navy text-ink">{s}x</option>
                ))}
              </select>
            </div>
            <StatusBadge label={`engine ${engineVersion || "…"}`} tone="blue" />
          </div>
        }
      />

      {error && (
        <div className="mb-4 px-3 py-2 rounded-xl bg-rose-50 border border-rose-500/30 text-xs text-rose-600 font-mono">
          {error}
        </div>
      )}

      {/* Builder — grouped cards, two-column layout on xl+ */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        {/* ---- Left column ---- */}
        <div className="space-y-4">
          <Card hover={false}>
            <CardTitle>AGV Fleet</CardTitle>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <NumField label="AGVs" value={spec.fleet_size} min={6} max={100} step={1} onChange={(v) => setNum("fleet_size", v)} />
              <NumField label="Cranes" value={spec.crane_count} min={1} max={50} step={1} onChange={(v) => setNum("crane_count", v)} />
              <NumField label="Speed m/s" value={spec.agv_speed} min={0.5} max={8} step={0.5} onChange={(v) => setNum("agv_speed", v)} />
              <NumField label="Battery %" value={spec.battery_threshold} min={0} max={100} step={1} onChange={(v) => setNum("battery_threshold", v)} />
            </div>
          </Card>

          <Card hover={false}>
            <CardTitle>Operating Costs</CardTitle>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <NumField label="$/AGV/hr" value={spec.agv_cost_per_hour} min={0} max={500} step={1} onChange={(v) => setNum("agv_cost_per_hour", v)} />
              <NumField label="$/batt%" value={spec.energy_cost_per_battery_pct} min={0} max={10} step={0.01} onChange={(v) => setNum("energy_cost_per_battery_pct", v)} />
            </div>
          </Card>
        </div>

        {/* ---- Right column ---- */}
        <div className="space-y-4">
          <Card hover={false}>
            <CardTitle>Battery & Charge</CardTitle>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <NumField label="Charge %/s" value={spec.charge_rate} min={0.1} max={50} step={0.5} onChange={(v) => setNum("charge_rate", v)} />
              <NumField label="Drain %/s" value={spec.battery_drain_rate} min={0.01} max={5} step={0.05} onChange={(v) => setNum("battery_drain_rate", v)} />
              <SelectField
                label="Task mode"
                value={spec.task_mode}
                options={[["arrival", "Continuous"], ["list", "Fixed list"]]}
                onChange={(v) => setSpec((s) => ({ ...s, task_mode: v as ScenarioSpec["task_mode"] }))}
              />
              <NumField label="Reservation s" value={spec.reservation_margin_s} min={0} max={60} step={1} onChange={(v) => setNum("reservation_margin_s", v)} />
            </div>
          </Card>

          <Card hover={false}>
            <CardTitle>Assignment</CardTitle>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <div>
                <label className="text-[10px] font-mono uppercase tracking-wider text-ink-faint block mb-1">Algorithm</label>
                <div className="rounded-lg bg-slate-50 border border-line px-2 py-1.5 text-[11px] font-mono text-ink-soft">A*</div>
              </div>
              <SelectField
                label="Assignment"
                value={spec.assignment_policy}
                options={[
                  ["first_idle", "First idle"],
                  ["nearest", "Nearest"],
                  ["highest_battery", "Highest battery"],
                  ["round_robin", "Round robin"],
                  ["prolog", "Prolog dispatch"],
                ]}
                onChange={(v) => setSpec((s) => ({ ...s, assignment_policy: v as ScenarioSpec["assignment_policy"] }))}
              />
                {spec.task_mode !== "arrival" && (
                  <NumField label="Task count" value={spec.task_count} min={1} max={500} step={1} onChange={(v) => setNum("task_count", v)} />
                )}
              </div>
            {spec.task_mode === "list" && (
              <div className="mt-2">
                <FieldLabel>Task list (pickup,dropoff per line)</FieldLabel>
                <textarea
                  value={taskListText}
                  onChange={(e) => patchTaskList(e.target.value)}
                  rows={4}
                  placeholder={"QC-1,a-entry\nQC-2,e-entry\nGate,Yard"}
                  className={`${inputCls} font-mono text-[13px]`}
                />
              </div>
            )}
          </Card>
        </div>
      </div>

      {/* Container Stock */}
      <Card hover={false} className="mt-4">
        <button
          onClick={() => setSeedOpen((v) => !v)}
          className="w-full flex items-center justify-between"
        >
          <CardTitle>Container Stock</CardTitle>
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${seedOpen ? "rotate-180" : ""}`} />
        </button>
        {seedOpen && (
          <div className="mt-3">
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6 gap-2">
              {CONTAINER_STOCK_NODES.map((node) => (
                <NumField
                  key={node}
                  label={node}
                  value={seedValues[node] ?? ""}
                  min={0}
                  max={200}
                  step={1}
                  onChange={(v) => setSeedValues((s) => ({ ...s, [node]: v }))}
                />
              ))}
            </div>
          </div>
        )}
      </Card>

      {/* Apply — pinned at bottom */}
      <div className="mt-4">
        <GlowButton
          onClick={handleApply}
          disabled={busy}
          className="w-full px-3 py-2.5 text-xs"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
          {busy ? "Reconfiguring…" : "Apply scenario to live app"}
        </GlowButton>
        <div className="mt-2 flex justify-end">
          <button
            onClick={handleReset}
            className={`flex items-center gap-1 text-xs font-mono transition-colors ${
              resetArmed ? "text-rose-600 dark:text-rose-400 font-semibold" : "text-ink-faint hover:text-ink"
            }`}
          >
            <RotateCw className="w-3 h-3" /> {resetArmed ? "Click again to confirm" : "Restore defaults"}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Form field helpers                                                  */
/* ------------------------------------------------------------------ */

const inputCls =
  "w-full px-2.5 py-1.5 text-xs bg-slate-500/10 border border-line/60 rounded-lg focus:outline-none focus:ring-2 focus:ring-accent/30 text-ink";

function FieldLabel({ children }: { children: string }) {
  return <div className="mb-1 text-[11px] font-mono uppercase tracking-[0.12em] text-ink-faint">{children}</div>;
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
  value: number | string;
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
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === "") {
            onChange("");
            return;
          }
          const n = Number(raw);
          onChange(String(Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : raw));
        }}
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
          <option key={v} value={v} className="bg-navy text-ink">{l}</option>
        ))}
      </select>
    </label>
  );
}
