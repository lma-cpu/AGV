import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useStore } from "../../stores/useStore";
import { useAuth } from "../../stores/useAuth";
import { logout } from "../../api/auth";
import {
  Boxes,
  LayoutGrid,
  Truck,
  ClipboardList,
  Route,
  BarChart3,
  FileText,
  Gauge,
  Search,
  Bell,
  Settings,
  Sun,
  Moon,
  Sparkles,
  LogOut,
} from "lucide-react";
import { GlowButton } from "../ui/ui";
import type { ViewType } from "../../types";

const NAV: { label: string; view: ViewType; icon: typeof LayoutGrid }[] = [
  { label: "Dashboard", view: "dashboard", icon: LayoutGrid },
  { label: "Fleet", view: "fleet", icon: Truck },
  { label: "Tasks", view: "tasks", icon: ClipboardList },
  { label: "Operations", view: "yard", icon: Route },
  { label: "Analytics", view: "analytics", icon: BarChart3 },
  { label: "Reports", view: "reports", icon: FileText },
  { label: "Simulation", view: "simulation", icon: Gauge },
];

function formatNotificationTime(ts: number): string {
  return new Date(ts * 1000).toISOString().slice(11, 19);
}

function NavItem({
  label,
  icon: Icon,
  active,
  onClick,
}: {
  label: string;
  icon: typeof LayoutGrid;
  active: boolean;
  onClick: () => void;
}) {
  const [glow, setGlow] = useState({ x: 0, y: 0, on: false });
  return (
    <button
      onClick={onClick}
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setGlow({ x: e.clientX - r.left, y: e.clientY - r.top, on: true });
      }}
      onMouseLeave={() => setGlow((v) => ({ ...v, on: false }))}
      className={`relative flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors ${
        active ? "text-white" : "text-ink-soft hover:text-ink"
      }`}
    >
      {active && (
        <>
          <motion.span
            layoutId="nav-pill"
            className="absolute inset-0 rounded-lg bg-gradient-to-r from-indigo-500 to-violet-600 shadow-[0_10px_26px_-8px_rgba(99,102,241,0.85)]"
            transition={{ type: "spring", stiffness: 400, damping: 32 }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 rounded-lg transition-opacity duration-300"
            style={{
              opacity: glow.on ? 1 : 0,
              background: `radial-gradient(120px circle at ${glow.x}px ${glow.y}px, rgba(255,255,255,0.3), transparent 60%)`,
            }}
          />
        </>
      )}
      <Icon className="relative z-10 w-3.5 h-3.5" />
      <span className="relative z-10">{label}</span>
    </button>
  );
}

export default function TopNav() {
  const {
    view,
    setView,
    searchQuery,
    setSearchQuery,
    notifications,
    clearNotifications,
    dark,
    setDark,
    aiChatOpen,
    setAiChatOpen,
    aiUnread,
    setAiUnread,
  } = useStore();

  const [searchOpen, setSearchOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifSeen, setNotifSeen] = useState(0);
  const [userOpen, setUserOpen] = useState(false);
  const notifRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const userRef = useRef<HTMLDivElement>(null);

  const user = useAuth((s) => s.user);

  useEffect(() => {
    if (!notifOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!notifRef.current?.contains(e.target as Node)) setNotifOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [notifOpen]);

  useEffect(() => {
    if (!userOpen) return;
    const onDown = (e: PointerEvent) => {
      if (!userRef.current?.contains(e.target as Node)) setUserOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    return () => window.removeEventListener("pointerdown", onDown);
  }, [userOpen]);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    if (view !== "fleet") setSearchOpen(false);
  }, [view]);

  const unread = notifications.length - notifSeen;
  const recent = [...notifications].sort((a, b) => b.timestamp - a.timestamp).slice(0, 8);

  const submitSearch = () => {
    setView("fleet");
    setSearchOpen(false);
  };

  const toggleTheme = () => setDark(!dark);

  const signOut = () => {
    void logout().catch(() => {});
    useAuth.getState().logout();
    setUserOpen(false);
  };

  return (
    <div className="fixed top-4 left-0 right-0 z-40 mx-auto w-[min(1240px,calc(100%-2rem))]">
      <div className="flex items-center gap-2 sm:gap-4 h-14 px-3 sm:px-4 rounded-2xl bg-white/80 backdrop-blur-xl border border-line shadow-[0_16px_44px_-20px_rgba(23,61,116,0.25)]">
        {/* Logo */}
        <button
          onClick={() => setView("dashboard")}
          className="flex items-center gap-2.5 shrink-0 pl-1"
        >
          <span className="w-8 h-8 rounded-xl bg-navy flex items-center justify-center text-white shadow-sm">
            <Boxes size={18} />
          </span>
          <span className="hidden md:block text-left">
            <span className="block text-[13px] font-bold tracking-tight text-ink leading-none">AGV Fleet AI</span>
            <span className="block text-[9px] font-mono uppercase tracking-[0.16em] text-ink-faint mt-0.5">Yard OS</span>
          </span>
        </button>

        {/* Center nav */}
        <nav className="hidden lg:flex items-center gap-0.5 mx-auto bg-slate-50/80 border border-line rounded-xl p-1">
          {NAV.map(({ label, view: v, icon: Icon }) => (
            <NavItem
              key={v}
              label={label}
              icon={Icon}
              active={view === v}
              onClick={() => setView(v)}
            />
          ))}
        </nav>

        {/* Mobile nav */}
        <div className="lg:hidden flex-1 overflow-x-auto no-scrollbar">
          <div className="flex gap-1 min-w-max">
            {NAV.map(({ label, view: v }) => (
              <button
                key={v}
                onClick={() => setView(v)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-medium whitespace-nowrap transition-colors ${
                  view === v
                    ? "bg-gradient-to-r from-indigo-500 to-violet-600 text-white shadow-[0_8px_20px_-8px_rgba(99,102,241,0.8)]"
                    : "text-ink-soft"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Right actions */}
        <div className="flex items-center gap-1 ml-auto">
          {/* Search — only available on the Fleet page */}
          {view === "fleet" && (
            <div className="relative">
              <button
                onClick={() => setSearchOpen((o) => !o)}
                aria-label="Search"
                className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors ${
                  searchOpen ? "bg-accent text-white" : "text-ink-soft hover:bg-slate-100"
                }`}
              >
                <Search className="w-4 h-4" />
              </button>
              <AnimatePresence>
                {searchOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 6, scale: 0.98 }}
                    transition={{ duration: 0.16 }}
                    className="absolute right-0 top-11 w-[280px] p-2 bg-white border border-line rounded-2xl shadow-xl z-50"
                  >
                    <input
                      ref={searchRef}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && submitSearch()}
                      placeholder="Search vehicles, zones, tasks…"
                      className="w-full px-3 py-2 text-xs bg-slate-50 border border-line rounded-xl focus:outline-none focus:ring-2 focus:ring-accent/30"
                    />
                    <GlowButton
                      onClick={submitSearch}
                      className="mt-1.5 w-full py-1.5 rounded-lg text-[11px]"
                    >
                      Search in Fleet
                    </GlowButton>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Notifications */}
          <div className="relative" ref={notifRef}>
            <button
              onClick={() => {
                setNotifOpen((o) => !o);
                setNotifSeen(notifications.length);
              }}
              aria-label="Notifications"
              className={`w-9 h-9 rounded-xl flex items-center justify-center relative transition-colors ${
                notifOpen ? "bg-slate-100" : "text-ink-soft hover:bg-slate-100"
              }`}
            >
              <Bell className="w-4 h-4" />
              {unread > 0 && (
                <span className="absolute top-1.5 right-1.5 min-w-3.5 h-3.5 px-0.5 rounded-full bg-rose-500 text-white text-[8px] font-mono flex items-center justify-center">
                  {unread > 9 ? "9+" : unread}
                </span>
              )}
            </button>
            <AnimatePresence>
              {notifOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.98 }}
                  transition={{ duration: 0.16 }}
                  className="absolute right-0 top-11 w-[320px] bg-white border border-line rounded-2xl shadow-xl z-50 overflow-hidden"
                >
                  <div className="flex items-center justify-between px-4 py-3 border-b border-line">
                    <span className="text-xs font-semibold text-ink">Notifications</span>
                    <button
                      onClick={clearNotifications}
                      disabled={notifications.length === 0}
                      className="text-[10px] font-mono text-ink-faint hover:text-ink disabled:opacity-40"
                    >
                      Clear all
                    </button>
                  </div>
                  <div className="max-h-64 overflow-y-auto soft-scroll p-2 space-y-1">
                    {recent.length === 0 && (
                      <div className="px-3 py-8 text-center text-xs text-ink-faint">No new notifications</div>
                    )}
                    {recent.map((ev) => (
                      <div key={ev.id} className="rounded-xl border border-line bg-slate-50/50 px-3 py-2">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-[9px] font-mono uppercase tracking-wide ${
                              ev.severity === "critical"
                                ? "text-rose-600"
                                : ev.severity === "warning"
                                ? "text-amber-600"
                                : "text-emerald-600"
                            }`}
                          >
                            {ev.severity}
                          </span>
                          <span className="text-[9px] font-mono text-ink-faint">{formatNotificationTime(ev.timestamp)}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] text-ink leading-snug">
                          {ev.agv_id ? <span className="font-mono text-ink-soft">{ev.agv_id}: </span> : null}
                          {ev.message}
                        </div>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Account */}
          <div className="relative" ref={userRef}>
            <button
              onClick={() => setUserOpen((o) => !o)}
              aria-label="Account"
              title="Account"
              className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors ${
                userOpen ? "bg-slate-100" : "text-ink-soft hover:bg-slate-100"
              }`}
            >
              <span className="w-6 h-6 rounded-full bg-navy text-white text-[11px] font-bold flex items-center justify-center uppercase">
                {user ? user.charAt(0) : "A"}
              </span>
            </button>
            <AnimatePresence>
              {userOpen && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.98 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.98 }}
                  transition={{ duration: 0.16 }}
                  className="absolute right-0 top-11 w-44 p-1.5 bg-white border border-line rounded-2xl shadow-xl z-50"
                >
                  <div className="px-3 py-2">
                    <div className="text-xs font-semibold text-ink truncate">{user ?? "Operator"}</div>
                    <div className="text-[10px] font-mono text-ink-faint">Administrator</div>
                  </div>
                  <button
                    onClick={signOut}
                    className="w-full flex items-center gap-2 px-3 py-2 rounded-xl text-xs text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-500/10 transition-colors"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    Sign out
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Settings */}
          <button
            onClick={() => setView("settings")}
            aria-label="Settings"
            className={`w-9 h-9 rounded-xl flex items-center justify-center transition-colors ${
              view === "settings" ? "bg-accent text-white" : "text-ink-soft hover:bg-slate-100"
            }`}
          >
            <Settings className="w-4 h-4" />
          </button>

          {/* Theme toggle */}
          <button
            onClick={toggleTheme}
            aria-label="Toggle dark mode"
            className="w-9 h-9 rounded-xl flex items-center justify-center text-ink-soft hover:bg-slate-100 transition-colors"
          >
            {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          {/* AI assistant */}
          <button
            onClick={() => {
              setAiChatOpen(!aiChatOpen);
              if (!aiChatOpen) setAiUnread(0);
            }}
            id="ai-chat-trigger"
            aria-label="Open AI assistant"
            title="AI assistant"
            className={`relative w-9 h-9 rounded-xl flex items-center justify-center transition-colors ${
              aiChatOpen ? "bg-accent text-white" : "text-ink-soft hover:bg-slate-100"
            }`}
          >
            <Sparkles className="w-4 h-4" />
            {aiUnread > 0 && (
              <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-rose-500 text-white text-[9px] font-bold flex items-center justify-center">
                {aiUnread}
              </span>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
