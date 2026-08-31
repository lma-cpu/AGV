import { useState, useEffect } from "react";
import { Save, SlidersHorizontal, Palette } from "lucide-react";
import { Card, CardLabel, CardTitle, PageHeader, StatusBadge, GlowButton } from "../ui/ui";
import { getColorScheme, setColorScheme, type ColorScheme } from "../../helpers/scheme";
import { useStore } from "../../stores/useStore";
import { apiReq } from "../../api/request";

interface Settings {
  battery_threshold: number;
}

interface Baseline {
  battery: number;
}

export default function SettingsView() {
  const { pushToast } = useStore();
  const [batteryThreshold, setBatteryThreshold] = useState<number | null>(null);
  const [baseline, setBaseline] = useState<Baseline | null>(null);
  const [saved, setSaved] = useState(false);
  const [scheme, setScheme] = useState<ColorScheme>(() => getColorScheme());

  useEffect(() => {
    let cancelled = false;
    apiReq<Settings>("/api/settings")
      .then((data) => {
        if (cancelled) return;
        setBatteryThreshold(data.battery_threshold);
        setBaseline({ battery: data.battery_threshold });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // "Unsaved" only when something actually differs from the server — the old
  // badge showed "unsaved" forever, even immediately after a fresh load.
  const dirty = baseline !== null && batteryThreshold !== null && batteryThreshold !== baseline.battery;
  const loading = batteryThreshold === null;

  const save = async () => {
    try {
      await apiReq("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          battery_threshold: batteryThreshold,
        }),
      });
      setBaseline({ battery: batteryThreshold! });
      setSaved(true);
      setTimeout(() => setSaved(false), 2000);
      pushToast("Settings saved.", "success");
    } catch (err) {
      // A silent failure here left users clicking Save with no feedback.
      pushToast(err instanceof Error ? err.message : "Save failed — is the backend running?", "error");
    }
  };

  return (
    <div className="w-[min(900px,100%-2rem)] mx-auto pb-8">
      <PageHeader
        right={
          <StatusBadge
            label={saved ? "saved" : dirty ? "unsaved" : loading ? "loading" : "synced"}
            tone={saved ? "green" : dirty ? "amber" : "neutral"}
          />
        }
      />

      <div className="space-y-4">
        <Card>
          <div className="flex items-center gap-2 mb-4">
            <span className="p-2 rounded-xl bg-accent-soft text-accent-strong"><Palette className="w-4 h-4" /></span>
            <div>
              <CardLabel>Appearance</CardLabel>
              <CardTitle className="mt-0.5">Color Scheme</CardTitle>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {([
              { key: "classic", name: "Classic Harbor", dot: "#6d6ee8" },
              { key: "macos", name: "macOS Glass", dot: "#7c8cf8" },
              { key: "deep-harbor", name: "Deep Harbor", dot: "#0a8f66" },
              { key: "dry-dock", name: "Dry Dock", dot: "#2fbf8f" },
              { key: "production", name: "Production", dot: "#6d6ee8" },
              { key: "logistics", name: "Logistics", dot: "#0b0b0b" },
            ] as { key: ColorScheme; name: string; dot: string }[]).map((o) => (
              <button
                key={o.key}
                onClick={() => { setScheme(o.key); setColorScheme(o.key); }}
                aria-pressed={scheme === o.key}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${
                  scheme === o.key
                    ? "border-accent bg-accent-soft text-accent-strong font-semibold"
                    : "border-line text-ink-soft hover:text-ink hover:bg-slate-100"
                }`}
              >
                <span className="w-3 h-3 rounded-full border border-black/10" style={{ background: o.dot }} />
                {o.name}
              </button>
            ))}
          </div>
        </Card>

        <Card>
          <div className="flex items-center gap-2 mb-4">
            <span className="p-2 rounded-xl bg-accent-soft text-accent-strong"><SlidersHorizontal className="w-4 h-4" /></span>
            <CardTitle>Thresholds</CardTitle>
          </div>
          <div className="space-y-3">
            <div>
              <label className="text-[13px] font-mono text-ink-soft block mb-1">Low battery threshold: <span className="text-accent-strong font-semibold">{batteryThreshold ?? "…"}%</span></label>
              <input type="range" min={10} max={50} value={batteryThreshold ?? 25} disabled={loading} onChange={(e) => setBatteryThreshold(Number(e.target.value))}
                className="w-full h-1 accent-[var(--color-accent)]" />
            </div>
          </div>
        </Card>

        <GlowButton onClick={save} disabled={loading} className="px-4 py-2.5 text-xs font-mono disabled:opacity-60">
          <Save className="w-3.5 h-3.5" /> {saved ? "Saved" : "Save Settings"}
        </GlowButton>
      </div>
    </div>
  );
}
