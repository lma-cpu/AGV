import { useState, useEffect, useRef } from "react";
import { useStore } from "../../stores/useStore";
import { Send, HelpCircle, TrendingUp, AlertTriangle } from "lucide-react";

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
    <div className="flex h-full">
      {/* Left: AI Chat */}
      <div className="flex-1 flex flex-col p-4 min-w-0">
        <h2 className="text-lg font-semibold text-neutral-900 mb-1">AI Analysis</h2>
        <p className="text-[11px] font-mono text-neutral-400 mb-4">{analysis}</p>

        <div className="flex-1 bg-white border border-neutral-200 rounded-lg flex flex-col min-h-0 overflow-hidden">
          <div className="flex-1 overflow-y-auto px-4 py-3 space-y-2">
            {aiAnalysisMessages.length === 0 && (
              <div className="text-center text-xs text-neutral-400 font-mono py-8">
                AI analysis ready. Ask about fleet status, route comparisons, predictions, or task assignments.
              </div>
            )}
            {aiAnalysisMessages.map((m, i) => (
              <div key={i} className={`text-xs leading-relaxed ${m.role === "user" ? "text-right" : ""}`}>
                <span className={`inline-block px-3 py-2 rounded-lg max-w-[85%] text-left font-mono ${
                  m.role === "user" ? "bg-black text-white" : "bg-neutral-100 text-neutral-700"
                }`}>
                  {m.content}
                </span>
              </div>
            ))}
            {loading && <div className="text-xs text-neutral-400 font-mono">Thinking...</div>}
          </div>
          <div className="px-3 py-2 border-t border-neutral-100 flex gap-2">
            <input type="text" value={input} onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && sendMessage()}
              placeholder="Ask about fleet, routes, predictions..."
              className="flex-1 px-3 py-1.5 text-xs bg-neutral-50 border border-neutral-200 rounded-md focus:outline-none focus:ring-1 focus:ring-neutral-300 font-mono" />
            <button onClick={sendMessage} disabled={loading || !input.trim()}
              className="p-1.5 bg-black text-white rounded-md disabled:opacity-30 hover:bg-neutral-800 transition-colors">
              <Send className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Right: Fleet stats + Prolog */}
      <div className="w-[300px] p-4 space-y-3 overflow-y-auto shrink-0 border-l border-neutral-200">
        <div className="bg-white border border-neutral-200 rounded-lg p-3">
          <div className="text-[10px] font-mono text-neutral-400 mb-2 flex items-center gap-1.5">
            <TrendingUp className="w-3 h-3" /> FLEET ANALYSIS
          </div>
          <div className="space-y-1.5 text-[11px] font-mono">
            <div className="flex justify-between"><span className="text-neutral-500">En route</span><span className="font-semibold">{fleet.filter(a => a.status === "en_route").length}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Idle</span><span className="font-semibold">{fleet.filter(a => a.status === "idle").length}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Charging</span><span className="font-semibold">{fleet.filter(a => a.status === "charging").length}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Active tasks</span><span className="font-semibold">{tasks.active.length}</span></div>
            <div className="flex justify-between"><span className="text-neutral-500">Avg battery</span><span className="font-semibold">{fleet.length ? (fleet.reduce((s, a) => s + a.battery, 0) / fleet.length).toFixed(0) : 0}%</span></div>
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-lg p-3">
          <div className="text-[10px] font-mono text-neutral-400 mb-2 flex items-center gap-1.5">
            <AlertTriangle className="w-3 h-3 text-amber-500" /> ALERTS
          </div>
          <div className="space-y-1 max-h-[200px] overflow-y-auto">
            {events.filter((e) => e.severity !== "info").slice(-8).reverse().map((e) => (
              <div key={e.id} className="text-[10px] font-mono text-neutral-600 border-b border-neutral-100 pb-1 last:border-0">
                <span className={`${e.severity === "critical" ? "text-red-600" : "text-amber-600"}`}>{e.severity === "critical" ? "!" : "~"}</span> {e.message}
              </div>
            ))}
            {events.filter((e) => e.severity !== "info").length === 0 && (
              <div className="text-[10px] font-mono text-neutral-400">No active alerts</div>
            )}
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-lg p-3">
          <div className="text-[10px] font-mono text-neutral-400 mb-2 flex items-center gap-1.5">
            <HelpCircle className="w-3 h-3" /> PROLOG KB STATUS
          </div>
          <div className="text-[10px] font-mono text-neutral-500 leading-relaxed">
            {fleet.length} AGV facts, {tasks.active.length + tasks.pending.length + tasks.completed.length} task facts synced. Rules active: task eligibility (battery &gt; 25%), conflict priority, zone access, charging policy.
          </div>
        </div>
      </div>
    </div>
  );
}
