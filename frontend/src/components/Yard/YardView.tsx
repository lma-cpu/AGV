import { useMemo } from "react";
import { Boxes, Gauge as GaugeIcon, Navigation, Zap } from "lucide-react";
import { useStore } from "../../stores/useStore";
import PortMap from "../Map/PortMap";
import { Card, PageHeader, StatusBadge, Stat } from "../ui/ui";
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
        eyebrow="Operations"
        title="Operations"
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
        <Stat label="AGVs Moving" value={stats.enRoute} tone="accent" icon={<Navigation className="w-4 h-4" />} />
        <Stat label="Charging" value={stats.charging} tone="green" icon={<Zap className="w-4 h-4" />} />
        <Stat label="Congested Lanes" value={stats.congested} tone="amber" icon={<GaugeIcon className="w-4 h-4" />} />
        <Stat label="Stations Busy" value={`${stats.occupied}/${stats.stations}`} tone="blue" icon={<Boxes className="w-4 h-4" />} />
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
