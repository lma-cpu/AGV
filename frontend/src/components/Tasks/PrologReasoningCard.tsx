import { useEffect, useState } from "react";
import { BrainCircuit, CheckCircle2, ChevronDown, ChevronRight, XCircle, Radio } from "lucide-react";
import { Card, CardLabel, CardTitle, StatusBadge } from "../ui/ui";
import { apiReq } from "../../api/request";
import { formatSimClock } from "../../helpers/time";
import type { PrologHistoryEntry, PrologStatus } from "../../types";

const REASON_LABELS: Record<string, string> = {
  not_idle: "not idle",
  below_floor: "battery below floor",
  already_chosen: "already assigned this round",
};

const REASON_TONES: Record<string, string> = {
  not_idle: "text-ink-faint",
  below_floor: "text-rose-600 dark:text-rose-400",
  already_chosen: "text-amber-600 dark:text-amber-400",
};

/* How the winner won — straight out of the KB's win_reason/3. */
const WHY_LABELS: Record<string, string> = {
  nearest: "closest AGV",
  tie_break_battery: "tie won by higher battery",
  congestion_avoided: "longer route — avoids congested area",
  only_candidate: "only eligible AGV",
};

const WHY_TONES: Record<string, string> = {
  nearest: "text-emerald-600 dark:text-emerald-400",
  tie_break_battery: "text-sky-600 dark:text-sky-400",
  congestion_avoided: "text-ink-soft",
  only_candidate: "text-amber-600 dark:text-amber-400",
};

export default function PrologReasoningCard() {
  const [status, setStatus] = useState<PrologStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [view, setView] = useState<"live" | "history">("live");
  const [history, setHistory] = useState<PrologHistoryEntry[]>([]);
  const [expandedRound, setExpandedRound] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const s = await apiReq<PrologStatus>("/api/prolog/status");
        if (!cancelled) {
          setStatus(s);
          setError(null);
        }
      } catch {
        if (!cancelled) setError("Prolog status unavailable");
      }
    };
    load();
    // Poll fast while Prolog dispatch is active; otherwise a slow refresh is
    // enough to keep the availability/policy badge current.
    const period = status !== null && status.assignment_policy.includes("prolog") ? 3000 : 15000;
    const id = setInterval(load, period);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [status?.assignment_policy]);

  const isProlog = status?.assignment_policy === "prolog";
  const last = status?.last_dispatch;

  useEffect(() => {
    if (!isProlog) return;
    let cancelled = false;
    const loadHistory = async () => {
      try {
        const h = await apiReq<{ history: PrologHistoryEntry[] }>("/api/prolog/history");
        if (!cancelled) setHistory(h.history ?? []);
      } catch {
        /* transient — next poll retries */
      }
    };
    void loadHistory();
    const id = setInterval(loadHistory, 5000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [isProlog]);

  const toggle = (taskId: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(taskId)) next.delete(taskId);
      else next.add(taskId);
      return next;
    });

  const toggleAll = () => {
    if (!last) return;
    const allIds = last.decisions.map((d) => d.task_id);
    const allExpanded = allIds.length > 0 && expanded.size >= allIds.length;
    setExpanded(allExpanded ? new Set() : new Set(allIds));
  };

  const candidatesByTask = new Map<string, { agv_id: string; battery: number; distance: number }[]>();
  const rejectedByTask = new Map<string, { agv_id: string; battery: number; reason: string }[]>();
  last?.trace.candidates.forEach((c) => {
    const list = candidatesByTask.get(c.task_id) ?? [];
    list.push(c);
    candidatesByTask.set(c.task_id, list);
  });
  last?.trace.rejected.forEach((r) => {
    const list = rejectedByTask.get(r.task_id) ?? [];
    list.push(r);
    rejectedByTask.set(r.task_id, list);
  });

  return (
    <Card>
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="flex w-8 h-8 items-center justify-center rounded-lg bg-accent-soft text-accent-strong">
            <BrainCircuit className="w-4 h-4" />
          </span>
          <div>
            <CardLabel>Why this AGV?</CardLabel>
            <CardTitle className="mt-0.5">Prolog Dispatch Trace</CardTitle>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {last?.ok && last.source === "reassignment" && (
            <StatusBadge label="recovery reassignment" tone="amber" />
          )}
          {!status?.available ? (
            <StatusBadge label="swipl not installed — Python fallback" tone="neutral" />
          ) : !isProlog ? (
            <StatusBadge label="Prolog dispatch off" tone="neutral" />
          ) : (
            <StatusBadge label={`policy: ${status.assignment_policy}`} tone="accent" />
          )}
        </div>
      </div>

      {error && <p className="mt-4 text-[13px] font-mono text-rose-600 dark:text-rose-400">{error}</p>}

      {!error && status?.available && isProlog && (
        <div className="mt-3 flex items-center gap-1">
          {(
            [
              ["live", "Live trace"],
              ["history", `History · ${history.length}`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setView(key)}
              className={`px-2.5 py-1 rounded-lg text-xs font-mono transition-colors ${
                view === key
                  ? "bg-accent-soft text-accent-strong font-semibold"
                  : "text-ink-faint hover:bg-slate-500/10 hover:text-ink-soft"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {!error && !isProlog && (
        <div className="mt-4 rounded-2xl border border-dashed border-line/60 px-3 py-8 text-center text-[13px] font-mono text-ink-faint">
          Enable <span className="text-accent-strong">Prolog dispatch</span> in Simulation → Configure to see the
          eligibility trace.
        </div>
      )}

      {!error && isProlog && view === "live" && (!last || !last.ok) && (
        <div className="mt-4 rounded-2xl border border-dashed border-line/60 px-3 py-8 text-center text-[13px] font-mono text-ink-faint">
          {!last
            ? "Waiting for the first Prolog dispatch round…"
            : last.error ?? "No pending tasks in the last round."}
        </div>
      )}

      {!error && isProlog && view === "live" && last?.ok && (
        <div className="mt-4">
          {last.decisions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line/60 px-3 py-8 text-center text-[13px] font-mono text-ink-faint">
              {last.outcome === "no_idle_agv"
                ? "All AGVs are busy — waiting for a free AGV."
                : "No tasks were dispatched in the last round."}
            </div>
          ) : (
            <>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-mono text-ink-faint">
                  {last.decisions.length} decision{last.decisions.length === 1 ? "" : "s"} · {last.elapsed_ms}ms round
                </span>
                <button
                  onClick={toggleAll}
                  className="text-xs font-mono text-accent-strong hover:underline"
                >
                  {last.decisions.length > 0 && expanded.size >= last.decisions.length ? "Collapse all" : "Expand all"}
                </button>
              </div>

              <div className="space-y-2">
                {last.decisions.map((d) => {
                  const isOpen = expanded.has(d.task_id);
                  const chosenCand = (candidatesByTask.get(d.task_id) ?? []).find((c) => c.agv_id === d.agv_id);
                  const congestionPenalty =
                    chosenCand && d.effective_cost !== undefined
                      ? d.effective_cost - Math.round(chosenCand.distance)
                      : null;
                  return (
                    <div key={d.task_id} className="rounded-2xl border border-line/60 bg-slate-500/10 overflow-hidden">
                      <button
                        onClick={() => toggle(d.task_id)}
                        className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-white/5 transition-colors"
                      >
                        {isOpen ? (
                          <ChevronDown className="w-3.5 h-3.5 text-ink-faint shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 text-ink-faint shrink-0" />
                        )}
                        <span className="text-xs font-mono text-accent-strong font-semibold">{d.task_id}</span>
                        <span className="text-xs font-mono text-ink-faint">{d.pickup} →</span>
                        <span className="flex items-center gap-1.5 text-xs font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                          <Radio className="w-3 h-3" />
                          {d.agv_id}
                        </span>
                        {d.source === "reassignment" && (
                          <span className="px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[11px] font-mono shrink-0">
                            recovery
                          </span>
                        )}
                        <span className="ml-auto flex items-center gap-3 text-xs font-mono text-ink-faint shrink-0">
                          <span>{d.battery.toFixed(0)}%</span>
                          <span title="effective cost = metres + congestion penalty">≈{d.effective_cost}m</span>
                          <span>prio {d.priority}</span>
                        </span>
                      </button>

                      {isOpen && (
                        <>
                          {/* Rule chain — straight from the KB */}
                          <div className="flex flex-wrap items-center gap-1.5 px-3 pt-1.5">
                            {d.why && (
                              <span
                                className={`px-1.5 py-0.5 rounded-md bg-slate-500/10 text-[11px] font-mono ${WHY_TONES[d.why] ?? "text-ink-soft"}`}
                              >
                                win_reason: {WHY_LABELS[d.why] ?? d.why}
                              </span>
                            )}
                            {congestionPenalty !== null && congestionPenalty > 0 && (
                              <span
                                className="px-1.5 py-0.5 rounded-md bg-slate-500/10 text-ink-soft text-[11px] font-mono"
                                title="corridor to pickup crosses congested area — virtual metres added by crosses/3 + congestion_penalty_per/1"
                              >
                                congestion: {chosenCand!.distance.toFixed(0)}m raw + {congestionPenalty}m → {d.effective_cost}m
                              </span>
                            )}
                            {d.base_priority !== undefined && d.base_priority < d.priority && (
                              <span
                                className="px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-600 dark:text-amber-400 text-[11px] font-mono"
                                title="task waited past wait_boost_after/1 — effective_priority/2 escalated it one rank"
                              >
                                wait-boosted: prio {d.base_priority} → {d.priority}
                              </span>
                            )}
                          </div>
                          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 px-3 pb-3 pt-1.5">
                          {/* Candidates */}
                          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-2">
                            <div className="flex items-center gap-1.5 text-xs font-mono text-emerald-600 dark:text-emerald-400 mb-1.5">
                              <CheckCircle2 className="w-3 h-3" /> Eligible candidates
                            </div>
                            {(candidatesByTask.get(d.task_id) ?? []).length === 0 && (
                              <p className="text-xs font-mono text-ink-faint">none</p>
                            )}
                            <div className="space-y-1">
                              {(candidatesByTask.get(d.task_id) ?? []).map((c) => (
                                <div
                                  key={c.agv_id}
                                  className={`flex items-center justify-between text-xs font-mono ${
                                    c.agv_id === d.agv_id ? "text-emerald-600 dark:text-emerald-400 font-semibold" : "text-ink-soft"
                                  }`}
                                >
                                  <span className="flex items-center gap-1.5">
                                    <TraceDot />
                                    {c.agv_id}
                                    {c.agv_id === d.agv_id && <span className="text-[11px]">← chosen</span>}
                                  </span>
                                  <span>
                                    {c.battery.toFixed(0)}% · {c.distance.toFixed(0)}m
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>

                          {/* Rejected */}
                          <div className="rounded-xl border border-rose-500/20 bg-rose-500/5 p-2">
                            <div className="flex items-center gap-1.5 text-xs font-mono text-rose-600 dark:text-rose-400 mb-1.5">
                              <XCircle className="w-3 h-3" /> Rejected
                            </div>
                            {(rejectedByTask.get(d.task_id) ?? []).length === 0 && (
                              <p className="text-xs font-mono text-ink-faint">none</p>
                            )}
                            <div className="space-y-1">
                              {(rejectedByTask.get(d.task_id) ?? []).map((r) => (
                                <div
                                  key={r.agv_id}
                                  className="flex items-center justify-between text-xs font-mono text-ink-soft"
                                >
                                  <span className="flex items-center gap-1.5">
                                    <TraceDot />
                                    {r.agv_id}
                                  </span>
                                  <span className={`${REASON_TONES[r.reason] ?? "text-ink-faint"} text-right`}>
                                    {REASON_LABELS[r.reason] ?? r.reason} · {r.battery.toFixed(0)}%
                                  </span>
                                </div>
                               ))}
                             </div>
                           </div>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}

      {!error && isProlog && view === "history" && (
        <div className="mt-4 max-h-[420px] overflow-y-auto soft-scroll pr-1 space-y-1.5">
          {history.length === 0 && (
            <div className="rounded-2xl border border-dashed border-line/60 px-3 py-8 text-center text-[13px] font-mono text-ink-faint">
              No dispatch rounds yet — they appear as tasks get assigned
            </div>
          )}
          {history.map((r, i) => {
            const isOpen = expandedRound === i;
            return (
              <div key={`${r.sim_time}-${i}`} className="rounded-xl border border-line/60 bg-slate-500/10">
                <button
                  onClick={() => setExpandedRound(isOpen ? null : i)}
                  className="w-full flex items-center gap-2 px-3 py-2 text-left hover:bg-white/5 transition-colors"
                >
                  {isOpen ? (
                    <ChevronDown className="w-3.5 h-3.5 text-ink-faint shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-ink-faint shrink-0" />
                  )}
                  <span className="text-xs font-dot text-ink font-semibold tabular-nums">
                    t+{formatSimClock(r.sim_time)}
                  </span>
                  {r.source === "reassignment" && <StatusBadge label="recovery" tone="amber" />}
                  {!r.ok && r.outcome !== "no_idle_agv" && <StatusBadge label="failed" tone="red" />}
                  <span className="ml-auto flex items-center gap-3 text-xs font-mono text-ink-faint shrink-0">
                    <span>{r.decisions.length} decisions</span>
                    {r.ok && r.elapsed_ms != null && <span>{r.elapsed_ms}ms</span>}
                  </span>
                </button>
                {isOpen && (
                  <div className="px-3 pb-2 space-y-1">
                    {r.error && (
                      <p className="text-xs font-mono text-rose-600 dark:text-rose-400">{r.error}</p>
                    )}
                    {r.decisions.length === 0 && !r.error && (
                      <p className="text-xs font-mono text-ink-faint">no assignments this round</p>
                    )}
                    {r.decisions.map((d) => (
                      <div key={d.task_id} className="flex items-center gap-2 text-xs font-mono">
                        <span className="text-accent-strong">{d.task_id}</span>
                        <span className="text-ink-faint">→</span>
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">{d.agv_id}</span>
                        <span className="text-ink-faint truncate">
                          {d.why ? WHY_LABELS[d.why] ?? d.why : ""} · ≈{d.effective_cost}m ·{" "}
                          {d.battery.toFixed(0)}%
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function TraceDot() {
  return <span className="inline-block w-2 h-2 rounded-full bg-accent/40" />;
}
