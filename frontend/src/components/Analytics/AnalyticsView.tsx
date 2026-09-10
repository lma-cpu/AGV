import { useMemo } from "react";
import { BarChart3, Receipt } from "lucide-react";
import { useStore } from "../../stores/useStore";
import { Card, CardLabel, CardTitle, PageHeader, StatusBadge, ProgressBar, Skeleton, MiniStat } from "../ui/ui";
import { Donut, AreaChart, Bars } from "../dashboard/charts";
import { isChargingOrRouting } from "../../helpers/battery";
import { activeCount, agvsOnly, cranesOnly } from "../../helpers/fleet";

export default function AnalyticsView() {
  const { fleet, graph, tasks, simTime, kpis } = useStore();
  // Same pre-first-push gate as the Dashboard — Analytics otherwise renders
  // a screen of zeros that snaps to values when the WS lands.
  const ready = fleet.length > 0 && graph.nodes.length > 0;
  const agvFleet = agvsOnly(fleet);
  const agvCount = agvFleet.length;
  const craneCount = cranesOnly(fleet).length;

  const statusSplit = useMemo(() => {
    const enRoute = activeCount(agvFleet);
    const charging = agvFleet.filter((a) => isChargingOrRouting(a) || a.is_charging).length;
    const idle = agvFleet.filter((a) => a.status === "idle").length;
    const maintenance = agvFleet.filter((a) => a.status === "maintenance").length;
    const disabled = agvFleet.filter((a) => a.status === "disabled").length;
    return { enRoute, charging, idle, maintenance, disabled };
  }, [agvFleet]);

  // Show the real value even at rest — hiding it reads as a glitch.
  const avgSpeed = agvCount ? agvFleet.reduce((s, a) => s + a.speed, 0) / agvCount : 0;

  // Planned-traversal load per corridor. Each congested edge contributes its
  // AGV share (not just its presence), bucketed by the corridor it serves:
  // quay ramps count as quay, while block/gate/yard/charge stubs inherit the
  // spine road they plug into. Stored n1/n2 order must not decide the bucket.
  const laneLoad = useMemo(() => {
    const zoneOf = new Map(graph.nodes.map((n) => [n.id, n.zone]));
    const buckets = { main: 0, secondary: 0, quay: 0 };
    for (const e of graph.edges) {
      if (e.congestion <= 0) continue;
      const z1 = zoneOf.get(e.n1) ?? "";
      const z2 = zoneOf.get(e.n2) ?? "";
      const corridor: keyof typeof buckets | null =
        z1 === "quay" || z2 === "quay" ? "quay"
        : z1 === "main_road" || z2 === "main_road" ? "main"
        : z1 === "secondary_road" || z2 === "secondary_road" ? "secondary"
        : null;
      if (corridor) buckets[corridor] += e.congestion;
    }
    return buckets;
  }, [graph]);

  // Bars are relative to the busiest corridor — the old fixed /10 and /3
  // denominators were invented constants unrelated to network size.
  const laneMax = Math.max(laneLoad.main, laneLoad.secondary, laneLoad.quay, 1);

  const batterySeries = useMemo(() => {
    const counts = [0, 0, 0, 0, 0];
    for (const a of agvsOnly(fleet)) {
      const i = Math.min(4, Math.floor(a.battery / 20));
      counts[i] += 1;
    }
    return counts;
  }, [fleet]);

  // Real work curve — task completions across the ENTIRE simulation, bucketed
  // to a "nice" step (5m/15m/1h…). Buckets are aligned to `step` boundaries so
  // the windows land on whole minutes of sim clock. Each bucket is converted
  // to a rate (moves/hr = count × 3600/step) so the y-axis reads in the same
  // "moves/hr" unit used everywhere else, and the axes are labelled.
  const throughput = useMemo(() => {
    const NICE_STEPS = [60, 120, 300, 600, 900, 1800, 3600, 7200];
    const step = NICE_STEPS.find((s) => simTime / s <= 12) ?? NICE_STEPS[NICE_STEPS.length - 1];
    const n = Math.max(1, Math.ceil(simTime / step));
    const counts = new Array<number>(n).fill(0);
    for (const t of tasks.completed) {
      const ts = t.completed_at || 0;
      if (!ts || ts > simTime) continue;
      counts[Math.min(n - 1, Math.floor(ts / step))] += 1;
    }
    // Rate per window so "moves/hr" is directly comparable across step sizes.
    const perHour = 3600 / step;
    const values = counts.map((c) => c * perHour);
    // Sparse x labels — start, midpoint, now — so the progression reads as
    // "throughput over sim time" without cluttering the chart.
    const idxs = n <= 1 ? [0] : n === 2 ? [0, n - 1] : [0, Math.floor((n - 1) / 2), n - 1];
    const xTicks = idxs.map((idx) => ({
      label: idx === 0 ? "0" : idx === n - 1 ? "now" : fmtClock(idx * step),
      frac: n > 1 ? idx / (n - 1) : 0,
    }));
    // Sparse y labels — just zero and a nice ceiling for the peak.
    const maxV = Math.max(...values, 0);
    const yTicks = maxV > 0 ? [0, ceilToNice(maxV)] : [0];
    return { values, xTicks, yTicks, step };
  }, [tasks, simTime]);

  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        right={
          <StatusBadge label={`${agvCount} AGVs · ${craneCount} cranes · avg ${avgSpeed.toFixed(1)} m/s`} tone="blue" />
        }
      />

      {ready ? (
      <>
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
              { l: "Charging", v: statusSplit.charging, c: "var(--agv-charging)" },
              { l: "Idle", v: statusSplit.idle, c: "var(--agv-idle)" },
              { l: "Maint.", v: statusSplit.maintenance, c: "var(--agv-maintenance)" },
              { l: "Disabled", v: statusSplit.disabled, c: "var(--agv-disabled)" },
            ].map((b) => (
              // Contained pill per row — the old bare flex row pushed the
              // number to the far edge, where it read as the next row's label.
              <div key={b.l} className="flex items-center gap-1.5 rounded-lg border border-line/60 bg-slate-500/10 px-2 py-1">
                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: b.c }} />
                <span className="text-xs font-mono text-ink-soft truncate">{b.l}</span>
                <span className="ml-auto font-dot text-[13px] font-bold text-ink tabular-nums">{b.v}</span>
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
        </Card>

        <Card className="xl:col-span-3 col-span-2">
          <CardLabel>Lane Congestion</CardLabel>
          <CardTitle className="mt-1">By Corridor</CardTitle>
          <div className="mt-4 space-y-3">
            <div>
              <div className="flex justify-between text-xs font-mono"><span className="text-ink-soft">Main road</span><span className="text-ink">{laneLoad.main}</span></div>
              <ProgressBar value={(laneLoad.main / laneMax) * 100} className="mt-1" barClassName="bg-amber-400" />
            </div>
            <div>
              <div className="flex justify-between text-xs font-mono"><span className="text-ink-soft">Secondary road</span><span className="text-ink">{laneLoad.secondary}</span></div>
              <ProgressBar value={(laneLoad.secondary / laneMax) * 100} className="mt-1" barClassName="bg-accent" />
            </div>
            <div>
              <div className="flex justify-between text-xs font-mono"><span className="text-ink-soft">Quay</span><span className="text-ink">{laneLoad.quay}</span></div>
              <ProgressBar value={(laneLoad.quay / laneMax) * 100} className="mt-1" barClassName="bg-emerald-500" />
            </div>
          </div>
        </Card>

        {/* Operating economics — cost data belongs beside utilization, not
            next to CSV downloads. */}
        <Card className="xl:col-span-3 col-span-2" hover={false}>
          <div className="flex items-center gap-2 mb-4">
            <span className="flex w-8 h-8 items-center justify-center rounded-lg bg-accent-soft text-accent-strong">
              <Receipt className="w-4 h-4" />
            </span>
            <div>
              <CardLabel>Economics</CardLabel>
              <CardTitle className="mt-0.5">Cost & Energy</CardTitle>
            </div>
          </div>
          <div className="space-y-2">
            <MiniStat label="Fleet cost" value={kpis ? `$${kpis.fleet_cost.toFixed(2)}` : "—"} />
            <MiniStat label="Energy cost" value={kpis ? `$${kpis.energy_cost.toFixed(2)}` : "—"} />
            <MiniStat label="Cost / move" value={kpis ? `$${kpis.cost_per_move.toFixed(3)}` : "—"} />
          </div>
          <p className="mt-2.5 text-xs font-mono text-ink-faint leading-relaxed">
            Cumulative since scenario start.
          </p>
        </Card>

        <Card className="xl:col-span-12 col-span-2">
          <div className="flex items-center justify-between">
            <div>
              <CardLabel>Throughput</CardLabel>
              <CardTitle className="mt-1">Tasks completed / hr</CardTitle>
            </div>
            <div className="flex items-center gap-3">
              <BarChart3 className="w-4 h-4 text-ink-faint" />
            </div>
          </div>
          <p className="mt-1 text-[11px] font-mono text-ink-faint">
            Container moves finished per hour of simulated time, per {fmtClock(throughput.step)} window.
          </p>

          <div className="mt-3">
            <AreaChart
              data={throughput.values}
              height={120}
              yTicks={throughput.yTicks}
              xTicks={throughput.xTicks}
              yFormatter={(v) => `${Math.round(v)}`}
              valueFormatter={(v) => `${Math.round(v)} moves/hr`}
              yLabel="moves/hr"
              xLabel="sim time"
            />
          </div>
        </Card>
      </div>
      </>
      ) : (
        <SectionSkeleton />
      )}
    </div>
  );
}

/** Compact sim-clock label for sparse x-axis ticks: "0", "90m", "2h30m". */
function fmtClock(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    return m ? `${h}h${m}` : `${h}h`;
  }
  return `${Math.max(1, Math.round(s / 60))}m`;
}

/** Smallest 1/2/5×10^n value ≥ `v` — a clean ceiling for the y-peak label. */
function ceilToNice(v: number): number {
  const pow = Math.pow(10, Math.floor(Math.log10(v)));
  const s = v / pow <= 1 ? 1 : v / pow <= 2 ? 2 : v / pow <= 5 ? 5 : 10;
  return s * pow;
}

/* Layout-mirroring placeholder for the pre-first-push state. */function SectionSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 xl:grid-cols-12 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={`s${i}`} className="col-span-2 xl:col-span-3 h-44" />
        ))}
        <Skeleton className="col-span-2 xl:col-span-12 h-56" />
      </div>
    </div>
  );
}