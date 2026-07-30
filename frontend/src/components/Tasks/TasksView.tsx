import { useStore } from "../../stores/useStore";
import { useState } from "react";
import { Plus, X } from "lucide-react";

const nodes = [
  "QC-1", "QC-2", "QC-3",
  "M-0", "M-1", "M-2", "M-3", "M-4", "M-5", "M-6", "M-7", "M-8", "M-9",
  "Gate", "Warehouse", "Charge-1", "Charge-2", "Charge-3",
  "a-entry", "b-entry", "c-entry", "d-entry", "e-entry", "f-entry",
  "S-0", "S-1", "S-2", "S-3", "S-4", "S-5", "S-6", "S-7", "S-8", "S-9",
];

export default function TasksView() {
  const { tasks, fleet } = useStore();
  const [tab, setTab] = useState<"pending" | "active" | "completed">("pending");
  const [showCreate, setShowCreate] = useState(false);
  const [pickup, setPickup] = useState("QC-1");
  const [dropoff, setDropoff] = useState("Warehouse");
  const [priority, setPriority] = useState("normal");
  const [assignAgv, setAssignAgv] = useState("");
  const [msg, setMsg] = useState("");

  const list = tasks[tab] || [];

  const priorityColor = (p: string) => {
    switch (p) {
      case "emergency": return "bg-red-100 text-red-700";
      case "high": return "bg-amber-100 text-amber-700";
      case "normal": return "bg-neutral-100 text-neutral-600";
      case "low": return "bg-green-100 text-green-700";
      default: return "bg-neutral-100 text-neutral-500";
    }
  };

  const handleCreate = async () => {
    const resp = await fetch("/api/tasks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pickup_node: pickup, dropoff_node: dropoff, priority }),
    });
    const data = await resp.json();
    if (data.id) {
      setMsg(`Created ${data.id}`);
      if (assignAgv) {
        await fetch(`/api/tasks/${data.id}/assign`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ agv_id: assignAgv }),
        });
        setMsg(`Created ${data.id} and assigned to ${assignAgv}`);
      }
      setShowCreate(false);
      setTimeout(() => setMsg(""), 3000);
    } else {
      setMsg("Error creating task");
    }
  };

  return (
    <div className="p-6">
      <div className="flex items-center justify-between mb-4">
        <h2 className="text-lg font-semibold text-neutral-900">Task Queue</h2>
        <button onClick={() => setShowCreate(!showCreate)}
          className="flex items-center gap-1.5 text-xs font-mono bg-black text-white px-3 py-1.5 rounded hover:bg-neutral-800 transition-colors">
          {showCreate ? <X className="w-3 h-3" /> : <Plus className="w-3 h-3" />}
          {showCreate ? "Cancel" : "New Task"}
        </button>
      </div>

      {/* Create form */}
      {showCreate && (
        <div className="mb-4 bg-white border border-neutral-200 rounded-lg p-4">
          <div className="text-[10px] font-mono text-neutral-400 mb-3">CREATE TASK</div>
          <div className="grid grid-cols-4 gap-3 mb-3">
            <div>
              <label className="text-[9px] font-mono text-neutral-400 block mb-0.5">PICKUP</label>
              <select value={pickup} onChange={(e) => setPickup(e.target.value)}
                className="w-full text-xs font-mono bg-neutral-50 border border-neutral-200 rounded px-2 py-1.5 focus:outline-none">
                {nodes.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[9px] font-mono text-neutral-400 block mb-0.5">DROPOFF</label>
              <select value={dropoff} onChange={(e) => setDropoff(e.target.value)}
                className="w-full text-xs font-mono bg-neutral-50 border border-neutral-200 rounded px-2 py-1.5 focus:outline-none">
                {nodes.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[9px] font-mono text-neutral-400 block mb-0.5">PRIORITY</label>
              <select value={priority} onChange={(e) => setPriority(e.target.value)}
                className="w-full text-xs font-mono bg-neutral-50 border border-neutral-200 rounded px-2 py-1.5 focus:outline-none">
                {["low", "normal", "high", "emergency"].map(p => <option key={p} value={p}>{p}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[9px] font-mono text-neutral-400 block mb-0.5">ASSIGN TO (optional)</label>
              <select value={assignAgv} onChange={(e) => setAssignAgv(e.target.value)}
                className="w-full text-xs font-mono bg-neutral-50 border border-neutral-200 rounded px-2 py-1.5 focus:outline-none">
                <option value="">Auto</option>
                {fleet.map(a => <option key={a.id} value={a.id}>{a.id}</option>)}
              </select>
            </div>
          </div>
          <button onClick={handleCreate}
            className="bg-black text-white text-xs font-mono px-4 py-1.5 rounded hover:bg-neutral-800 transition-colors">
            Create Task
          </button>
          {msg && <span className="ml-3 text-[10px] font-mono text-neutral-500">{msg}</span>}
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 mb-4 bg-neutral-100 p-0.5 rounded-md w-fit">
        {(["pending", "active", "completed"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`px-3 py-1.5 text-xs font-mono rounded transition-colors ${
              tab === t ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-500 hover:text-neutral-700"
            }`}>
            {t} ({(tasks[t] || []).length})
          </button>
        ))}
      </div>

      <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-neutral-50 border-b border-neutral-200">
              <th className="text-left px-4 py-2.5 text-[10px] font-mono font-medium text-neutral-500 uppercase">Task ID</th>
              <th className="text-left px-4 py-2.5 text-[10px] font-mono font-medium text-neutral-500 uppercase">Pickup</th>
              <th className="text-left px-4 py-2.5 text-[10px] font-mono font-medium text-neutral-500 uppercase">Dropoff</th>
              <th className="text-left px-4 py-2.5 text-[10px] font-mono font-medium text-neutral-500 uppercase">Priority</th>
              <th className="text-left px-4 py-2.5 text-[10px] font-mono font-medium text-neutral-500 uppercase">Assigned AGV</th>
            </tr>
          </thead>
          <tbody>
            {list.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-8 text-center text-xs text-neutral-400 font-mono">No {tab} tasks</td>
              </tr>
            ) : (
              list.map((task) => (
                <tr key={task.id} className="border-b border-neutral-100 hover:bg-neutral-50">
                  <td className="px-4 py-2.5 font-mono text-xs text-neutral-900 font-medium">{task.id}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-neutral-500">{task.pickup_node}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-neutral-500">{task.dropoff_node}</td>
                  <td className="px-4 py-2.5">
                    <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-mono font-medium ${priorityColor(task.priority)}`}>
                      {task.priority}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-neutral-500">{task.assigned_agv || "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
