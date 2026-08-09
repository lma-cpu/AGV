import { useState, useEffect } from "react";
import { Save, SlidersHorizontal, Cpu, Gauge } from "lucide-react";
import { Card, CardTitle, PageHeader, StatusBadge } from "../ui/ui";

export default function SettingsView() {
  const [ollamaUrl, setOllamaUrl] = useState("http://localhost:1234/v1");
  const [ollamaModel, setOllamaModel] = useState("local-model");
  const [batteryThreshold, setBatteryThreshold] = useState(25);
  const [stuckThreshold, setStuckThreshold] = useState(10);
  const [simulationSpeed, setSimulationSpeed] = useState(1);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch("/api/settings").then((r) => r.json()).then((data) => {
      setOllamaUrl(data.ollama_url);
      setOllamaModel(data.ollama_model);
      setBatteryThreshold(data.battery_threshold);
      setStuckThreshold(data.stuck_threshold_s);
      setSimulationSpeed(data.simulation_speed ?? 1);
    }).catch(() => {});
  }, []);

  const save = async () => {
    await fetch("/api/settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ollama_url: ollamaUrl,
        ollama_model: ollamaModel,
        battery_threshold: batteryThreshold,
        stuck_threshold_s: stuckThreshold,
        simulation_speed: simulationSpeed,
      }),
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <div className="w-[min(900px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        eyebrow="Configuration"
        title="Settings"
        subtitle="System-wide preferences for AI provider and operational thresholds"
        right={<StatusBadge label={saved ? "saved" : "unsaved"} tone={saved ? "green" : "neutral"} />}
      />

      <div className="space-y-4">
        <Card>
          <div className="flex items-center gap-2 mb-4">
            <span className="p-2 rounded-xl bg-accent-soft text-accent-strong"><Cpu className="w-4 h-4" /></span>
            <CardTitle>AI / Local Model</CardTitle>
          </div>
          <div className="space-y-3">
            <div>
              <label className="text-[11px] font-mono text-ink-soft block mb-1">AI endpoint URL</label>
              <input type="text" value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)}
                className="w-full text-xs font-mono bg-slate-50 border border-line rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-accent/30" />
            </div>
            <div>
              <label className="text-[11px] font-mono text-ink-soft block mb-1">Model</label>
              <input type="text" value={ollamaModel} onChange={(e) => setOllamaModel(e.target.value)}
                className="w-full text-xs font-mono bg-slate-50 border border-line rounded-xl px-3 py-2 focus:outline-none focus:ring-2 focus:ring-accent/30" />
            </div>
            <div className="text-[10px] font-mono text-ink-faint">AI features use your local provider endpoint. For LM Studio, use the OpenAI-compatible /v1 URL and a loaded local model.</div>
          </div>
        </Card>

        <Card>
          <div className="flex items-center gap-2 mb-4">
            <span className="p-2 rounded-xl bg-blue-50 text-blue-600"><SlidersHorizontal className="w-4 h-4" /></span>
            <CardTitle>Thresholds</CardTitle>
          </div>
          <div className="space-y-3">
            <div>
              <label className="text-[11px] font-mono text-ink-soft block mb-1">Low battery threshold: <span className="text-accent-strong font-semibold">{batteryThreshold}%</span></label>
              <input type="range" min={10} max={50} value={batteryThreshold} onChange={(e) => setBatteryThreshold(Number(e.target.value))}
                className="w-full h-1 accent-[var(--color-accent)]" />
            </div>
            <div>
              <label className="text-[11px] font-mono text-ink-soft block mb-1">Stuck detection: <span className="text-accent-strong font-semibold">{stuckThreshold}s</span></label>
              <input type="range" min={3} max={30} value={stuckThreshold} onChange={(e) => setStuckThreshold(Number(e.target.value))}
                className="w-full h-1 accent-[var(--color-accent)]" />
            </div>
          </div>
        </Card>

        <Card>
          <div className="flex items-center gap-2 mb-4">
            <span className="p-2 rounded-xl bg-emerald-50 text-emerald-600"><Gauge className="w-4 h-4" /></span>
            <CardTitle>Simulation Speed</CardTitle>
          </div>
          <div className="space-y-3">
            <div>
              <label className="text-[11px] font-mono text-ink-soft block mb-1">Simulation speed: <span className="text-accent-strong font-semibold">{simulationSpeed.toFixed(2)}x</span></label>
              <input type="range" min={0.25} max={5} step={0.25} value={simulationSpeed} onChange={(e) => setSimulationSpeed(Number(e.target.value))}
                className="w-full h-1 accent-[var(--color-accent)]" />
              <div className="flex justify-between text-[9px] font-mono text-ink-faint mt-1">
                <span>0.25x</span><span>1x</span><span>5x</span>
              </div>
              <div className="text-[10px] font-mono text-ink-faint mt-2">Faster speeds advance the simulation clock and battery drain more quickly. Path planning accounts for reserved segments at the current speed.</div>
            </div>
          </div>
        </Card>

        <button onClick={save} className="flex items-center gap-2 bg-navy text-white text-xs font-mono px-4 py-2.5 rounded-xl hover:opacity-90 transition-opacity">
          <Save className="w-3.5 h-3.5" /> {saved ? "Saved" : "Save Settings"}
        </button>
      </div>
    </div>
  );
}
