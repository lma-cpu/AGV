import { useStore } from "../../stores/useStore";
import { Search, Bell, MessageSquare, Play, Pause } from "lucide-react";
import { useEffect, useRef, useState } from "react";

function formatNotificationTime(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(11, 19);
}

export default function TopBar() {
  const {
    fleet,
    view,
    setAiChatOpen,
    aiChatOpen,
    searchQuery,
    setSearchQuery,
    notifications,
    clearNotifications,
  } = useStore();
  const [utcClock, setUtcClock] = useState("");
  const [paused, setPaused] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const notificationsPanelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch("/api/simulation").then(r => r.json()).then(data => {
      setPaused(data.paused);
      setSpeed(data.speed);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    const timer = setInterval(() => {
      setUtcClock(new Date().toUTCString().slice(17, 25));
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!notificationsOpen) return;

    const onPointerDown = (event: PointerEvent) => {
      if (!notificationsPanelRef.current?.contains(event.target as Node)) {
        setNotificationsOpen(false);
      }
    };

    window.addEventListener("pointerdown", onPointerDown);
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, [notificationsOpen]);

  useEffect(() => {
    if (view !== "fleet") setSearchQuery("");
  }, [view]);

  const online = fleet.filter((a) => a.status !== "maintenance").length;
  const avgBattery = fleet.length ? fleet.reduce((s, a) => s + a.battery, 0) / fleet.length : 0;
  const unreadCount = notifications.length;
  const recentNotifications = [...notifications].sort((a, b) => b.timestamp - a.timestamp).slice(0, 8);

  const togglePause = async () => {
    const ep = paused ? "/api/simulation/resume" : "/api/simulation/pause";
    await fetch(ep, { method: "POST" });
    setPaused(!paused);
  };

  const setSimSpeed = async (s: number) => {
    setSpeed(s);
    await fetch("/api/simulation/speed", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ speed: s }),
    });
  };

  return (
    <div className="h-11 bg-white border-b border-neutral-200 flex items-center px-4 gap-3 shrink-0">
      {/* Simulation controls — Map only */}
      {view === "map" && (
        <div className="flex items-center gap-2 pr-3 border-r border-neutral-200">
          <button onClick={togglePause}
            className={`p-1.5 rounded transition-colors ${paused ? "bg-amber-100 text-amber-700" : "text-neutral-400 hover:text-neutral-700"}`}
            title={paused ? "Resume" : "Pause"}>
            {paused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
          </button>
          <div className="flex items-center gap-1">
            {[1, 2, 4].map(s => (
              <button key={s} onClick={() => setSimSpeed(s)}
                className={`px-1.5 py-0.5 text-[10px] font-mono rounded transition-colors ${speed === s ? "bg-neutral-900 text-white" : "text-neutral-400 hover:text-neutral-700"}`}>
                {s}x
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Search — Fleet only */}
      {view === "fleet" && (
        <div className="relative flex-1 max-w-sm">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-400" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search vehicles, tasks, zones..."
            className="w-full pl-8 pr-3 py-1.5 text-xs bg-neutral-50 border border-neutral-200 rounded-md focus:outline-none focus:ring-1 focus:ring-neutral-300 font-mono placeholder:text-neutral-400"
          />
        </div>
      )}

      {/* Fleet status pills */}
      <div className="flex items-center gap-2 text-[10px] font-mono">
        <div className="flex items-center gap-1.5 px-2 py-1 bg-neutral-50 rounded-full border border-neutral-200">
          <span className={`w-1.5 h-1.5 rounded-full ${paused ? "bg-amber-400" : "bg-green-500"}`} />
          <span className="text-neutral-600">{paused ? "Paused" : `Fleet ${online}/${fleet.length}`}</span>
        </div>
        <div className="px-2 py-1 bg-neutral-50 rounded-full border border-neutral-200 text-neutral-600">
          Ø {avgBattery.toFixed(0)}%
        </div>
      </div>

      {/* Right section */}
      <div className="flex items-center gap-3 ml-auto">
        {view === "map" && (
          <div className="flex items-center gap-1.5 text-[10px] font-mono text-neutral-400">
            <span className={`w-1.5 h-1.5 rounded-full ${paused ? "bg-amber-400" : "bg-green-500 animate-pulse"}`} />
            {paused ? "PAUSED" : `${speed}x`}
          </div>
        )}
        <div className="text-[10px] font-mono text-neutral-500">{utcClock} UTC</div>

        <div ref={notificationsPanelRef} className="relative">
          <button
            onClick={() => setNotificationsOpen((open) => !open)}
            className={`relative p-1.5 transition-colors ${
              notificationsOpen ? "text-neutral-900" : "text-neutral-400 hover:text-neutral-700"
            }`}
            aria-label="Toggle notifications"
          >
            <Bell className="w-4 h-4" />
            {unreadCount > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-4 h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-mono flex items-center justify-center leading-none">
                {unreadCount > 9 ? "9+" : unreadCount}
              </span>
            )}
          </button>

          {notificationsOpen && (
            <div className="absolute right-0 top-8 z-50 w-[320px] rounded-lg border border-neutral-200 bg-white shadow-lg overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2 border-b border-neutral-100">
                <span className="text-[10px] font-mono text-neutral-500">NOTIFICATIONS</span>
                <button
                  onClick={() => clearNotifications()}
                  className="text-[10px] font-mono text-neutral-400 hover:text-neutral-700 transition-colors"
                  disabled={unreadCount === 0}
                >
                  Clear
                </button>
              </div>
              <div className="max-h-64 overflow-y-auto p-2 space-y-1">
                {recentNotifications.length === 0 ? (
                  <div className="px-2 py-6 text-center text-[11px] font-mono text-neutral-400">
                    No new notifications
                  </div>
                ) : (
                  recentNotifications.map((event) => (
                    <div key={event.id} className="rounded-md border border-neutral-100 bg-neutral-50 px-2 py-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-mono uppercase text-neutral-500">{event.severity}</span>
                        <span className="text-[10px] font-mono text-neutral-400">
                          {formatNotificationTime(event.timestamp)}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11px] text-neutral-700">
                        {event.agv_id ? `${event.agv_id}: ` : ""}
                        {event.message}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <button
          onClick={() => setAiChatOpen(!aiChatOpen)}
          className={`p-1.5 transition-colors ${aiChatOpen ? "bg-black text-white rounded" : "text-neutral-400 hover:text-neutral-700"}`}
        >
          <MessageSquare className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
