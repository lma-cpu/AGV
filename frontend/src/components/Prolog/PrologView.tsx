import { useEffect, useState } from "react";
import { BrainCircuit, FileText } from "lucide-react";
import { Card, CardTitle, StatusBadge } from "../ui/ui";
import { apiReq } from "../../api/request";
import PrologReasoningCard from "../Tasks/PrologReasoningCard";
import type { PrologRulesPayload } from "../../types";

export default function PrologView() {
  const [rules, setRules] = useState<PrologRulesPayload | null>(null);
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [expandedRuleDoc, setExpandedRuleDoc] = useState<number | null>(null);

  useEffect(() => {
    let cancelled = false;
    const loadRules = async () => {
      try {
        const r = await apiReq<PrologRulesPayload>("/api/prolog/rules");
        if (!cancelled) setRules(r);
      } catch {
        if (!cancelled) setRulesError("Could not load the knowledge base — is the backend running?");
      }
    };
    void loadRules();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8">
      {/* mt-6 matches the PageHeader gap used across the other pages */}
      {/* ---- Live trace — same card as the Tasks page, full width here ---- */}
      <div className="mt-6">
        <PrologReasoningCard />
      </div>

      {/* ---- Rules panel ---- */}
      <Card className="mt-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <span className="flex w-8 h-8 items-center justify-center rounded-lg bg-accent-soft text-accent-strong">
              <BrainCircuit className="w-4 h-4" />
            </span>
            <div>
              <CardTitle>The Knowledge Base</CardTitle>
            </div>
          </div>
          <StatusBadge label="read-only" tone="neutral" />
        </div>

        {rulesError && (
          <p className="mt-4 text-[13px] font-mono text-rose-600 dark:text-rose-400">{rulesError}</p>
        )}

        {rules && (
          <>
            {/* Plain-language rule explanations */}
            <div className="mt-4 space-y-1.5">
              {rules.docs.map((doc, i) => {
                const isOpen = expandedRuleDoc === i;
                return (
                  <button
                    key={doc.rule}
                    onClick={() => setExpandedRuleDoc(isOpen ? null : i)}
                    className={`w-full text-left rounded-xl border px-3 py-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
                      isOpen
                        ? "border-accent/40 bg-accent-soft/60"
                        : "border-line/60 bg-slate-500/10 hover:border-accent/30"
                    }`}
                  >
                    <span className="flex items-center gap-2">
                      <FileText className="w-3 h-3 text-accent-strong shrink-0" />
                      <span className="text-xs font-mono font-bold text-ink">{doc.rule}</span>
                      <span className="text-xs font-mono text-ink-soft">— {doc.title}</span>
                    </span>
                    {isOpen && (
                      <span className="block mt-1.5 text-[13px] text-ink-soft leading-relaxed">
                        {doc.explains}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </>
        )}
      </Card>
    </div>
  );
}
