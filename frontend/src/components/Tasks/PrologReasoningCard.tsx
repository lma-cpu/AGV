import { useEffect, useState } from "react";
import { BrainCircuit, CheckCircle2, ChevronDown, ChevronRight, XCircle, Radio } from "lucide-react";
import { Card, CardLabel, CardTitle, StatusBadge } from "../ui/ui";
import { apiReq } from "../../api/request";
import type { PrologStatus } from "../../types";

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

export default function PrologReasoningCard() {
  const [status, setStatus] = useState<PrologStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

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

  const last = status?.last_dispatch;
  const isProlog = status?.assignment_policy === "prolog";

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
          <span className="flex w-8 h-8 items-center justify-center rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-400">
            <BrainCircuit className="w-4 h-4" />
          </span>
          <div>
            <CardLabel>Why this AGV?</CardLabel>
            <CardTitle className="mt-0.5">Prolog Dispatch Trace</CardTitle>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!status?.available ? (
            <StatusBadge label="swipl not installed — Python fallback" tone="neutral" />
          ) : !isProlog ? (
            <StatusBadge label="Prolog dispatch off" tone="neutral" />
          ) : (
            <StatusBadge label={`policy: ${status.assignment_policy}`} tone="accent" />
          )}
        </div>
      </div>

      {error && <p className="mt-4 text-[11px] font-mono text-rose-600 dark:text-rose-400">{error}</p>}

      {!error && !isProlog && (
        <div className="mt-4 rounded-2xl border border-dashed border-line/60 px-3 py-8 text-center text-[11px] font-mono text-ink-faint">
          Enable <span className="text-accent-strong">Prolog dispatch</span> in Simulation → Configure to see the
          eligibility trace.
        </div>
      )}

      {!error && isProlog && (!last || !last.ok) && (
        <div className="mt-4 rounded-2xl border border-dashed border-line/60 px-3 py-8 text-center text-[11px] font-mono text-ink-faint">
          {!last
            ? "Waiting for the first Prolog dispatch round…"
            : last.error ?? "No pending tasks in the last round."}
        </div>
      )}

      {!error && isProlog && last?.ok && (
        <div className="mt-4">
          {last.decisions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-line/60 px-3 py-8 text-center text-[11px] font-mono text-ink-faint">
              No tasks were dispatched in the last round.
            </div>
          ) : (
            <>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-[10px] font-mono text-ink-faint">
                  {last.decisions.length} decision{last.decisions.length === 1 ? "" : "s"} · {last.elapsed_ms}ms round
                </span>
                <button
                  onClick={toggleAll}
                  className="text-[10px] font-mono text-accent-strong hover:underline"
                >
                  {last.decisions.length > 0 && expanded.size >= last.decisions.length ? "Collapse all" : "Expand all"}
                </button>
              </div>

              <div className="space-y-2">
                {last.decisions.map((d) => {
                  const isOpen = expanded.has(d.task_id);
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
                        <span className="text-[10px] font-mono text-accent-strong font-semibold">{d.task_id}</span>
                        <span className="text-[10px] font-mono text-ink-faint">{d.pickup} →</span>
                        <span className="flex items-center gap-1.5 text-[10px] font-mono text-emerald-600 dark:text-emerald-400 font-semibold">
                          <Radio className="w-3 h-3" />
                          {d.agv_id}
                        </span>
                        <span className="ml-auto flex items-center gap-3 text-[10px] font-mono text-ink-faint">
                          <span>{d.battery.toFixed(0)}%</span>
                          <span>{d.distance.toFixed(0)}m</span>
                          <span>prio {d.priority}</span>
                        </span>
                      </button>

                      {isOpen && (
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 px-3 pb-3">
                          {/* Candidates */}
                          <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/5 p-2">
                            <div className="flex items-center gap-1.5 text-[10px] font-mono text-emerald-600 dark:text-emerald-400 mb-1.5">
                              <CheckCircle2 className="w-3 h-3" /> Eligible candidates
                            </div>
                            {(candidatesByTask.get(d.task_id) ?? []).length === 0 && (
                              <p className="text-[10px] font-mono text-ink-faint">none</p>
                            )}
                            <div className="space-y-1">
                              {(candidatesByTask.get(d.task_id) ?? []).map((c) => (
                                <div
                                  key={c.agv_id}
                                  className={`flex items-center justify-between text-[10px] font-mono ${
                                    c.agv_id === d.agv_id ? "text-emerald-600 dark:text-emerald-400 font-semibold" : "text-ink-soft"
                                  }`}
                                >
                                  <span className="flex items-center gap-1.5">
                                    <TraceDot />
                                    {c.agv_id}
                                    {c.agv_id === d.agv_id && <span className="text-[9px]">← chosen</span>}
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
                            <div className="flex items-center gap-1.5 text-[10px] font-mono text-rose-600 dark:text-rose-400 mb-1.5">
                              <XCircle className="w-3 h-3" /> Rejected
                            </div>
                            {(rejectedByTask.get(d.task_id) ?? []).length === 0 && (
                              <p className="text-[10px] font-mono text-ink-faint">none</p>
                            )}
                            <div className="space-y-1">
                              {(rejectedByTask.get(d.task_id) ?? []).map((r) => (
                                <div
                                  key={r.agv_id}
                                  className="flex items-center justify-between text-[10px] font-mono text-ink-soft"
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
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </Card>
  );
}

function TraceDot() {
  return <span className="inline-block w-2 h-2 rounded-full bg-accent/40" />;
}
