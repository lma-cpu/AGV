import { useStore } from "../../stores/useStore";
import { useState } from "react";
import { BatteryCharging, Zap, RefreshCw, X } from "lucide-react";
import { batteryColor, isChargingOrRouting } from "../../helpers/battery";

export default function FleetView() {
  const { fleet, selectAgv, searchQuery } = useStore();
  const [detailAgv, setDetailAgv] = useState<string | null>(null);
  const [route, setRoute] = useState<string[]>([]);
  const [actionMsg, setActionMsg] = useState("");

  const handleSelect = (id: string) => {
    selectAgv(id);
    setDetailAgv(prev => prev === id ? null : id);
    const agv = fleet.find(a => a.id === id);
    if (agv?.path?.length) setRoute(agv.path);
    else setRoute([]);
    setActionMsg("");
  };

  const handleReplan = async (id: string) => {
    const resp = await fetch(`/api/agv/${id}/replan`, { method: "POST" });
    const data = await resp.json();
    setActionMsg(data.path ? `Replanned — ${data.path.length - 1} hops` : `Error: ${data.error || "replan failed"}`);
    if (data.path) setRoute(data.path);
  };

  const handleCharge = async (id: string) => {
    const resp = await fetch(`/api/agv/${id}/replan`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ force_charge: true }),
    });
    const data = await resp.json();
    setActionMsg(data.path ? `Routing to charger` : `Error: ${data.error || "charge reroute failed"}`);
    if (data.path) setRoute(data.path);
  };

  const filtered = searchQuery
    ? fleet.filter(a =>
        a.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
        a.current_node.toLowerCase().includes(searchQuery.toLowerCase()) ||
        a.status.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (a.destination || "").toLowerCase().includes(searchQuery.toLowerCase())
      )
    : fleet;

  const selected = fleet.find(a => a.id === detailAgv);

  return (
    <div className="p-6 flex gap-4 h-full">
      {/* Table */}
      <div className="flex-1 min-w-0">
        <h2 className="text-lg font-semibold text-neutral-900 mb-4">Fleet Management</h2>
        <div className="bg-white border border-neutral-200 rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-neutral-50 border-b border-neutral-200">
                <th className="text-left px-4 py-2.5 text-[10px] font-mono font-medium text-neutral-500 uppercase">ID</th>
                <th className="text-left px-4 py-2.5 text-[10px] font-mono font-medium text-neutral-500 uppercase">Status</th>
                <th className="text-left px-4 py-2.5 text-[10px] font-mono font-medium text-neutral-500 uppercase">Battery</th>
                <th className="text-left px-4 py-2.5 text-[10px] font-mono font-medium text-neutral-500 uppercase">Location</th>
                <th className="text-left px-4 py-2.5 text-[10px] font-mono font-medium text-neutral-500 uppercase">Destination</th>
                <th className="text-left px-4 py-2.5 text-[10px] font-mono font-medium text-neutral-500 uppercase">Task</th>
                <th className="text-left px-4 py-2.5 text-[10px] font-mono font-medium text-neutral-500 uppercase">Priority</th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 ? (
                <tr><td colSpan={7} className="px-4 py-8 text-center text-xs text-neutral-400 font-mono">No vehicles match your search</td></tr>
              ) : filtered.map((agv) => (
                <tr
                  key={agv.id}
                  className={`border-b border-neutral-100 hover:bg-neutral-50 cursor-pointer transition-colors ${
                    detailAgv === agv.id ? "bg-neutral-50" : ""
                  }`}
                  onClick={() => handleSelect(agv.id)}
                >
                  <td className="px-4 py-2.5 font-mono text-xs text-neutral-900 font-medium">{agv.id}</td>
                  <td className="px-4 py-2.5">
                    <span className="flex items-center gap-1.5 text-xs">
                      <span className={`w-1.5 h-1.5 rounded-full ${
                        agv.status === "en_route" ? "bg-black" :
                        agv.status === "charging" ? "bg-amber-500" :
                        agv.status === "maintenance" ? "bg-red-500" : "bg-neutral-300"
                      }`} />
                      <span className="font-mono text-neutral-600 capitalize">{agv.status.replace("_", " ")}</span>
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex items-center gap-2">
                      {isChargingOrRouting(agv) && (
                        <BatteryCharging className="w-3.5 h-3.5 text-amber-500 animate-pulse" />
                      )}
                      <div className="w-16 h-1.5 bg-neutral-100 rounded-full overflow-hidden">
                        <div className="h-full rounded-full" style={{
                          width: `${agv.battery}%`,
                          backgroundColor: batteryColor(agv.battery),
                        }} />
                      </div>
                      <span className="font-mono text-xs text-neutral-500">{agv.battery.toFixed(1)}%</span>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-xs text-neutral-500">{agv.current_node}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-neutral-500">{agv.destination || "—"}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-neutral-500">{agv.current_task_id || "—"}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-neutral-500">{agv.priority || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Detail panel */}
      {selected && (
        <div className="w-[340px] shrink-0">
          <div className="bg-white border border-neutral-200 rounded-lg p-4">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <span className="w-2 h-2 rounded-full bg-black" />
                <span className="text-sm font-semibold text-neutral-900">{selected.id}</span>
                <span className="text-[10px] font-mono text-neutral-400 capitalize px-2 py-0.5 bg-neutral-100 rounded">{selected.status.replace("_", " ")}</span>
              </div>
              <button onClick={() => { setDetailAgv(null); selectAgv(null); }} className="text-neutral-400 hover:text-neutral-600">
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Specs grid */}
            <div className="grid grid-cols-2 gap-2 mb-4">
              <div className="bg-neutral-50 rounded p-2">
                <div className="text-[9px] font-mono text-neutral-400">BATTERY</div>
                <div className="text-sm font-mono font-semibold text-neutral-900">{selected.battery.toFixed(1)}%</div>
                {isChargingOrRouting(selected) && (
                  <div className="text-[9px] font-mono text-amber-600 mt-0.5">
                    <BatteryCharging className="w-3 h-3 inline-block mr-1 animate-pulse" />
                    {selected.charging_state === "charging"
                      ? `Charging at ${selected.charging_station_destination || selected.current_node}`
                      : `Routing to ${selected.charging_station_destination || "charger"}`}
                  </div>
                )}
                <div className="w-full h-1 bg-neutral-200 rounded-full mt-1 overflow-hidden">
                  <div className="h-full rounded-full transition-all" style={{
                    width: `${selected.battery}%`,
                    backgroundColor: batteryColor(selected.battery),
                  }} />
                </div>
              </div>
              <div className="bg-neutral-50 rounded p-2">
                <div className="text-[9px] font-mono text-neutral-400">SPEED</div>
                <div className="text-sm font-mono font-semibold text-neutral-900">{selected.speed.toFixed(1)}</div>
                <div className="text-[9px] font-mono text-neutral-400">m/s</div>
              </div>
              <div className="bg-neutral-50 rounded p-2">
                <div className="text-[9px] font-mono text-neutral-400">LOCATION</div>
                <div className="text-sm font-mono font-semibold text-neutral-900">{selected.current_node}</div>
              </div>
              <div className="bg-neutral-50 rounded p-2">
                <div className="text-[9px] font-mono text-neutral-400">DESTINATION</div>
                <div className="text-sm font-mono font-semibold text-neutral-900">{selected.destination || "—"}</div>
              </div>
            </div>

            {/* Route preview */}
            {route.length > 1 && (
              <div className="mb-4">
                <div className="text-[9px] font-mono text-neutral-400 mb-1">ROUTE ({route.length - 1} hops)</div>
                <div className="flex flex-wrap gap-1">
                  {route.slice(0, 8).map((n, i) => (
                    <span key={i} className="text-[9px] font-mono bg-neutral-100 text-neutral-600 px-1.5 py-0.5 rounded">
                      {n}{i < route.length - 1 && route.length > 1 ? "→" : ""}
                    </span>
                  ))}
                  {route.length > 8 && <span className="text-[9px] font-mono text-neutral-400">+{route.length - 8} more</span>}
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="space-y-2">
              <button onClick={() => handleReplan(selected.id)}
                className="w-full flex items-center justify-center gap-1.5 text-xs font-mono bg-black text-white py-1.5 rounded hover:bg-neutral-800 transition-colors">
                <RefreshCw className="w-3 h-3" /> Replan Route
              </button>
              <button onClick={() => handleCharge(selected.id)}
                className="w-full flex items-center justify-center gap-1.5 text-xs font-mono bg-neutral-100 text-neutral-700 py-1.5 rounded hover:bg-neutral-200 transition-colors">
                <Zap className="w-3 h-3" /> Force Charge
              </button>
              {actionMsg && (
                <div className="text-[10px] font-mono text-neutral-500 text-center pt-1">{actionMsg}</div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
