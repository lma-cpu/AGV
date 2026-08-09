import { useMemo } from "react";
import { Activity, BarChart3, Boxes, Clock, Network, Truck, Zap } from "lucide-react";
import { useStore } from "../../stores/useStore";
import { Card, CardLabel, CardTitle, PageHeader, StatusBadge, ProgressBar } from "../ui/ui";
import { Donut, Gauge, AreaChart, Bars } from "../dashboard/charts";
import { isChargingOrRouting } from "../../helpers/battery";
import { activeCount, agvsOnly, cranesOnly, fleetActive } from "../../helpers/fleet";

export default function AnalyticsView() {
  const { fleet, graph, tasks, events } = useStore();
  const agvFleet = agvsOnly(fleet);
  const agvCount = agvFleet.length;
  const craneCount = cranesOnly(fleet).length;

  const statusSplit = useMemo(() => {
    const agvFleet = agvsOnly(fleet);
    const enRoute = activeCount(agvFleet);
    const charging = agvFleet.filter((a) => isChargingOrRouting(a) || a.is_charging).length;
    const idle = agvFleet.filter((a) => a.status === "idle").length;
    const maintenance = agvFleet.filter((a) => a.status === "maintenance").length;
    const disabled = agvFleet.filter((a) => a.status === "disabled").length;
    return { enRoute, charging, idle, maintenance, disabled };
  }, [fleet]);

  const avgBattery = agvCount ? agvFleet.reduce((s, a) => s + a.battery, 0) / agvCount : 0;
  const avgSpeed = fleetActive(agvFleet) && agvCount ? agvFleet.reduce((s, a) => s + a.speed, 0) / agvCount : 0;

  const laneLoad = useMemo(() => {
    const buckets = { main: 0, secondary: 0, quay: 0 };
    for (const e of graph.edges) {
      if (e.congestion > 0) {
        const n1 = graph.nodes.find((n) => n.id === e.n1);
        const zone = n1?.zone || "";
        if (zone === "main_road") buckets.main += 1;
        else if (zone === "secondary_road") buckets.secondary += 1;
        else buckets.quay += 1;
      }
    }
    return buckets;
  }, [graph]);

  const zoneLoad = useMemo(() => {
    const zones = new Map<string, number>();
    for (const n of graph.nodes) {
      zones.set(n.zone, (zones.get(n.zone) || 0) + 1);
    }
    return zones;
  }, [graph]);

  const batterySeries = useMemo(() => {
    const counts = [0, 0, 0, 0, 0];
    for (const a of agvsOnly(fleet)) {
      const i = Math.min(4, Math.floor(a.battery / 20));
      counts[i] += 1;
    }
    return counts;
  }, [fleet]);

  const throughput = useMemo(() => {
    const now = Date.now() / 1000;
    const lastHour = events.filter((e) => now - e.timestamp < 3600);
    const steps = [0, 0, 0, 0, 0, 0, 0, 0];
    for (const e of lastHour) {
      const i = Math.min(7, Math.floor((now - e.timestamp) / 450));
      steps[i] += 1;
    }
    return steps;
  }, [events]);

  const taskHealth = useMemo(() => {
    const total = tasks.completed.length + tasks.active.length + tasks.pending.length;
    if (!total) return 0;
    return Math.round((tasks.completed.length / total) * 100);
  }, [tasks]);

  const chargingStations = graph.nodes.filter((n) => n.type === "charging").length;
  const quayCranes = graph.nodes.filter((n) => n.type === "crane").length;
  const capacity = graph.nodes.length
    ? Math.min(100, Math.round(((agvCount + tasks.pending.length + tasks.active.length) / Math.max(graph.nodes.length, 1)) * 100))
    : 0;

  const active = fleetActive(agvFleet);

  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        eyebrow="Performance Analytics"
        title="Analytics"
        subtitle="Fleet utilization, battery distribution and network load"
        right={
          <div className="flex items-center gap-2">
            <StatusBadge label={`${agvCount} AGVs · ${craneCount} cranes`} tone="blue" />
            <StatusBadge label="24h window" tone="neutral" />
          </div>
        }
      />

      {/* KPI row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
        <Card>
          <div className="flex items-center gap-3">
            <span className="p-2 rounded-xl bg-accent-soft text-accent-strong"><Truck className="w-4 h-4" /></span>
            <div>
              <CardLabel>Avg Speed</CardLabel>
              <CardTitle className="mt-0.5">{active ? `${avgSpeed.toFixed(1)}` : "—"} <span className="text-xs font-mono text-ink-faint">m/s</span></CardTitle>
            </div>
          </div>
        </Card>
        <Card>
          <div className="flex items-center gap-3">
            <span className="p-2 rounded-xl bg-emerald-50 text-emerald-600"><Zap className="w-4 h-4" /></span>
            <div>
              <CardLabel>Avg Battery</CardLabel>
              <CardTitle className="mt-0.5">{avgBattery.toFixed(0)}%</CardTitle>
            </div>
          </div>
        </Card>
        <Card>
          <div className="flex items-center gap-3">
            <span className="p-2 rounded-xl bg-blue-50 text-blue-600"><Activity className="w-4 h-4" /></span>
            <div>
              <CardLabel>Active Routes</CardLabel>
              <CardTitle className="mt-0.5">{statusSplit.enRoute}</CardTitle>
            </div>
          </div>
        </Card>
        <Card>
          <div className="flex items-center gap-3">
            <span className="p-2 rounded-xl bg-amber-50 text-amber-600"><Clock className="w-4 h-4" /></span>
            <div>
              <CardLabel>Task Completion</CardLabel>
              <CardTitle className="mt-0.5">{taskHealth}%</CardTitle>
            </div>
          </div>
        </Card>
      </div>

      {/* Charts grid */}
      <div className="grid grid-cols-2 xl:grid-cols-12 gap-4">
        <Card className="xl:col-span-3 col-span-2">
          <CardLabel>Fleet Status</CardLabel>
          <CardTitle className="mt-1">Breakdown</CardTitle>
          <div className="flex items-center justify-center mt-3">
            <Donut value={statusSplit.enRoute ? (statusSplit.enRoute / agvCount) * 100 : 0} size={130} stroke={13} label={`${statusSplit.enRoute}`} sub="en route" />
          </div>
          <div className="mt-3 grid grid-cols-2 gap-1.5">
            {[
              { l: "En Route", v: statusSplit.enRoute, c: "var(--color-accent)" },
              { l: "Charging", v: statusSplit.charging, c: "#34d399" },
              { l: "Idle", v: statusSplit.idle, c: "#94a3b8" },
              { l: "Maint.", v: statusSplit.maintenance, c: "#f43f5e" },
              { l: "Disabled", v: statusSplit.disabled, c: "#334155" },
            ].map((b) => (
              <div key={b.l} className="flex items-center gap-1.5 text-[10px] font-mono text-ink-soft">
                <span className="w-1.5 h-1.5 rounded-full" style={{ background: b.c }} />
                {b.l} <span className="ml-auto font-semibold text-ink">{b.v}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card className="xl:col-span-3 col-span-2">
          <CardLabel>Battery</CardLabel>
          <CardTitle className="mt-1">Distribution</CardTitle>
          <div className="mt-4">
            <Bars
              data={[
                { label: "0-20", value: batterySeries[0] },
                { label: "20-40", value: batterySeries[1] },
                { label: "40-60", value: batterySeries[2] },
                { label: "60-80", value: batterySeries[3] },
                { label: "80-100", value: batterySeries[4] },
              ]}
              height={104}
            />
          </div>
          <div className="mt-3 text-[10px] font-mono text-ink-faint">Vehicles per battery bucket</div>
        </Card>

        <Card className="xl:col-span-3 col-span-2">
          <CardLabel>Lane Congestion</CardLabel>
          <CardTitle className="mt-1">By Corridor</CardTitle>
          <div className="mt-4 space-y-3">
            <div>
              <div className="flex justify-between text-[10px] font-mono"><span className="text-ink-soft">Main road</span><span className="text-ink">{laneLoad.main}</span></div>
              <ProgressBar value={Math.min((laneLoad.main / 10) * 100, 100)} className="mt-1" barClassName="bg-amber-400" />
            </div>
            <div>
              <div className="flex justify-between text-[10px] font-mono"><span className="text-ink-soft">Secondary road</span><span className="text-ink">{laneLoad.secondary}</span></div>
              <ProgressBar value={Math.min((laneLoad.secondary / 10) * 100, 100)} className="mt-1" barClassName="bg-accent" />
            </div>
            <div>
              <div className="flex justify-between text-[10px] font-mono"><span className="text-ink-soft">Quay</span><span className="text-ink">{laneLoad.quay}</span></div>
              <ProgressBar value={Math.min((laneLoad.quay / 3) * 100, 100)} className="mt-1" barClassName="bg-emerald-500" />
            </div>
          </div>
        </Card>

        <Card className="xl:col-span-3 col-span-2">
          <CardLabel>Zones</CardLabel>
          <CardTitle className="mt-1">Network Nodes</CardTitle>
          <div className="mt-3 flex items-center justify-center">
            <Gauge value={graph.nodes.length ? Math.round((graph.nodes.filter((n) => n.zone !== "main_road" && n.zone !== "secondary_road").length / graph.nodes.length) * 100) : 0} size={110} label="facility" />
          </div>
          <div className="mt-2 max-h-24 overflow-y-auto soft-scroll space-y-1">
            {[...zoneLoad.entries()].sort((a, b) => b[1] - a[1]).map(([z, n]) => (
              <div key={z} className="flex justify-between text-[10px] font-mono text-ink-soft">
                <span className="capitalize">{z.replace("_", " ")}</span>
                <span className="text-ink">{n}</span>
              </div>
            ))}
          </div>
        </Card>

        <Card className="xl:col-span-6 col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <CardLabel>Throughput</CardLabel>
              <CardTitle className="mt-1">Events / hour</CardTitle>
            </div>
            <BarChart3 className="w-4 h-4 text-ink-faint" />
          </div>
          <div className="mt-3">
            <AreaChart data={throughput} height={110} />
          </div>
          <div className="mt-2 flex justify-between text-[9px] font-mono text-ink-faint">
            <span>60m ago</span><span>30m</span><span>now</span>
          </div>
        </Card>

        <Card className="xl:col-span-6 col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <CardLabel>Utilization</CardLabel>
              <CardTitle className="mt-1">Fleet Load</CardTitle>
            </div>
            <Boxes className="w-4 h-4 text-ink-faint" />
          </div>
          <div className="mt-3 flex items-center gap-6">
            <Donut value={statusSplit.enRoute ? (statusSplit.enRoute / agvCount) * 100 : 0} size={108} stroke={11} sub="moving" />
            <div className="flex-1 space-y-2.5">
              {[
                { l: "Busy", v: statusSplit.enRoute, m: agvCount },
                { l: "Charging", v: statusSplit.charging, m: agvCount },
                { l: "Available", v: statusSplit.idle + statusSplit.maintenance, m: agvCount },
              ].map((r) => (
                <div key={r.l}>
                  <div className="flex justify-between text-[10px] font-mono mb-1">
                    <span className="text-ink-soft">{r.l}</span>
                    <span className="text-ink">{r.v}</span>
                  </div>
                  <ProgressBar value={(r.v / Math.max(r.m, 1)) * 100} className="!h-1.5" />
                </div>
              ))}
            </div>
          </div>
        </Card>

        {/* Yard Configuration */}
        <Card className="xl:col-span-6 col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <CardLabel>Yard</CardLabel>
              <CardTitle className="mt-1">Yard Configuration</CardTitle>
            </div>
            <Network className="w-4 h-4 text-ink-faint" />
          </div>
          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-3">
              <StatRow label="Nodes" value={graph.nodes.length} pct={100} />
              <StatRow label="Corridors" value={graph.edges.length} pct={(graph.edges.length / 50) * 100} />
            </div>
            <div className="space-y-3">
              <StatRow label="Charging Stations" value={chargingStations} pct={100} />
              <StatRow label="Quay Cranes" value={quayCranes} pct={100} />
            </div>
          </div>
          <div className="mt-3 rounded-2xl bg-navy text-white px-4 py-3 flex items-center justify-between">
            <div>
              <div className="text-[9px] font-mono uppercase tracking-wide text-white/60">Current load</div>
              <div className="text-xl font-bold mt-0.5">{capacity}%</div>
            </div>
            <Boxes className="w-6 h-6 text-white/50" />
          </div>
        </Card>
      </div>
    </div>
  );
}

function StatRow({ label, value, pct }: { label: string; value: number; pct: number }) {
  return (
    <div>
      <div className="flex items-center justify-between text-[10px] font-mono">
        <span className="text-ink-soft">{label}</span>
        <span className="text-ink font-semibold">{value}</span>
      </div>
      <ProgressBar value={Math.min(pct, 100)} className="mt-1" barClassName="bg-accent" />
    </div>
  );
}
