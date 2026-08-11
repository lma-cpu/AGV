import { useMemo } from "react";
import { Boxes, Gauge as GaugeIcon, Navigation, Zap } from "lucide-react";
import { useStore } from "../../stores/useStore";
import PortMap from "../Map/PortMap";
import { Card, CardLabel, CardTitle, PageHeader, StatusBadge } from "../ui/ui";
import { isChargingOrRouting } from "../../helpers/battery";
import { agvsOnly } from "../../helpers/fleet";

export default function YardView() {
  const { fleet, graph } = useStore();

  const stats = useMemo(() => {
    const agvFleet = agvsOnly(fleet);
    const charging = agvFleet.filter((a) => isChargingOrRouting(a) || a.is_charging).length;
    const enRoute = agvFleet.filter((a) => a.status === "en_route").length;
    const congested = graph.edges.filter((e) => e.congestion > 0).length;
    const stations = graph.nodes.filter((n) => n.type === "charging").length;
    const occupied = agvFleet.filter((a) => a.charging_state === "charging" && a.charging_station_destination).length;
    return { charging, enRoute, congested, stations, occupied };
  }, [fleet, graph]);

  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        eyebrow="Operations & Routing"
        title="Pathfinding & Routing"
        subtitle="Interactive yard map with A*, Dijkstra comparison, congestion and live AGV routing"
        right={
          <div className="flex items-center gap-2">
            <StatusBadge label="live telemetry" tone="green" />
            <StatusBadge label={`${stats.enRoute} en route`} tone="accent" />
          </div>
        }
      />

      {/* Stat strip */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <Card>
          <div className="flex items-center gap-3">
            <span className="p-2 rounded-xl bg-accent/15 text-accent-strong"><Navigation className="w-4 h-4" /></span>
            <div>
              <CardLabel>AGVs Moving</CardLabel>
              <CardTitle className="mt-0.5">{stats.enRoute}</CardTitle>
            </div>
          </div>
        </Card>
        <Card>
          <div className="flex items-center gap-3">
            <span className="p-2 rounded-xl bg-emerald-500/15 text-emerald-400"><Zap className="w-4 h-4" /></span>
            <div>
              <CardLabel>Charging</CardLabel>
              <CardTitle className="mt-0.5">{stats.charging}</CardTitle>
            </div>
          </div>
        </Card>
        <Card>
          <div className="flex items-center gap-3">
            <span className="p-2 rounded-xl bg-amber-500/15 text-amber-400"><GaugeIcon className="w-4 h-4" /></span>
            <div>
              <CardLabel>Congested Lanes</CardLabel>
              <CardTitle className="mt-0.5">{stats.congested}</CardTitle>
            </div>
          </div>
        </Card>
        <Card>
          <div className="flex items-center gap-3">
            <span className="p-2 rounded-xl bg-blue-500/15 text-blue-400"><Boxes className="w-4 h-4" /></span>
            <div>
              <CardLabel>Stations Busy</CardLabel>
              <CardTitle className="mt-0.5">{stats.occupied}/{stats.stations}</CardTitle>
            </div>
          </div>
        </Card>
      </div>

      {/* Interactive map */}
      <Card className="!p-0 overflow-hidden" hover={false}>
        <div className="h-[calc(100vh-320px)] min-h-[460px]">
          <PortMap />
        </div>
      </Card>
    </div>
  );
}
