import { useEffect, useState } from "react";
import { Loader2, Play, RotateCw, Timer } from "lucide-react";
import { Card, CardLabel, CardTitle, PageHeader, StatusBadge, GlowButton } from "../ui/ui";
import { useStore } from "../../stores/useStore";
import { configureSim } from "../../api/sim";
import { apiReq } from "../../api/request";
import { DEFAULT_LOW_BATTERY_THRESHOLD } from "../../helpers/battery";
import { formatSimClock } from "../../helpers/time";
import type { ScenarioSpec } from "../../types";

const CHARGING_STATIONS = ["Charge-1", "Charge-2", "Charge-3", "Charge-4"];

const DEFAULT_SPEC: ScenarioSpec = {
  name: "Live scenario",
  fleet_size: 8,
  crane_count: 2,
  battery_threshold: DEFAULT_LOW_BATTERY_THRESHOLD,
  charge_rate: 8.0,
  battery_drain_rate: 0.25,
  agv_speed: 2.0,
  algorithm: "astar",
  assignment_policy: "prolog",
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

const SPEEDS = [0.25, 0.5, 1, 2, 4];

const edgesToText = (edges: string[][]) => edges.map((e) => e.join(",")).join("\n");
const tasksToText = (tasks: string[][]) => tasks.map((t) => t.join(",")).join("\n");

export default function SimulationView() {
  const { simTime, activeSpec, setActiveSpec, simSpeed, setSimSpeed, engineVersion, pushToast } = useStore();
  const [spec, setSpec] = useState<ScenarioSpec>(() => ({ ...(activeSpec ?? DEFAULT_SPEC) }));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [closedEdgesText, setClosedEdgesText] = useState("");
  const [taskListText, setTaskListText] = useState("");
  const [resetArmed, setResetArmed] = useState(false);

  // Sim speed lives in the store so this select and the Settings slider can
  // never disagree (both previously kept independent local copies).
  const speed = simSpeed;

  useEffect(() => {
    if (activeSpec) {
      setSpec({ ...activeSpec });
      // Keep the raw textareas in lockstep with the spec — the task list used
      // to show sample rows that were never part of the actual payload.
      setClosedEdgesText(edgesToText(activeSpec.closed_edges ?? []));
      setTaskListText(tasksToText(activeSpec.task_list ?? []));
    }
  }, [activeSpec]);

  const setNum = (key: keyof ScenarioSpec, value: string) =>
    setSpec((s) => {
      const n = Number(value);
      return { ...s, [key]: value !== "" && Number.isFinite(n) ? n : s[key] };
    });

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
      const res = await configureSim(spec);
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

  // Two-step confirm — one accidental click on "Restore defaults" used to
  // wipe a carefully tuned scenario form with no way back.
  const handleReset = () => {
    if (!resetArmed) {
      setResetArmed(true);
      setTimeout(() => setResetArmed(false), 3000);
      return;
    }
    setResetArmed(false);
    setSpec({ ...DEFAULT_SPEC });
    setClosedEdgesText("");
    setTaskListText("");
    pushToast("Form restored to defaults (not yet applied).", "info");
  };

  return (
    <div className="w-[min(1280px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        eyebrow="Scenario-driven whole-app simulation"
        title="Simulation"
        subtitle="Tune the scenario and the entire app — maps, fleet, tasks and KPIs — reconfigures live"
        right={
          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1.5 text-[10px] font-mono text-emerald-600">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" /> running
            </span>
            {/* Clock + speed live in the global nav chip on md+ screens —
                showing them here too put two clocks on one screen. Phones
                (where the nav chip is hidden) still need local controls. */}
            <div className="flex items-center gap-2 md:hidden">
              <span className="flex items-center gap-1 px-2 py-1 rounded-lg bg-navy text-white text-[11px] font-mono tabular-nums">
                <Timer className="w-3 h-3" /> {formatSimClock(simTime)}
              </span>
              <select
                value={speed}
                onChange={(e) => changeSpeed(Number(e.target.value))}
                title="Simulation speed"
                className="text-[11px] font-mono bg-slate-500/10 border border-line/60 rounded-lg px-1.5 py-1 focus:outline-none focus:ring-2 focus:ring-accent/30 text-ink"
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

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        {/* Builder */}
        <Card className="xl:col-span-12" hover={false}>
          <div className="flex items-center justify-between mb-4">
            <div>
              <CardLabel>Scenario builder</CardLabel>
              <CardTitle className="mt-0.5">Configure live run</CardTitle>
            </div>
            <button
              onClick={handleReset}
              className={`flex items-center gap-1 text-[10px] font-mono transition-colors ${
                resetArmed ? "text-rose-600 dark:text-rose-400 font-semibold" : "text-ink-faint hover:text-ink"
              }`}
            >
              <RotateCw className="w-3 h-3" /> {resetArmed ? "Click again to confirm" : "Restore defaults"}
            </button>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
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
                    ["prolog", "Prolog dispatch"],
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
                  options={[["arrival", "Continuous"], ["list", "Fixed list"]]}
                  onChange={(v) => setSpec((s) => ({ ...s, task_mode: v as ScenarioSpec["task_mode"] }))}
                />
              {spec.task_mode === "arrival" ? (
                <>
                  <div className="col-span-2 text-[11px] text-ink-faint">
                    Tasks auto-generate while AGVs are idle, capped at Count.
                  </div>
                    <NumField label="Count" value={spec.task_count} min={1} max={500} step={1} onChange={(v) => setNum("task_count", v)} />
                    <NumField label="Arrival /min" value={spec.task_arrival_rate} min={0} max={30} step={0.5} onChange={(v) => setNum("task_arrival_rate", v)} />
                  </>
                ) : null}
              </div>
              {spec.task_mode === "list" ? (
                <div className="mt-2">
                  <FieldLabel>Task list (pickup,dropoff per line)</FieldLabel>
                  <textarea
                    value={taskListText}
                    onChange={(e) => patchTaskList(e.target.value)}
                    rows={4}
                    placeholder={"QC-1,a-entry\nQC-2,e-entry\nGate,Yard"}
                    className={`${inputCls} font-mono text-[11px]`}
                  />
                </div>
              ) : null}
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

            <GlowButton
              onClick={handleApply}
              disabled={busy}
              className="w-full xl:col-span-2 px-3 py-2.5 text-xs"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              {busy ? "Reconfiguring…" : "Apply scenario to live app"}
            </GlowButton>
          </div>
        </Card>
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
        onChange={(e) => {
          // Native min/max do not constrain typed input — clamp here so
          // out-of-range values (or 1e9) never reach the spec payload.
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
