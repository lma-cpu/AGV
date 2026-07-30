import { useEffect, useRef, useState } from "react";
import { useStore } from "../../stores/useStore";
import { AlertTriangle, CheckCircle, Info, AlertOctagon } from "lucide-react";

function severityIcon(severity: string) {
  switch (severity) {
    case "critical": return <AlertOctagon className="w-3 h-3 text-red-500 shrink-0" />;
    case "warning": return <AlertTriangle className="w-3 h-3 text-amber-500 shrink-0" />;
    case "info": return <Info className="w-3 h-3 text-blue-500 shrink-0" />;
    default: return <CheckCircle className="w-3 h-3 text-green-500 shrink-0" />;
  }
}

function formatTime(ts: number): string {
  const d = new Date(ts * 1000);
  return d.toISOString().slice(11, 19);
}

const severityOrder = ["critical", "warning", "info"];

export default function EventLog() {
  const { events } = useStore();
  const [filter, setFilter] = useState<string | null>(null);
  const [autoScroll, setAutoScroll] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);

  const filtered = filter
    ? events.filter((e) => e.severity === filter)
    : events;

  const sorted = [...filtered].sort((a, b) => b.timestamp - a.timestamp).slice(0, 100);

  useEffect(() => {
    if (autoScroll && scrollRef.current) {
      scrollRef.current.scrollTop = 0;
    }
  }, [sorted.length, autoScroll]);

  const handleScroll = () => {
    if (!scrollRef.current) return;
    const el = scrollRef.current;
    const atTop = el.scrollTop < 10;
    if (atTop !== autoScroll) setAutoScroll(atTop);
  };

  return (
    <div className="h-[140px] shrink-0 bg-white border-t border-neutral-200 flex flex-col">
      <div className="flex items-center justify-between px-4 py-1.5 border-b border-neutral-100">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono text-neutral-400">EVENT LOG</span>
          <div className="flex gap-0.5">
            {[null, ...severityOrder].map((s) => (
              <button key={s || "all"} onClick={() => setFilter(s)}
                className={`px-1.5 py-0.5 text-[9px] font-mono rounded transition-colors ${
                  filter === s ? "bg-neutral-200 text-neutral-700" : "text-neutral-400 hover:text-neutral-600"
                }`}>
                {s ? s[0].toUpperCase() + s.slice(1) : "All"}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-mono text-neutral-300">{filtered.length} events</span>
          {!autoScroll && (
            <button onClick={() => { setAutoScroll(true); scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" }); }}
              className="text-[9px] font-mono text-blue-500 hover:text-blue-700">Live</button>
          )}
        </div>
      </div>
      <div ref={scrollRef} onScroll={handleScroll} className="flex-1 overflow-y-auto px-4 py-1 space-y-0.5">
        {sorted.length === 0 ? (
          <div className="text-[11px] font-mono text-neutral-400 text-center pt-4">No {filter || ""} events</div>
        ) : (
          sorted.map((ev) => (
            <div key={ev.id} className="flex items-start gap-2 py-0.5 text-[11px]">
              {severityIcon(ev.severity)}
              <span className="font-mono text-neutral-400 shrink-0 w-[72px]">{formatTime(ev.timestamp)}</span>
              {ev.agv_id && (
                <span className="font-mono text-neutral-500 shrink-0 w-[56px]">{ev.agv_id}</span>
              )}
              <span className={`${
                ev.severity === "critical" ? "text-red-600" :
                ev.severity === "warning" ? "text-amber-600" : "text-neutral-600"
              }`}>
                {ev.message}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
