import { useState, useEffect, useRef } from "react";
import { useStore } from "../../stores/useStore";
import { Send, HelpCircle, TrendingUp, AlertTriangle, Bot } from "lucide-react";
import { Card, CardTitle, PageHeader, StatusBadge } from "../ui/ui";

export default function AIAnalysisView() {
  const { fleet, events, tasks, aiAnalysisMessages, setAiAnalysisMessages } = useStore();
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [analysis, setAnalysis] = useState("");

  const initialized = useRef(false);
  useEffect(() => {
    generateAnalysis();
  }, []);

  useEffect(() => {
    if (!initialized.current && aiAnalysisMessages.length === 0) {
      initialized.current = true;
      setAiAnalysisMessages([{ role: "assistant", content: "AI analysis ready. Ask about fleet status, route comparisons, predictions, or task assignments." }]);
    }
  }, []);

  const generateAnalysis = async () => {
    const counts = { en_route: 0, idle: 0, charging: 0, maintenance: 0 };
    for (const a of fleet) counts[a.status as keyof typeof counts] = (counts[a.status as keyof typeof counts] || 0) + 1;
    const avgBattery = fleet.length ? fleet.reduce((s, a) => s + a.battery, 0) / fleet.length : 0;
    const lowBattery = fleet.filter((a) => a.battery < 30).map((a) => a.id);

    setAnalysis(
      `${fleet.length} AGVs: ${counts.en_route} en route, ${counts.idle} idle, ${counts.charging} charging. ` +
      `Avg battery ${avgBattery.toFixed(0)}%. ` +
      `${tasks.active.length} active tasks, ${tasks.pending.length} pending. ` +
      `${events.slice(-5).filter((e) => e.severity === "warning" || e.severity === "critical").length} recent alerts.` +
      (lowBattery.length ? ` Low battery: ${lowBattery.join(", ")}.` : "")
    );
  };

  const sendMessage = async () => {
    if (!input.trim() || loading) return;
    const msg = input.trim();
    setInput("");
    const userMessage = { role: "user", content: msg };
    setAiAnalysisMessages([...aiAnalysisMessages, userMessage]);
    setLoading(true);

    try {
      const resp = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          message: msg + " Be very concise — 1-2 sentences. Plain text only.",
        }),
      });
      const data = await resp.json();
      setAiAnalysisMessages([...aiAnalysisMessages, userMessage, { role: "assistant", content: data.reply }]);
    } catch {
      setAiAnalysisMessages([...aiAnalysisMessages, userMessage, { role: "assistant", content: "Error: local AI provider not reachable." }]);
    }
    setLoading(false);
  };

  return (
    <div className="w-[min(1240px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        eyebrow="Artificial Intelligence"
        title="AI Assistant"
        subtitle="Fleet intelligence, diagnostics and advisory analysis"
        right={<StatusBadge label={loading ? "thinking…" : "ready"} tone={loading ? "amber" : "green"} />}
      />

      <div className="grid grid-cols-1 xl:grid-cols-[1fr_320px] gap-4 items-start">
        {/* Left: AI Chat */}
        <Card className="flex flex-col" hover={false}>
          <div className="flex items-center gap-2 px-5 pt-4 pb-3 border-b border-line">
            <span className="w-7 h-7 rounded-xl bg-accent text-white flex items-center justify-center">
              <Bot className="w-4 h-4" />
            </span>
            <div>
              <CardTitle>AI Analysis Chat</CardTitle>
              <div className="text-[9px] font-mono text-ink-faint">{analysis}</div>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-3 space-y-2.5 min-h-[300px] max-h-[460px] soft-scroll">
            {aiAnalysisMessages.length === 0 && (
              <div className="text-center text-xs text-ink-faint font-mono py-8">
                AI analysis ready. Ask about fleet status, route comparisons, predictions, or task assignments.
              </div>
            )}
            {aiAnalysisMessages.map((m, i) => (
              <div key={i} className={`text-xs leading-relaxed ${m.role === "user" ? "text-right" : ""}`}>
                <span className={`inline-block px-3 py-2 rounded-2xl max-w-[85%] text-left ${
                  m.role === "user" ? "bg-navy text-white rounded-br-md" : "bg-slate-100 text-ink-soft rounded-bl-md"
                }`}>
                  {m.content}
                </span>
              </div>
            ))}
            {loading && <div className="text-xs text-ink-faint font-mono">Thinking...</div>}
          </div>
          <div className="px-5 py-3 border-t border-line flex gap-2">
            <input type="text" value={input} onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendMessage()}
              placeholder="Ask about fleet, routes, predictions..."
              className="flex-1 px-3 py-2 text-xs bg-slate-50 border border-line rounded-xl focus:outline-none focus:ring-2 focus:ring-accent/30" />
            <button onClick={sendMessage} disabled={loading || !input.trim()}
              className="p-2 bg-navy text-white rounded-xl disabled:opacity-30 hover:opacity-90 transition-opacity">
              <Send className="w-3.5 h-3.5" />
            </button>
          </div>
        </Card>

        {/* Right: Fleet stats + Prolog */}
        <div className="space-y-4">
          <Card>
            <div className="text-[10px] font-mono text-ink-faint mb-2 flex items-center gap-1.5">
              <TrendingUp className="w-3 h-3 text-accent-strong" /> FLEET ANALYSIS
            </div>
            <div className="space-y-1.5 text-[11px] font-mono">
              <div className="flex justify-between"><span className="text-ink-soft">En route</span><span className="font-semibold text-ink">{fleet.filter(a => a.status === "en_route").length}</span></div>
              <div className="flex justify-between"><span className="text-ink-soft">Idle</span><span className="font-semibold text-ink">{fleet.filter(a => a.status === "idle").length}</span></div>
              <div className="flex justify-between"><span className="text-ink-soft">Charging</span><span className="font-semibold text-ink">{fleet.filter(a => a.status === "charging").length}</span></div>
              <div className="flex justify-between"><span className="text-ink-soft">Active tasks</span><span className="font-semibold text-ink">{tasks.active.length}</span></div>
              <div className="flex justify-between"><span className="text-ink-soft">Avg battery</span><span className="font-semibold text-ink">{fleet.length ? (fleet.reduce((s, a) => s + a.battery, 0) / fleet.length).toFixed(0) : 0}%</span></div>
            </div>
          </Card>

          <Card>
            <div className="text-[10px] font-mono text-ink-faint mb-2 flex items-center gap-1.5">
              <AlertTriangle className="w-3 h-3 text-amber-500" /> ALERTS
            </div>
            <div className="space-y-1 max-h-[200px] overflow-y-auto soft-scroll">
              {events.filter((e) => e.severity !== "info").slice(-8).reverse().map((e) => (
                <div key={e.id} className="text-[10px] font-mono text-ink-soft border-b border-line pb-1 last:border-0">
                  <span className={`${e.severity === "critical" ? "text-red-500" : "text-amber-500"}`}>{e.severity === "critical" ? "!" : "~"}</span> {e.message}
                </div>
              ))}
              {events.filter((e) => e.severity !== "info").length === 0 && (
                <div className="text-[10px] font-mono text-ink-faint">No active alerts</div>
              )}
            </div>
          </Card>

          <Card>
            <div className="text-[10px] font-mono text-ink-faint mb-2 flex items-center gap-1.5">
              <HelpCircle className="w-3 h-3" /> PROLOG KB STATUS
            </div>
            <div className="text-[10px] font-mono text-ink-soft leading-relaxed">
              {fleet.length} AGV facts, {tasks.active.length + tasks.pending.length + tasks.completed.length} task facts synced. Rules active: task eligibility (battery &gt; 25%), conflict priority, zone access, charging policy.
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
