import { useState } from "react";
import { Palette } from "lucide-react";
import { Card, CardLabel, CardTitle, PageHeader } from "../ui/ui";
import { getColorScheme, setColorScheme, type ColorScheme } from "../../helpers/scheme";

export default function SettingsView() {
  const [scheme, setScheme] = useState<ColorScheme>(() => getColorScheme());

  return (
    <div className="w-[min(900px,100%-2rem)] mx-auto pb-8">
      <PageHeader />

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
      </div>
    </div>
  );
}
