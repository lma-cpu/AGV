import { useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, ClipboardList, MapPin, Plus, Timer, Truck } from "lucide-react";
import { useStore } from "../../stores/useStore";
import { Card, CardLabel, CardTitle, PageHeader, StatusBadge } from "../ui/ui";
import type { Task } from "../../types";
import { agvsOnly } from "../../helpers/fleet";

const PRIORITY_RANK: Record<string, number> = { emergency: 0, high: 1, normal: 2, low: 3 };

const PRIORITY_TONES: Record<string, "neutral" | "blue" | "amber" | "red"> = {
  low: "neutral",
  normal: "blue",
  high: "amber",
  emergency: "red",
};

const PRIORITIES = ["low", "normal", "high", "emergency"];

function timeAgo(ts: number, now: number): string {
  const s = Math.max(0, now - ts);
  if (s < 5) return "just now";
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  return `${Math.floor(s / 3600)}h ago`;
}

function formatTime(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(11, 19);
}

export default function TasksView() {
  const { tasks, setTasks, graph, fleet, simTime } = useStore();

  const [pickup, setPickup] = useState("");
  const [dropoff, setDropoff] = useState("");
  const [priority, setPriority] = useState("normal");
  const [creating, setCreating] = useState(false);
  const [formError, setFormError] = useState("");

  const [assignTaskId, setAssignTaskId] = useState<string | null>(null);
  const [assignAgv, setAssignAgv] = useState("");
  const [formAgvId, setFormAgvId] = useState("");

  const refreshTasks = async () => {
    try {
      const res = await fetch("/api/tasks");
      if (res.ok) setTasks(await res.json());
    } catch {
      // ignore; websocket state updates keep the store fresh
    }
  };

  const nodeOptions = useMemo(
    () => graph.nodes.filter((n) => n.type !== "charging").sort((a, b) => a.id.localeCompare(b.id)),
    [graph]
  );

  const assignableAgvs = useMemo(
    () => agvsOnly(fleet).filter((a) => a.status === "idle" && a.battery > 20),
    [fleet]
  );

  const sortedPending = useMemo(
    () =>
      [...tasks.pending].sort(
        (a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.created_at - b.created_at
      ),
    [tasks.pending]
  );

  const recentCompleted = useMemo(
    () =>
      [...tasks.completed]
        .sort((a, b) => (b.completed_at || 0) - (a.completed_at || 0))
        .slice(0, 8),
    [tasks.completed]
  );

  const createTask = async () => {
    setFormError("");
    if (!pickup || !dropoff) {
      setFormError("Pick both a pickup and a dropoff node.");
      return;
    }
    if (pickup === dropoff) {
      setFormError("Pickup and dropoff must be different.");
      return;
    }
    setCreating(true);
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pickup_node: pickup, dropoff_node: dropoff, priority }),
      });
      if (!res.ok) throw new Error("create failed");
      const created = await res.json();
      if (formAgvId) {
        await fetch(`/api/tasks/${created.id}/assign`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ agv_id: formAgvId }),
        });
      }
      setPickup("");
      setDropoff("");
      setPriority("normal");
      setFormAgvId("");
      await refreshTasks();
    } catch {
      setFormError("Could not create task — is the backend running?");
    } finally {
      setCreating(false);
    }
  };

  const assignTask = async (taskId: string) => {
    const agvId = assignAgv || assignableAgvs[0]?.id;
    if (!agvId) return;
    try {
      const res = await fetch(`/api/tasks/${taskId}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agv_id: agvId }),
      });
      if (!res.ok) throw new Error("assign failed");
      setAssignTaskId(null);
      setAssignAgv("");
      await refreshTasks();
    } catch {
      setFormError("Assignment failed — no valid path or AGV unavailable.");
    }
  };

  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        eyebrow="Task Dispatch"
        title="Tasks"
        subtitle="Create transport jobs, assign AGVs and track completion"
        right={<StatusBadge label={`${assignableAgvs.length} AGVs available`} tone={assignableAgvs.length > 0 ? "green" : "neutral"} />}
      />

      {/* KPI strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <Kpi icon={<ClipboardList className="w-4 h-4" />} label="Pending" value={tasks.pending.length} tone="accent" />
        <Kpi icon={<Truck className="w-4 h-4" />} label="Active" value={tasks.active.length} tone="blue" />
        <Kpi icon={<CheckCircle2 className="w-4 h-4" />} label="Completed" value={tasks.completed.length} tone="green" />
        <Kpi icon={<Timer className="w-4 h-4" />} label="AGVs Idle" value={assignableAgvs.length} tone="neutral" />
      </div>

      <div className="grid grid-cols-2 xl:grid-cols-12 gap-4">
        {/* New task form */}
        <Card className="xl:col-span-5 col-span-2">
          <CardLabel>New Transport Job</CardLabel>
          <CardTitle className="mt-1">Create Task</CardTitle>

          <div className="mt-4 space-y-3">
            <Field label="Pickup node">
              <select
                value={pickup}
                onChange={(e) => setPickup(e.target.value)}
                className="w-full text-xs font-mono bg-slate-500/10 border border-line/60 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-accent/30 text-ink"
              >
                <option value="" className="bg-navy text-ink">Select pickup…</option>
                {nodeOptions.map((n) => (
                  <option key={n.id} value={n.id} className="bg-navy text-ink">{n.id} · {n.type}</option>
                ))}
              </select>
            </Field>

            <Field label="Dropoff node">
              <select
                value={dropoff}
                onChange={(e) => setDropoff(e.target.value)}
                className="w-full text-xs font-mono bg-slate-500/10 border border-line/60 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-accent/30 text-ink"
              >
                <option value="" className="bg-navy text-ink">Select dropoff…</option>
                {nodeOptions.map((n) => (
                  <option key={n.id} value={n.id} className="bg-navy text-ink">{n.id} · {n.type}</option>
                ))}
              </select>
            </Field>

            <Field label="Priority">
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
                className="w-full text-xs font-mono bg-slate-500/10 border border-line/60 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-accent/30 text-ink"
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p} className="bg-navy text-ink">{p}</option>
                ))}
              </select>
            </Field>

            <Field label="Assign to AGV (optional)">
              <select
                value={formAgvId}
                onChange={(e) => setFormAgvId(e.target.value)}
                className="w-full text-xs font-mono bg-slate-500/10 border border-line/60 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-accent/30 text-ink"
              >
                <option value="" className="bg-navy text-ink">Auto-assign to best available</option>
                {assignableAgvs.map((a) => (
                  <option key={a.id} value={a.id} className="bg-navy text-ink">{a.id} · {a.battery.toFixed(0)}%</option>
                ))}
              </select>
            </Field>

            {formError && <div className="text-[10px] font-mono text-rose-500">{formError}</div>}

            <button
              onClick={createTask}
              disabled={creating}
              className="w-full flex items-center justify-center gap-1.5 text-xs font-mono bg-navy text-white py-2 rounded-xl hover:opacity-90 transition-all disabled:opacity-40"
            >
              <Plus className="w-3.5 h-3.5" /> {creating ? "Creating…" : "Create Task"}
            </button>
          </div>
        </Card>

        {/* Pending queue */}
        <Card className="xl:col-span-7 col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <CardLabel>Awaiting Dispatch</CardLabel>
              <CardTitle className="mt-1">Pending Queue</CardTitle>
            </div>
            <StatusBadge label={`${tasks.pending.length} queued`} tone="accent" />
          </div>

          <div className="mt-4 space-y-2">
            {sortedPending.length === 0 && (
              <div className="rounded-2xl border border-dashed border-line/60 px-3 py-8 text-center text-[11px] font-mono text-ink-faint">
                No pending tasks — create one above
              </div>
            )}
            {sortedPending.map((t) => (
              <PendingRow
                key={t.id}
                task={t}
                agvs={assignableAgvs}
                expanded={assignTaskId === t.id}
                selectedAgv={assignAgv}
                now={simTime}
                onToggle={() => {
                  setAssignTaskId(assignTaskId === t.id ? null : t.id);
                  setAssignAgv("");
                  setFormError("");
                }}
                onSelectAgv={setAssignAgv}
                onAssign={() => assignTask(t.id)}
              />
            ))}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-2 xl:grid-cols-12 gap-4 mt-4">
        {/* Active */}
        <Card className="xl:col-span-6 col-span-2">
          <CardLabel>In Progress</CardLabel>
          <CardTitle className="mt-1">Active Tasks</CardTitle>
          <div className="mt-4 space-y-2">
            {tasks.active.length === 0 && (
              <div className="rounded-2xl border border-dashed border-line/60 px-3 py-8 text-center text-[11px] font-mono text-ink-faint">
                No active tasks
              </div>
            )}
            {tasks.active.map((t) => (
              <TaskRow key={t.id} task={t} agv={fleet.find((a) => a.id === t.assigned_agv)} now={simTime} />
            ))}
          </div>
        </Card>

        {/* Completed */}
        <Card className="xl:col-span-6 col-span-2">
          <CardLabel>Delivered</CardLabel>
          <CardTitle className="mt-1">Recent Completions</CardTitle>
          <div className="mt-4 space-y-2">
            {recentCompleted.length === 0 && (
              <div className="rounded-2xl border border-dashed border-line/60 px-3 py-8 text-center text-[11px] font-mono text-ink-faint">
                No completed tasks yet
              </div>
            )}
            {recentCompleted.map((t) => (
              <CompletedRow key={t.id} task={t} now={simTime} />
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}

function Kpi({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number; tone: string }) {
  const tones: Record<string, string> = {
    accent: "bg-accent/15 text-accent-strong",
    blue: "bg-blue-500/15 text-blue-400",
    green: "bg-emerald-500/15 text-emerald-400",
    neutral: "bg-slate-500/15 text-slate-400",
  };
  return (
    <Card>
      <div className="flex items-center gap-3">
        <span className={`p-2 rounded-xl ${tones[tone]}`}>{icon}</span>
        <div>
          <CardLabel>{label}</CardLabel>
          <CardTitle className="mt-0.5">{value}</CardTitle>
        </div>
      </div>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[11px] font-mono text-ink-soft block mb-1">{label}</span>
      {children}
    </label>
  );
}

function Route({ t }: { t: Task }) {
  return (
    <div className="flex items-center gap-1.5 text-[11px] font-mono text-ink">
      <span className="px-1.5 py-0.5 rounded-md bg-slate-500/15 border border-line/40 text-ink-soft">{t.pickup_node}</span>
      <ArrowRight className="w-3 h-3 text-ink-faint shrink-0" />
      <span className="px-1.5 py-0.5 rounded-md bg-slate-500/15 border border-line/40 text-ink-soft">{t.dropoff_node}</span>
    </div>
  );
}

function PendingRow({
  task,
  agvs,
  expanded,
  selectedAgv,
  now,
  onToggle,
  onSelectAgv,
  onAssign,
}: {
  task: Task;
  agvs: { id: string; battery: number }[];
  expanded: boolean;
  selectedAgv: string;
  now: number;
  onToggle: () => void;
  onSelectAgv: (id: string) => void;
  onAssign: () => void;
}) {
  return (
    <div className="rounded-2xl border border-line/60 bg-slate-500/10 p-3">
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-mono text-accent-strong font-semibold">{task.id}</span>
        <StatusBadge label={task.priority} tone={PRIORITY_TONES[task.priority] || "neutral"} />
        <span className="ml-auto text-[9px] font-mono text-ink-faint">{timeAgo(task.created_at, now)}</span>
      </div>
      <div className="mt-1.5">
        <Route t={task} />
      </div>
      <div className="mt-2 flex items-center gap-2">
        {expanded ? (
          <>
            <select
              value={selectedAgv || agvs[0]?.id || ""}
              onChange={(e) => onSelectAgv(e.target.value)}
              className="flex-1 text-xs font-mono bg-slate-500/10 border border-line/60 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-accent/30 text-ink"
            >
              {agvs.length === 0 && <option value="" className="bg-navy text-ink">No AGVs idle</option>}
              {agvs.map((a) => (
                <option key={a.id} value={a.id} className="bg-navy text-ink">{a.id} · {a.battery.toFixed(0)}%</option>
              ))}
            </select>
            <button
              onClick={onAssign}
              disabled={agvs.length === 0}
              className="px-3 py-1.5 rounded-lg bg-accent text-white text-[11px] font-medium disabled:opacity-40"
            >
              Assign
            </button>
            <button
              onClick={onToggle}
              className="px-2 py-1.5 rounded-lg text-[11px] font-mono text-ink-faint hover:bg-white/10 border border-line/60"
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            onClick={onToggle}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-navy text-white text-[11px] font-medium hover:opacity-90 transition-all"
          >
            <Truck className="w-3 h-3" /> Assign AGV
          </button>
        )}
      </div>
    </div>
  );
}

function TaskRow({ task, agv, now }: { task: Task; agv?: { id: string; status: string; battery: number }; now: number }) {
  return (
    <div className="rounded-2xl border border-line/60 bg-slate-500/10 p-3">
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-mono text-blue-400 font-semibold">{task.id}</span>
        <StatusBadge label={task.priority} tone={PRIORITY_TONES[task.priority] || "neutral"} />
        <span className="ml-auto text-[9px] font-mono text-ink-faint">{timeAgo(task.created_at, now)}</span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <Route t={task} />
        {agv ? (
          <span className="flex items-center gap-1.5 text-[10px] font-mono text-ink-soft">
            <Truck className="w-3 h-3 text-accent-strong" />
            {agv.id} · {agv.status.replace("_", " ")}
          </span>
        ) : (
          <span className="text-[10px] font-mono text-ink-faint">unassigned</span>
        )}
      </div>
    </div>
  );
}

function CompletedRow({ task, now }: { task: Task; now: number }) {
  return (
    <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/10 p-3">
      <div className="flex items-center gap-2">
        <span className="text-[10px] font-mono text-emerald-400 font-semibold">{task.id}</span>
        {task.assigned_agv && <span className="text-[10px] font-mono text-ink-soft">{task.assigned_agv}</span>}
        <span className="ml-auto text-[9px] font-mono text-ink-faint">
          {task.completed_at ? `${formatTime(task.completed_at)} · ${timeAgo(task.completed_at, now)}` : "—"}
        </span>
      </div>
      <div className="mt-1.5 flex items-center gap-1.5">
        <MapPin className="w-3 h-3 text-emerald-400 shrink-0" />
        <Route t={task} />
      </div>
    </div>
  );
}
