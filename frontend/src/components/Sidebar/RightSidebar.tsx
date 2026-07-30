import { useStore } from "../../stores/useStore";
import { useEffect, useState } from "react";
import { Battery, BatteryCharging, MapPin, Target, Activity, ChevronRight, X, Zap } from "lucide-react";
import { batteryColor, isChargingOrRouting } from "../../helpers/battery";

export default function RightSidebar() {
  const { fleet, selectedAgvId, selectAgv } = useStore();
  const [collapsed, setCollapsed] = useState(false);
  const [utcClock, setUtcClock] = useState("");

  useEffect(() => {
    const timer = setInterval(() => {
      setUtcClock(new Date().toUTCString().slice(17, 25));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const selectedAgv = selectedAgvId ? fleet.find((a) => a.id === selectedAgvId) : null;

  const online = fleet.filter((a) => a.status !== "maintenance").length;
  const charging = fleet.filter((a) => a.status === "charging").length;
  const inService = fleet.filter((a) => a.status === "en_route").length;
  const avgBattery = fleet.length ? fleet.reduce((s, a) => s + a.battery, 0) / fleet.length : 0;

  if (collapsed) {
    return (
      <div className="w-10 h-full bg-white border-l border-neutral-200 flex flex-col items-center pt-4 shrink-0">
        <button onClick={() => setCollapsed(false)} className="text-neutral-400 hover:text-neutral-700">
          <ChevronRight className="w-4 h-4 rotate-180" />
        </button>
      </div>
    );
  }

  return (
    <div className="w-[300px] h-full bg-white border-l border-neutral-200 flex flex-col shrink-0 overflow-hidden">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-neutral-100">
        <div className="flex items-center gap-2">
          <Activity className="w-3.5 h-3.5 text-green-500" />
          <span className="text-[10px] font-mono text-neutral-500">LIVE &middot; 4Hz</span>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-[10px] font-mono text-neutral-400">{utcClock} UTC</span>
          <button onClick={() => setCollapsed(true)} className="text-neutral-400 hover:text-neutral-600">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Fleet Summary */}
      <div className="px-4 py-3 border-b border-neutral-100">
        <div className="text-[10px] font-mono text-neutral-400 mb-2">FLEET SUMMARY</div>
        <div className="grid grid-cols-2 gap-2">
          {[
            { label: "Online", value: `${online}/${fleet.length}`, color: "text-neutral-900" },
            { label: "In Service", value: inService, color: "text-neutral-900" },
            { label: "Charging", value: charging, color: "text-amber-600" },
            { label: "Avg Battery", value: `${avgBattery.toFixed(0)}%`, color: "text-neutral-900" },
          ].map(({ label, value, color }) => (
            <div key={label} className="bg-neutral-50 rounded px-2.5 py-1.5">
              <div className="text-[9px] font-mono text-neutral-400">{label}</div>
              <div className={`text-sm font-semibold font-mono ${color}`}>{value}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Selected AGV Detail */}
      {selectedAgv && (
        <div className="px-4 py-3 border-b border-neutral-100 bg-neutral-50">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-mono text-neutral-400">SELECTED VEHICLE</span>
            <button onClick={() => selectAgv(null)} className="text-neutral-400 hover:text-neutral-600">
              <X className="w-3 h-3" />
            </button>
          </div>
          <div className="text-sm font-semibold font-mono text-neutral-900 mb-2">{selectedAgv.id}</div>
          <div className="grid grid-cols-2 gap-1.5 text-[11px]">
            <div className="flex items-center gap-1.5">
              {isChargingOrRouting(selectedAgv)
                ? <BatteryCharging className="w-3 h-3 text-amber-500 animate-pulse" />
                : <Battery className="w-3 h-3 text-neutral-400" />}
              <span className="font-mono" style={{ color: batteryColor(selectedAgv.battery) }}>
                {selectedAgv.battery.toFixed(1)}%
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <Zap className="w-3 h-3 text-neutral-400" />
              <span className="font-mono">{selectedAgv.speed.toFixed(1)} m/s</span>
            </div>
            <div className="flex items-center gap-1.5">
              <MapPin className="w-3 h-3 text-neutral-400" />
              <span className="font-mono">{selectedAgv.current_node}</span>
            </div>
            <div className="flex items-center gap-1.5">
              <Target className="w-3 h-3 text-neutral-400" />
              <span className="font-mono">{selectedAgv.destination || "—"}</span>
            </div>
          </div>
          <div className="mt-2 flex items-center gap-1.5">
            <span className={`inline-block w-1.5 h-1.5 rounded-full ${
              selectedAgv.status === "en_route" ? "bg-black" :
              selectedAgv.status === "charging" ? "bg-amber-500" :
              selectedAgv.status === "maintenance" ? "bg-red-500" : "bg-neutral-400"
            }`} />
            <span className="text-[10px] font-mono text-neutral-500 uppercase">{selectedAgv.status.replace("_", " ")}</span>
            {selectedAgv.current_task_id && (
              <span className="text-[10px] font-mono text-neutral-400 ml-auto">{selectedAgv.current_task_id}</span>
            )}
          </div>
          {isChargingOrRouting(selectedAgv) && (
            <div className="mt-1 text-[10px] font-mono text-amber-600">
              {selectedAgv.charging_state === "charging"
                ? `Charging at ${selectedAgv.charging_station_destination || selectedAgv.current_node}`
                : `Routing to ${selectedAgv.charging_station_destination || "charger"}`}
            </div>
          )}
          {/* Battery bar */}
          <div className="mt-2 h-1.5 bg-neutral-200 rounded-full overflow-hidden">
            <div
              className="h-full rounded-full transition-all"
              style={{
                width: `${selectedAgv.battery}%`,
                backgroundColor: batteryColor(selectedAgv.battery),
              }}
            />
          </div>
        </div>
      )}

      {/* Fleet List */}
      <div className="flex-1 overflow-y-auto">
        <div className="px-4 py-2">
          <div className="text-[10px] font-mono text-neutral-400 mb-2">ALL VEHICLES</div>
          <div className="space-y-1">
            {fleet.map((agv) => (
              <button
                key={agv.id}
                onClick={() => selectAgv(agv.id)}
                className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-left transition-colors ${
                  selectedAgvId === agv.id ? "bg-neutral-100" : "hover:bg-neutral-50"
                }`}
              >
                <span className={`inline-block w-1.5 h-1.5 rounded-full ${
                  agv.status === "en_route" ? "bg-black" :
                  agv.status === "charging" ? "bg-amber-500" :
                  agv.status === "maintenance" ? "bg-red-500" : "bg-neutral-300"
                }`} />
                <span className="text-xs font-mono text-neutral-700 flex-1">{agv.id}</span>
                <span className="text-[10px] font-mono" style={{ color: batteryColor(agv.battery) }}>
                  {agv.battery.toFixed(0)}%
                </span>
                <span className="text-[10px] font-mono text-neutral-400 w-16 text-right">{agv.current_node}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
