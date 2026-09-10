import { useMemo, useState } from "react";
import { ArrowRight, CheckCircle2, ClipboardList, MapPin, Plus, Timer, Truck } from "lucide-react";
import { useStore } from "../../stores/useStore";
import { Card, CardTitle, StatusBadge, GlowButton, Stat, Skeleton } from "../ui/ui";
import type { Task, TasksData } from "../../types";
import { agvsOnly } from "../../helpers/fleet";
import { apiReq } from "../../api/request";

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

export default function TasksView() {
  const { tasks, setTasks, graph, fleet, simTime, pushToast, batteryThreshold } = useStore();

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
      setTasks(await apiReq<TasksData>("/api/tasks"));
    } catch {
      // ignore; websocket state updates keep the store fresh
    }
  };

  const nodeOptions = useMemo(
    () => graph.nodes.filter((n) => n.type !== "charging").sort((a, b) => a.id.localeCompare(b.id)),
    [graph]
  );

  const PICKUP_NODES = ["QC-1", "QC-2", "QC-3", "a-entry", "b-entry", "c-entry", "d-entry", "e-entry", "f-entry", "Gate", "Yard"];
  const DROPOFF_NODES = ["QC-1", "QC-2", "QC-3", "a-entry", "b-entry", "c-entry", "d-entry", "e-entry", "f-entry", "Gate", "Yard"];

  const pickupOptions = useMemo(
    () => nodeOptions.filter((n) => PICKUP_NODES.includes(n.id)),
    [nodeOptions]
  );

  const dropoffOptions = useMemo(
    () => nodeOptions.filter((n) => DROPOFF_NODES.includes(n.id)),
    [nodeOptions]
  );

  // The backend refuses to dispatch any AGV whose battery is at or below the
  // charge_return_threshold (batteryThreshold, adjustable). Only show AGVs the
  // backend will actually accept, so users aren't offered an "assignable" AGV
  // that always fails with "No path found".
  const assignableAgvs = useMemo(
    () => agvsOnly(fleet).filter((a) => a.status === "idle" && a.battery > batteryThreshold),
    [fleet, batteryThreshold]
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
      // Create and (optional) assign are separate steps with separate error
      // handling — conflating them claimed a created task never existed.
      const created = await apiReq<Task>("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pickup_node: pickup, dropoff_node: dropoff, priority }),
      });
      setPickup("");
      setDropoff("");
      setPriority("normal");
      await refreshTasks();
      if (formAgvId) {
        try {
          await apiReq(`/api/tasks/${created.id}/assign`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ agv_id: formAgvId }),
          });
          setFormAgvId("");
        } catch {
          setFormError(`Task ${created.id} was created, but assignment failed — no valid path or AGV unavailable.`);
        }
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Could not create task — is the backend running?");
    } finally {
      setCreating(false);
    }
  };

  const assignTask = async (taskId: string) => {
    const agvId = assignAgv || assignableAgvs[0]?.id;
    if (!agvId) return;
    try {
      await apiReq(`/api/tasks/${taskId}/assign`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ agv_id: agvId }),
      });
      setAssignTaskId(null);
      setAssignAgv("");
      await refreshTasks();
    } catch {
      pushToast("Assignment failed — no valid path or AGV unavailable.", "error");
    }
  };

  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8">
      {/* mt-6 matches the PageHeader gap on the other pages now that this
          page has no title row */}
      {fleet.length > 0 ? (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4 mt-6">
          <Stat label="Pending" value={tasks.pending.length} tone="accent" icon={<ClipboardList className="w-4 h-4" />} />
          <Stat label="Active" value={tasks.active.length} tone="blue" icon={<Truck className="w-4 h-4" />} />
          <Stat label="Completed" value={tasks.completed.length} tone="green" icon={<CheckCircle2 className="w-4 h-4" />} />
          {/* It's the assignable pool — idle AND charged enough to dispatch. */}
          <Stat label="Ready AGVs" value={assignableAgvs.length} icon={<Timer className="w-4 h-4" />} />
        </div>
      ) : (
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4 mt-6">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-[62px]" />
          ))}
        </div>
      )}

      {/* Locked-height row: both cards are always the same size; the queue
          never expands past the create-task card — it scrolls internally */}
      <div className="grid grid-cols-2 xl:grid-cols-12 gap-4">
        {/* New task form */}
        <Card id="create-task-card" className="xl:col-span-5 col-span-2 flex flex-col h-[420px]">
          <CardTitle>Create Task</CardTitle>

          <div className="mt-4 flex-1 min-h-0 space-y-3 overflow-y-auto soft-scroll pr-1">
            <Field label="Pickup node">
              <select
                value={pickup}
                onChange={(e) => setPickup(e.target.value)}
                className="w-full text-xs font-mono bg-slate-500/10 border border-line/60 rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-accent/30 text-ink"
              >
                <option value="" className="bg-navy text-ink">Select pickup…</option>
                {pickupOptions.map((n) => (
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
                {dropoffOptions.map((n) => (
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

            {formError && <div className="text-xs font-mono text-rose-500">{formError}</div>}

            <GlowButton
              onClick={createTask}
              disabled={creating}
              className="w-full py-2 text-xs font-mono"
            >
              <Plus className="w-3.5 h-3.5" /> {creating ? "Creating…" : "Create Task"}
            </GlowButton>
          </div>
        </Card>

        {/* Pending queue — same fixed height as the create-task card:
            fixed frame, internal scroll */}
        <Card className="xl:col-span-7 col-span-2 flex flex-col h-[420px]">
          <div className="flex items-center justify-between">
            <CardTitle>Pending Queue</CardTitle>
            <StatusBadge label={`${tasks.pending.length} queued`} tone="accent" />
          </div>

          {/* min-h-0 lets this flex child shrink below its content so the
              list scrolls instead of growing the card */}
          <div className="mt-4 flex-1 min-h-0 space-y-2 overflow-y-auto soft-scroll pr-1">
            {sortedPending.length === 0 && (
              <div className="rounded-2xl border border-dashed border-line/60 px-3 py-8 text-center text-[13px] font-mono text-ink-faint">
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

      {/* Fixed-height row: both cards are always the same size, whatever
          their contents are doing */}
      <div className="grid grid-cols-2 xl:grid-cols-12 gap-4 mt-4">
        {/* Active */}
        <Card className="xl:col-span-6 col-span-2 flex flex-col h-[400px]">
          <CardTitle>Active Tasks</CardTitle>
          <div className="mt-4 flex-1 min-h-0 space-y-2 overflow-y-auto soft-scroll pr-1">
            {tasks.active.length === 0 && (
              <div className="rounded-2xl border border-dashed border-line/60 px-3 py-8 text-center text-[13px] font-mono text-ink-faint">
                No active tasks
              </div>
            )}
            {tasks.active.map((t) => (
              <TaskRow key={t.id} task={t} agv={fleet.find((a) => a.id === t.assigned_agv)} now={simTime} />
            ))}
          </div>
        </Card>

        {/* Completed */}
        <Card className="xl:col-span-6 col-span-2 flex flex-col h-[400px]">
          <CardTitle>Recent Completions</CardTitle>
          <div className="mt-4 flex-1 min-h-0 space-y-2 overflow-y-auto soft-scroll pr-1">
            {recentCompleted.length === 0 && (
              <div className="rounded-2xl border border-dashed border-line/60 px-3 py-8 text-center text-[13px] font-mono text-ink-faint">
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

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[13px] font-mono text-ink-soft block mb-1">{label}</span>
      {children}
    </label>
  );
}

function Route({ t }: { t: Task }) {
  return (
    <div className="flex items-center gap-1.5 text-[13px] font-mono text-ink">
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
        <span className="text-xs font-mono text-accent-strong font-semibold">{task.id}</span>
        <StatusBadge label={task.priority} tone={PRIORITY_TONES[task.priority] || "neutral"} />
        <span className="ml-auto text-[11px] font-mono text-ink-faint">{timeAgo(task.created_at, now)}</span>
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
              {agvs.map((a, i) => (
                <option key={a.id} value={a.id} className="bg-navy text-ink">
                  {a.id} · {a.battery.toFixed(0)}%{!selectedAgv && i === 0 ? " (default)" : ""}
                </option>
              ))}
            </select>
            <GlowButton
              onClick={onAssign}
              disabled={agvs.length === 0}
              className="px-3 py-1.5 rounded-lg text-[13px]"
            >
              Assign
            </GlowButton>
            <button
              onClick={onToggle}
              className="px-2 py-1.5 rounded-lg text-[13px] font-mono text-ink-faint hover:bg-white/10 border border-line/60"
            >
              Cancel
            </button>
          </>
        ) : (
          <GlowButton
            onClick={onToggle}
            className="px-3 py-1.5 rounded-lg text-[13px]"
          >
            <Truck className="w-3 h-3" /> Assign AGV
          </GlowButton>
        )}
      </div>
    </div>
  );
}

function TaskRow({ task, agv, now }: { task: Task; agv?: { id: string; status: string; battery: number }; now: number }) {
  return (
    <div className="rounded-2xl border border-line/60 bg-slate-500/10 p-3">
      <div className="flex items-center gap-2">
        <span className="text-xs font-mono text-accent-strong font-semibold">{task.id}</span>
        <StatusBadge label={task.priority} tone={PRIORITY_TONES[task.priority] || "neutral"} />
        <span className="ml-auto text-[11px] font-mono text-ink-faint">{timeAgo(task.created_at, now)}</span>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <Route t={task} />
        {agv ? (
          <span className="flex items-center gap-1.5 text-xs font-mono text-ink-soft">
            <Truck className="w-3 h-3 text-accent-strong" />
            {agv.id} · {agv.status.replace("_", " ")}
          </span>
        ) : (
          <span className="text-xs font-mono text-ink-faint">unassigned</span>
        )}
      </div>
    </div>
  );
}

function CompletedRow({ task, now }: { task: Task; now: number }) {
  return (
    <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/10 p-3">
      <div className="flex items-center gap-2">
        <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400 font-semibold">{task.id}</span>
        {task.assigned_agv && <span className="text-xs font-mono text-ink-soft">{task.assigned_agv}</span>}
        <span className="ml-auto text-[11px] font-mono text-ink-faint">
          {task.completed_at ? timeAgo(task.completed_at, now) : "—"}
        </span>
      </div>
      <div className="mt-1.5 flex items-center gap-1.5">
        <MapPin className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
        <Route t={task} />
      </div>
    </div>
  );
}
