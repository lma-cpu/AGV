import { useStore } from "../../stores/useStore";
import { useEffect, useState } from "react";
import { BatteryCharging, Zap, RefreshCw, X, Search, Send, ChevronRight } from "lucide-react";
import { isChargingOrRouting, batteryColor } from "../../helpers/battery";
import { Card, CardTitle, PageHeader, StatusBadge, ProgressBar, GlowButton } from "../ui/ui";
import { agvsOnly, cranesOnly } from "../../helpers/fleet";
import { apiReq } from "../../api/request";
import type { AGV } from "../../types";

interface ReplanResult {
  path?: string[];
  error?: string;
}

export default function FleetView() {
  const { fleet, selectAgv, selectCrane, selectedAgvId, selectedCraneId, searchQuery, pushToast, batteryThreshold } = useStore();
  const [busy, setBusy] = useState<"replan" | "charge" | "dispatch" | null>(null);
  const [dispatchCrane, setDispatchCrane] = useState<string | null>(null);
  const [dispatchQuery, setDispatchQuery] = useState("");
  const [detailTab, setDetailTab] = useState<"agv" | "crane">("agv");

  const agvFleet = agvsOnly(fleet)
    .slice()
    .sort((a, b) => {
      const na = Number(a.id.replace(/^AGV-/, "")) || 0;
      const nb = Number(b.id.replace(/^AGV-/, "")) || 0;
      return na - nb;
    });
  const cranes = cranesOnly(fleet);
  const agvMoving = agvFleet.filter((a) => a.status === "en_route").length;

  const rescuableAgvs = agvFleet.filter((a) => a.rescuable);
  const dispatchTargets = (dispatchQuery
    ? agvFleet.filter(
        (a) =>
          a.id.toLowerCase().includes(dispatchQuery.toLowerCase()) ||
          a.current_node.toLowerCase().includes(dispatchQuery.toLowerCase())
      )
    : agvFleet
  ).sort((a, b) => Number(b.rescuable ?? false) - Number(a.rescuable ?? false));

  const route =
    selectedAgvId ? fleet.find((a) => a.id === selectedAgvId)?.path ?? [] : [];

  const handleSelect = (id: string) => {
    selectAgv(selectedAgvId === id ? null : id);
  };

  const toggleCrane = (id: string) => {
    selectCrane(selectedCraneId === id ? null : id);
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

  const handleDispatch = async (targetId: string) => {
    if (!dispatchCrane) return;
    setBusy("dispatch");
    try {
      const data = await apiReq<{ message?: string; error?: string }>(
        `/api/crane/${dispatchCrane}/rescue`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ agv_id: targetId }),
        }
      );
      if (data.error) pushToast(data.error, "error");
      else pushToast(data.message || `${dispatchCrane} dispatched`, "success");
    } catch (err) {
      pushToast(err instanceof Error ? err.message : "Dispatch failed", "error");
    } finally {
      setBusy(null);
      setDispatchQuery("");
      setDispatchCrane(null);
    }
  };

  // The AGV list is separate from cranes — cranes render as their own cards.
  // The top-nav search queries both lists.
  const matchesSearch = (a: AGV) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      a.id.toLowerCase().includes(q) ||
      a.current_node.toLowerCase().includes(q) ||
      a.status.toLowerCase().includes(q) ||
      (a.destination || "").toLowerCase().includes(q)
    );
  };
  const filtered = agvFleet.filter(matchesSearch);
  const filteredCranes = cranes.filter(matchesSearch);

  // AGV and crane selections are independent (each has its own store slot),
  // so picking a crane never clears the AGV detail card and vice-versa.
  const selectedAgv = fleet.find(a => a.id === selectedAgvId && !a.is_crane);
  const selectedCrane = cranes.find(c => c.id === selectedCraneId);

  // The shared details card below shows whichever is active. When both a crane
  // and an AGV are selected, a small segment switcher picks which one fills it.
  const bothSelected = !!selectedAgv && !!selectedCrane;
  const activeTab: "agv" | "crane" | null = bothSelected ? detailTab : selectedAgv ? "agv" : selectedCrane ? "crane" : null;
  const detail = activeTab === "agv" ? selectedAgv : activeTab === "crane" ? selectedCrane : undefined;

  useEffect(() => {
    if (selectedAgvId) setDetailTab("agv");
  }, [selectedAgvId]);

  useEffect(() => {
    if (selectedCraneId) setDetailTab("crane");
  }, [selectedCraneId]);

  const statusTone = (s: string) =>
    s === "en_route" ? "accent" : s === "charging" ? "amber" : s === "disabled" ? "dark" : s === "maintenance" ? "red" : "neutral";

  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        right={<StatusBadge label={`${agvMoving} moving`} tone="accent" />}
      />

      <div className="flex gap-4 items-start">
        <Card className="!p-0 overflow-hidden flex flex-col flex-1" hover={false}>
          <div className="overflow-y-auto overscroll-contain" style={{ height: 336 }}>
            {filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-16 text-center">
                <Search className="w-8 h-8 text-ink-faint mb-3" />
                <div className="text-xs font-mono text-ink-faint">No vehicles match your search</div>
              </div>
            ) : (
              <div className="p-2 space-y-1.5">
                {filtered.map((agv, index) => {
                  const isSelected = selectedAgvId === agv.id;
                  const displayNum = String(index + 1).padStart(2, "0");
                  return (
                    <button
                      key={agv.id}
                      tabIndex={0}
                      aria-selected={isSelected}
                      onClick={() => handleSelect(agv.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          handleSelect(agv.id);
                        }
                      }}
                      className={`w-full text-left px-3 py-3.5 rounded-xl border transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
                        isSelected
                          ? "border-accent bg-accent/5 shadow-sm"
                          : "border-line hover:border-slate-300 hover:bg-slate-50/60"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                          <span className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-dot ${
                            isSelected ? "bg-accent text-white" : "bg-slate-100 text-ink-soft"
                          }`}>
                            {displayNum}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-dot font-semibold text-ink">{agv.id}</div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge label={agv.status} tone={statusTone(agv.status)} />
                          <ChevronRight className={`w-4 h-4 transition-transform ${isSelected ? "rotate-90 text-accent" : "text-ink-faint"}`} />
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </Card>

        <Card className="!p-0 overflow-hidden flex flex-col flex-1" hover={false}>
          <div className="overflow-y-auto overscroll-contain" style={{ height: 336 }}>
            {filteredCranes.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <Send className="w-8 h-8 text-ink-faint mb-3" />
                <div className="text-xs font-mono text-ink-faint">{cranes.length === 0 ? "No cranes deployed" : "No cranes match your search"}</div>
              </div>
            ) : (
              <div className="p-2 space-y-1.5">
                {filteredCranes.map((c) => {
                  const isSelected = selectedCraneId === c.id;
                  return (
                    <button
                      key={c.id}
                      tabIndex={0}
                      aria-selected={isSelected}
                      onClick={() => toggleCrane(c.id)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          toggleCrane(c.id);
                        }
                      }}
                      className={`w-full text-left px-3 py-3.5 rounded-xl border transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
                        isSelected
                          ? "border-accent bg-accent/5 shadow-sm"
                          : "border-line hover:border-slate-300 hover:bg-slate-50/60"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-2.5">
                          <span className={`w-8 h-8 rounded-lg flex items-center justify-center text-xs font-dot ${
                            isSelected ? "bg-accent text-white" : "bg-navy text-white"
                          }`}>
                            {c.id.replace("CRANE-", "C")}
                          </span>
                          <div className="min-w-0">
                            <div className="text-xs font-dot font-semibold text-ink">{c.id}</div>
                            <div className="text-[10px] font-mono text-ink-soft truncate">
                              {c.towing
                                ? `towing ${c.towing}${c.destination ? ` → ${c.destination}` : ""}`
                                : c.status === "en_route"
                                  ? `rescuing ${c.current_node}`
                                  : c.status}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge label={c.towing ? "towing" : c.status} tone={c.towing ? "accent" : statusTone(c.status)} />
                          <ChevronRight className={`w-4 h-4 transition-transform ${isSelected ? "rotate-90 text-accent" : "text-ink-faint"}`} />
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </Card>
      </div>

        <Card className="!p-0 flex flex-col overflow-hidden mt-4" hover={false}>
          {detail ? (
            <>
              <div className="px-4 py-3 border-b border-line bg-slate-50/70 flex items-center justify-between shrink-0">
                <div className="flex items-center gap-2.5">
                  <span className="w-8 h-8 rounded-xl bg-navy text-white flex items-center justify-center text-xs font-dot">
                    {detail.id.replace(/^(AGV-|CRANE-)/, detail.id.startsWith("AGV") ? "" : "C")}
                  </span>
                  <div>
                    <CardTitle>{detail.id}</CardTitle>
                    <div className="mt-0.5">
                      {activeTab === "crane"
                        ? <StatusBadge label={detail.towing ? "towing" : detail.status} tone={detail.towing ? "accent" : statusTone(detail.status)} />
                        : <StatusBadge label={detail.status} tone={statusTone(detail.status)} />}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {bothSelected && (
                    <div className="flex rounded-lg border border-line bg-white p-0.5">
                      <button
                        onClick={() => setDetailTab("agv")}
                        className={`text-[10px] font-mono px-2.5 py-1 rounded-md ${detailTab === "agv" ? "bg-navy text-white" : "text-ink-faint hover:text-ink"}`}
                      >
                        AGV
                      </button>
                      <button
                        onClick={() => setDetailTab("crane")}
                        className={`text-[10px] font-mono px-2.5 py-1 rounded-md ${detailTab === "crane" ? "bg-navy text-white" : "text-ink-faint hover:text-ink"}`}
                      >
                        Crane
                      </button>
                    </div>
                  )}
                  <button
                    onClick={() => (activeTab === "crane" ? selectCrane(null) : selectAgv(null))}
                    aria-label="Close details"
                    className="text-ink-faint hover:text-ink"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {activeTab === "agv" ? (
                <div className="overflow-y-auto overscroll-contain p-4">
                  <div className="grid grid-cols-2 gap-3 mb-4">
                    <div className="rounded-2xl bg-slate-50/70 border border-line p-4">
                      <div className="text-[11px] font-mono text-ink-faint">BATTERY</div>
                      <div className="text-lg font-dot font-semibold text-ink mt-1">{detail.battery.toFixed(1)}%</div>
                      {isChargingOrRouting(detail) && (
                        <div className="text-xs font-mono text-amber-600 mt-1.5">
                          <BatteryCharging className="w-3 h-3 inline-block mr-1 animate-pulse" />
                          {detail.charging_state === "charging"
                            ? `Charging at ${detail.charging_station_destination || detail.current_node}`
                            : `Routing to ${detail.charging_station_destination || "charger"}`}
                        </div>
                      )}
                      <ProgressBar value={detail.battery} className="mt-2 !h-1.5" barClassName="" barColor={batteryColor(detail.battery)} />
                    </div>
                    <div className="rounded-2xl bg-slate-50/70 border border-line p-4">
                      <div className="text-[11px] font-mono text-ink-faint">SPEED</div>
                      <div className="text-lg font-dot font-semibold text-ink mt-1">{detail.speed.toFixed(1)}</div>
                      <div className="text-xs font-mono text-ink-faint">m/s</div>
                    </div>
                    <div className="rounded-2xl bg-slate-50/70 border border-line p-4">
                      <div className="text-[11px] font-mono text-ink-faint">LOCATION</div>
                      <div className="text-sm font-mono font-semibold text-ink mt-1">{detail.current_node}</div>
                    </div>
                    <div className="rounded-2xl bg-slate-50/70 border border-line p-4">
                      <div className="text-[11px] font-mono text-ink-faint">DESTINATION</div>
                      <div className="text-sm font-mono font-semibold text-ink mt-1">{detail.destination || "—"}</div>
                    </div>
                  </div>

                  {route.length > 1 && (
                    <div className="mb-4">
                      <div className="text-[11px] font-mono text-ink-faint mb-2">ROUTE ({route.length - 1} hops)</div>
                      <div className="flex flex-wrap gap-1.5">
                        {route.slice(0, 10).map((n, i) => (
                          <span key={i} className="text-xs font-mono bg-slate-100 text-ink-soft px-2 py-1 rounded-lg">
                            {n}{i < route.length - 1 ? " →" : ""}
                          </span>
                        ))}
                        {route.length > 10 && <span className="text-xs font-mono text-ink-faint">+{route.length - 10} more</span>}
                      </div>
                    </div>
                  )}

                  <div className="space-y-2">
                    <GlowButton
                      onClick={() => handleReplan(detail.id)}
                      disabled={busy !== null}
                      className="w-full py-2.5 text-xs font-mono disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${busy === "replan" ? "animate-spin" : ""}`} />
                      {busy === "replan" ? "Replanning…" : "Replan Route"}
                    </GlowButton>
                    <button
                      onClick={() => handleCharge(detail.id)}
                      disabled={busy !== null}
                      className="w-full flex items-center justify-center gap-1.5 text-xs font-mono bg-accent-soft text-accent-strong py-2.5 rounded-lg hover:bg-accent/20 transition-all disabled:opacity-60"
                    >
                      <Zap className={`w-3.5 h-3.5 ${busy === "charge" ? "animate-pulse" : ""}`} />
                      {busy === "charge" ? "Routing…" : "Send to Charge"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="overflow-y-auto overscroll-contain p-4">
                  <div className="grid grid-cols-2 gap-3 mb-4">
                    <div className="rounded-2xl bg-slate-50/70 border border-line p-4">
                      <div className="text-[11px] font-mono text-ink-faint">STATUS</div>
                      <div className="text-lg font-dot font-semibold text-ink mt-1 capitalize">
                        {detail.towing ? "towing" : detail.status.replace("_", " ")}
                      </div>
                      {detail.towing && (
                        <div className="text-xs font-mono text-accent-strong mt-1.5">
                          <Send className="w-3 h-3 inline-block mr-1" />
                          towing {detail.towing}
                        </div>
                      )}
                    </div>
                    <div className="rounded-2xl bg-slate-50/70 border border-line p-4">
                      <div className="text-[11px] font-mono text-ink-faint">LOCATION</div>
                      <div className="text-sm font-mono font-semibold text-ink mt-1">{detail.current_node}</div>
                    </div>
                    <div className="rounded-2xl bg-slate-50/70 border border-line p-4">
                      <div className="text-[11px] font-mono text-ink-faint">DESTINATION</div>
                      <div className="text-sm font-mono font-semibold text-ink mt-1">{detail.destination || "—"}</div>
                    </div>
                    <div className="rounded-2xl bg-slate-50/70 border border-line p-4">
                      <div className="text-[11px] font-mono text-ink-faint">ROLE</div>
                      <div className="text-sm font-mono font-semibold text-ink mt-1">Rescue crane</div>
                    </div>
                  </div>

                  <div className="space-y-2">
                    {detail.towing || detail.status === "en_route" ? (
                      <div className="text-xs font-mono text-ink-faint bg-slate-50/70 border border-line rounded-lg px-3 py-2.5 text-center">
                        {detail.towing
                          ? `Crane is occupied — towing ${detail.towing}`
                          : `Crane is en route — rescuing ${detail.current_node}`}
                      </div>
                    ) : (
                      <GlowButton
                        onClick={() => setDispatchCrane(detail.id)}
                        disabled={busy !== null}
                        className="w-full py-2.5 text-xs font-mono disabled:opacity-60"
                      >
                        <Send className="w-3.5 h-3.5" />
                        Dispatch {detail.id}
                      </GlowButton>
                    )}
                  </div>
                </div>
              )}
            </>
          ) : (
            <div className="flex flex-col items-center justify-center text-center py-12">
              <span className="w-14 h-14 rounded-2xl bg-slate-50 border border-line flex items-center justify-center mb-4">
                <Send className="w-6 h-6 text-ink-faint" />
              </span>
              <CardTitle>No vehicle selected</CardTitle>
              <div className="text-xs font-mono text-ink-faint mt-1">Click an AGV or crane to view details</div>
            </div>
          )}
        </Card>

      {dispatchCrane && (
        <div
          className="fixed inset-0 z-50 bg-black/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setDispatchCrane(null)}
        >
          <div
            className="card w-full max-w-lg !p-5 max-h-[85vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-3">
              <div>
                <CardTitle>Dispatch {dispatchCrane}</CardTitle>
                <div className="text-xs font-mono text-ink-soft mt-0.5">
                  {rescuableAgvs.length} in need of rescue
                </div>
              </div>
              <button onClick={() => setDispatchCrane(null)} aria-label="Close" className="text-ink-faint hover:text-ink">
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className="relative block mb-3">
              <Search className="w-3.5 h-3.5 text-ink-faint absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={dispatchQuery}
                onChange={(e) => setDispatchQuery(e.target.value)}
                placeholder="Search AGV or node…"
                className="w-full border border-line rounded-lg py-2 pl-9 pr-3 text-xs font-mono text-ink placeholder:text-ink-faint focus:outline-none focus:ring-2 focus:ring-accent/40"
              />
            </label>

            <div className="flex-1 overflow-y-auto -mx-1 px-1 space-y-1">
              {dispatchTargets.length === 0 ? (
                <div className="py-10 text-center text-xs font-mono text-ink-faint">No AGVs match</div>
              ) : (
                dispatchTargets.map((a) => {
                  const rescuable = !!a.rescuable;
                  return (
                    <button
                      key={a.id}
                      onClick={() => handleDispatch(a.id)}
                      disabled={busy !== null}
                      className={`w-full flex items-center gap-2.5 text-left p-2.5 rounded-xl border transition-all disabled:opacity-60 ${
                        rescuable
                          ? "border-rose-200 bg-rose-50/60 hover:bg-rose-50"
                          : "border-line bg-slate-50/40 hover:bg-slate-50"
                      }`}
                    >
                      <span className="font-mono text-xs font-semibold text-ink w-24 shrink-0">{a.id}</span>
                      <ProgressBar value={a.battery} className="!h-1.5 flex-1" barClassName="" barColor={batteryColor(a.battery)} />
                      <span className="font-mono text-xs whitespace-nowrap" style={{ color: batteryColor(a.battery) }}>{a.battery.toFixed(0)}%</span>
                      <span className="font-mono text-xs text-ink-faint">{a.current_node}</span>
                      {rescuable && (
                        <span className="text-[11px] font-mono font-semibold text-rose-600 bg-rose-100 px-1.5 py-0.5 rounded shrink-0">
                          needs crane
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>

            <p className="text-xs font-mono text-ink-faint mt-3">
              Cranes can only tow a disabled AGV, or an idle AGV at/below the {Math.round(batteryThreshold)}% charge threshold.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}
