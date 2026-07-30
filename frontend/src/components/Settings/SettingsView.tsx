import { useState, useEffect } from "react";
import { Settings, Save } from "lucide-react";

export default function SettingsView() {
  const [ollamaUrl, setOllamaUrl] = useState("http://localhost:1234/v1");
  const [ollamaModel, setOllamaModel] = useState("local-model");
  const [batteryThreshold, setBatteryThreshold] = useState(25);
  const [stuckThreshold, setStuckThreshold] = useState(10);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    fetch("/api/settings").then((r) => r.json()).then((data) => {
      setOllamaUrl(data.ollama_url);
      setOllamaModel(data.ollama_model);
      setBatteryThreshold(data.battery_threshold);
      setStuckThreshold(data.stuck_threshold_s);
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
      }),
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 2000);
  };

  return (
    <div className="p-6 max-w-xl">
      <h2 className="text-lg font-semibold text-neutral-900 mb-4 flex items-center gap-2">
        <Settings className="w-5 h-5" /> Settings
      </h2>

      <div className="space-y-4">
        <div className="bg-white border border-neutral-200 rounded-lg p-4">
          <div className="text-[10px] font-mono text-neutral-400 mb-3">AI / LOCAL MODEL</div>
          <div className="space-y-3">
            <div>
              <label className="text-[11px] font-mono text-neutral-500 block mb-1">AI endpoint URL</label>
              <input type="text" value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)}
                className="w-full text-xs font-mono bg-neutral-50 border border-neutral-200 rounded px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-neutral-300" />
            </div>
            <div>
              <label className="text-[11px] font-mono text-neutral-500 block mb-1">Model</label>
              <input type="text" value={ollamaModel} onChange={(e) => setOllamaModel(e.target.value)}
                className="w-full text-xs font-mono bg-neutral-50 border border-neutral-200 rounded px-3 py-1.5 focus:outline-none focus:ring-1 focus:ring-neutral-300" />
            </div>
            <div className="text-[10px] font-mono text-neutral-400">AI features use your local provider endpoint. For LM Studio, use the OpenAI-compatible /v1 URL and a loaded local model.</div>
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-lg p-4">
          <div className="text-[10px] font-mono text-neutral-400 mb-3">THRESHOLDS</div>
          <div className="space-y-3">
            <div>
              <label className="text-[11px] font-mono text-neutral-500 block mb-1">Low battery threshold: {batteryThreshold}%</label>
              <input type="range" min={10} max={50} value={batteryThreshold} onChange={(e) => setBatteryThreshold(Number(e.target.value))}
                className="w-full h-1 accent-black" />
            </div>
            <div>
              <label className="text-[11px] font-mono text-neutral-500 block mb-1">Stuck detection: {stuckThreshold}s</label>
              <input type="range" min={3} max={30} value={stuckThreshold} onChange={(e) => setStuckThreshold(Number(e.target.value))}
                className="w-full h-1 accent-black" />
            </div>
          </div>
        </div>

        <button onClick={save} className="flex items-center gap-2 bg-black text-white text-xs font-mono px-4 py-2 rounded hover:bg-neutral-800 transition-colors">
          <Save className="w-3.5 h-3.5" /> {saved ? "Saved" : "Save Settings"}
        </button>
      </div>
    </div>
  );
}
