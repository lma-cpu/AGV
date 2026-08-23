import { useStore } from "../../stores/useStore";
import { useState } from "react";
import { BatteryCharging, Zap, RefreshCw, X, ChevronRight } from "lucide-react";
import { isChargingOrRouting, batteryColor } from "../../helpers/battery";
import { Card, CardTitle, PageHeader, StatusBadge, ProgressBar, GlowButton } from "../ui/ui";
import { agvsOnly, cranesOnly } from "../../helpers/fleet";
import { apiReq } from "../../api/request";

interface ReplanResult {
  path?: string[];
  error?: string;
}

export default function FleetView() {
  // Detail selection lives in the store (not local state) so click-throughs
  // from alerts/notifications/map arrive here with the panel already open.
  const { fleet, selectAgv, selectedAgvId: detailAgv, searchQuery, pushToast } = useStore();
  const [busy, setBusy] = useState<"replan" | "charge" | null>(null);

  const agvFleet = agvsOnly(fleet);
  const cranes = cranesOnly(fleet);
  const agvMoving = agvFleet.filter((a) => a.status === "en_route").length;

  // Derived live route — a snapshot taken at click time goes stale the moment
  // the AGV replans or advances.
  const route =
    detailAgv ? fleet.find((a) => a.id === detailAgv)?.path ?? [] : [];

  const handleSelect = (id: string) => {
    selectAgv(detailAgv === id ? null : id);
  };

  const handleReplan = async (id: string) => {
    setBusy("replan");
    try {
      const data = await apiReq<ReplanResult>(`/api/agv/${id}/replan`, { method: "POST" });
      if (data.path) pushToast(`${id} replanned — ${data.path.length - 1} hops`, "success");
      else pushToast(data.error || `${id} replan failed`, "error");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : `${id} replan failed`, "error");
    } finally {
      setBusy(null);
    }
  };

  const handleCharge = async (id: string) => {
    setBusy("charge");
    try {
      const data = await apiReq<ReplanResult>(`/api/agv/${id}/replan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ force_charge: true }),
      });
      if (data.path) pushToast(`${id} routing to charger`, "success");
      else pushToast(data.error || `${id} charge reroute failed`, "error");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : `${id} charge reroute failed`, "error");
    } finally {
      setBusy(null);
    }
  };

  // Search covers AGVs only — cranes have their own strip above.
  const filtered = searchQuery
    ? agvFleet.filter(a =>
        a.id.toLowerCase().includes(searchQuery.toLowerCase()) ||
        a.current_node.toLowerCase().includes(searchQuery.toLowerCase()) ||
        a.status.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (a.destination || "").toLowerCase().includes(searchQuery.toLowerCase())
      )
    : agvFleet;

  const selected = fleet.find(a => a.id === detailAgv);

  const statusTone = (s: string) =>
    s === "en_route" ? "accent" : s === "charging" ? "amber" : s === "disabled" ? "dark" : s === "maintenance" ? "red" : "neutral";

  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        eyebrow="Fleet Operations"
        title="Fleet Management"
        subtitle={`${agvFleet.length} automated guided vehicles · ${cranes.length} cranes · live telemetry`}
        right={<StatusBadge label={`${agvMoving} moving`} tone="accent" />}
      />

      {/* Crane strip */}
      {cranes.length > 0 && (
        <div className="mb-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {cranes.map((c) => (
            <div key={c.id} className="card !p-3 flex items-center gap-3">
              <span className="w-9 h-9 rounded-xl bg-navy text-white flex items-center justify-center text-[10px] font-bold">
                {c.id.replace("CRANE-", "C")}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-xs font-mono font-semibold text-ink">{c.id}</div>
                <div className="text-[10px] font-mono text-ink-soft truncate">
                  {c.towing
                    ? `towing ${c.towing}${c.destination ? ` → ${c.destination}` : ""}`
                    : c.status === "en_route"
                      ? `rescuing ${c.current_node}`
                      : c.status}
                </div>
              </div>
              <StatusBadge label={c.towing ? "towing" : c.status} tone={c.towing ? "accent" : "neutral"} />
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_340px] gap-4 items-start">
        {/* Table */}
        <Card className="!p-0 overflow-hidden" hover={false}>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50/70 border-b border-line">
                  <th className="text-left px-4 py-3 text-[10px] font-mono font-medium text-ink-faint uppercase tracking-wide">ID</th>
                  <th className="text-left px-4 py-3 text-[10px] font-mono font-medium text-ink-faint uppercase tracking-wide">Status</th>
                  <th className="text-left px-4 py-3 text-[10px] font-mono font-medium text-ink-faint uppercase tracking-wide">Battery</th>
                  <th className="text-left px-4 py-3 text-[10px] font-mono font-medium text-ink-faint uppercase tracking-wide">Location</th>
                  <th className="text-left px-4 py-3 text-[10px] font-mono font-medium text-ink-faint uppercase tracking-wide">Destination</th>
                  <th className="text-left px-4 py-3 text-[10px] font-mono font-medium text-ink-faint uppercase tracking-wide">Task</th>
                  <th className="text-left px-4 py-3 text-[10px] font-mono font-medium text-ink-faint uppercase tracking-wide">Priority</th>
                  <th className="px-4 py-3" />
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 ? (
                  <tr><td colSpan={8} className="px-4 py-10 text-center text-xs text-ink-faint font-mono">No vehicles match your search</td></tr>
                ) : filtered.map((agv) => (
                  <tr
                    key={agv.id}
                    tabIndex={0}
                    aria-selected={detailAgv === agv.id}
                    className={`border-b border-line hover:bg-slate-50/60 cursor-pointer transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50 ${
                      detailAgv === agv.id ? "bg-slate-50/70" : ""
                    }`}
                    onClick={() => handleSelect(agv.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleSelect(agv.id);
                      }
                    }}
                  >
                    <td className="px-4 py-3 font-mono text-xs text-ink font-medium">{agv.id}</td>
                    <td className="px-4 py-3">
                      <StatusBadge label={agv.status} tone={statusTone(agv.status)} />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2 w-32">
                        {isChargingOrRouting(agv) && (
                          <BatteryCharging className="w-3.5 h-3.5 text-amber-500 animate-pulse shrink-0" />
                        )}
                        <ProgressBar value={agv.battery} className="!h-1.5" barClassName="" barColor={batteryColor(agv.battery)} />
                        <span className="font-mono text-[11px] whitespace-nowrap" style={{ color: batteryColor(agv.battery) }}>{agv.battery.toFixed(0)}%</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-[11px] text-ink-soft">{agv.current_node}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-ink-soft">{agv.destination || "—"}</td>
                    <td className="px-4 py-3 font-mono text-[11px] text-ink-soft">{agv.current_task_id || "—"}</td>
                    <td className="px-4 py-3">
                      <span className="font-mono text-[11px] text-ink-soft">{agv.priority || "—"}</span>
                    </td>
                    <td className="px-4 py-3">
                      <ChevronRight className={`w-3.5 h-3.5 text-ink-faint transition-transform ${detailAgv === agv.id ? "rotate-90 text-accent" : ""}`} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Detail panel */}
        {selected ? (
          <Card hover={false}>
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-xl bg-navy text-white flex items-center justify-center text-[10px] font-bold">
                  {selected.id.replace("AGV-", "")}
                </span>
                <div>
                  <CardTitle>{selected.id}</CardTitle>
                  <div className="mt-0.5"><StatusBadge label={selected.status} tone={statusTone(selected.status)} /></div>
                </div>
              </div>
              <button onClick={() => selectAgv(null)} aria-label="Close details" className="text-ink-faint hover:text-ink">
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Specs grid */}
            <div className="grid grid-cols-2 gap-2 mb-4">
              <div className="rounded-2xl bg-slate-50/70 border border-line p-3">
                <div className="text-[9px] font-mono text-ink-faint">BATTERY</div>
                <div className="text-base font-mono font-semibold text-ink mt-0.5">{selected.battery.toFixed(1)}%</div>
                {isChargingOrRouting(selected) && (
                  <div className="text-[9px] font-mono text-amber-600 mt-1">
                    <BatteryCharging className="w-3 h-3 inline-block mr-1 animate-pulse" />
                    {selected.charging_state === "charging"
                      ? `Charging at ${selected.charging_station_destination || selected.current_node}`
                      : `Routing to ${selected.charging_station_destination || "charger"}`}
                  </div>
                )}
                <ProgressBar value={selected.battery} className="mt-2 !h-1.5" barClassName="" barColor={batteryColor(selected.battery)} />
              </div>
              <div className="rounded-2xl bg-slate-50/70 border border-line p-3">
                <div className="text-[9px] font-mono text-ink-faint">SPEED</div>
                <div className="text-base font-mono font-semibold text-ink mt-0.5">{selected.speed.toFixed(1)}</div>
                <div className="text-[9px] font-mono text-ink-faint">m/s</div>
              </div>
              <div className="rounded-2xl bg-slate-50/70 border border-line p-3">
                <div className="text-[9px] font-mono text-ink-faint">LOCATION</div>
                <div className="text-sm font-mono font-semibold text-ink mt-0.5">{selected.current_node}</div>
              </div>
              <div className="rounded-2xl bg-slate-50/70 border border-line p-3">
                <div className="text-[9px] font-mono text-ink-faint">DESTINATION</div>
                <div className="text-sm font-mono font-semibold text-ink mt-0.5">{selected.destination || "—"}</div>
              </div>
            </div>

            {/* Route preview */}
            {route.length > 1 && (
              <div className="mb-4">
                <div className="text-[9px] font-mono text-ink-faint mb-1">ROUTE ({route.length - 1} hops)</div>
                <div className="flex flex-wrap gap-1">
                  {route.slice(0, 8).map((n, i) => (
                    <span key={i} className="text-[9px] font-mono bg-slate-100 text-ink-soft px-1.5 py-0.5 rounded">
                      {n}{i < route.length - 1 && route.length > 1 ? "→" : ""}
                    </span>
                  ))}
                  {route.length > 8 && <span className="text-[9px] font-mono text-ink-faint">+{route.length - 8} more</span>}
                </div>
              </div>
            )}

            {/* Actions */}
            <div className="space-y-2">
              <GlowButton
                onClick={() => handleReplan(selected.id)}
                disabled={busy !== null}
                className="w-full py-2 text-xs font-mono disabled:opacity-60"
              >
                <RefreshCw className={`w-3 h-3 ${busy === "replan" ? "animate-spin" : ""}`} />
                {busy === "replan" ? "Replanning…" : "Replan Route"}
              </GlowButton>
              <button
                onClick={() => handleCharge(selected.id)}
                disabled={busy !== null}
                className="w-full flex items-center justify-center gap-1.5 text-xs font-mono bg-accent-soft text-accent-strong py-2 rounded-xl hover:bg-accent/20 transition-all disabled:opacity-60"
              >
                <Zap className={`w-3 h-3 ${busy === "charge" ? "animate-pulse" : ""}`} />
                {busy === "charge" ? "Routing…" : "Send to Charge"}
              </button>
            </div>
          </Card>
        ) : (
          <Card className="flex flex-col items-center justify-center text-center !py-12" hover={false}>
            <span className="w-12 h-12 rounded-2xl bg-slate-50 border border-line flex items-center justify-center mb-3">
              <RefreshCw className="w-5 h-5 text-ink-faint" />
            </span>
            <CardTitle>No vehicle selected</CardTitle>
            <p className="mt-1 text-xs text-ink-soft max-w-[200px]">Select a row to view details, route and control actions.</p>
          </Card>
        )}
      </div>
    </div>
  );
}
