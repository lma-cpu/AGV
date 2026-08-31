import { useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Boxes,
  BrainCircuit,
  LayoutGrid,
  Truck,
  ClipboardList,
  Route,
  BarChart3,
  Gauge,
  Search,
  Settings,
  Sun,
  Moon,
  Bot,
  LogOut,
  Timer,
  Pause,
  Play,
} from "lucide-react";
import { useStore } from "../../stores/useStore";
import { useAuth } from "../../stores/useAuth";
import { logout } from "../../api/auth";
import { apiReq } from "../../api/request";
import { GlowButton } from "../ui/ui";
import { formatSimClock } from "../../helpers/time";
import type { ViewType } from "../../types";

const NAV: { label: string; view: ViewType; icon: typeof LayoutGrid }[] = [
  { label: "Dashboard", view: "dashboard", icon: LayoutGrid },
  { label: "Fleet", view: "fleet", icon: Truck },
  { label: "Tasks", view: "tasks", icon: ClipboardList },
  { label: "Prolog", view: "prolog", icon: BrainCircuit },
  { label: "Operations", view: "yard", icon: Route },
  { label: "Analytics", view: "analytics", icon: BarChart3 },
  { label: "Simulation", view: "simulation", icon: Gauge },
];

const SPEEDS = [1, 5, 10];

/**
 * Global sim clock — visible on every page. Pause is just speed=0 (the
 * backend tick multiplies dt by speed); the previous speed is restored on
 * resume. Frosted translucent pill so it reads as an integrated status
 * control on the glass bar rather than a solid navy chip.
 */
function SimClockChip() {
  const simTime = useStore((s) => s.simTime);
  const simSpeed = useStore((s) => s.simSpeed);
  const setSimSpeed = useStore((s) => s.setSimSpeed);
  const lastNonZeroRef = useRef(1);
  const paused = simSpeed === 0;

  const sendSpeed = async (v: number) => {
    setSimSpeed(v);
    try {
      await apiReq("/api/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ simulation_speed: v }),
      });
    } catch {
      // Non-fatal — the WS state sync will reconcile shortly.
    }
  };

  const togglePause = () => {
    if (paused) void sendSpeed(lastNonZeroRef.current || 1);
    else {
      if (simSpeed > 0) lastNonZeroRef.current = simSpeed;
      void sendSpeed(0);
    }
  };

  // Include an off-list speed (e.g. set via the Settings slider) so the
  // select never shows a blank value.
  const options = useMemo(() => {
    const vals = [...new Set([...SPEEDS, paused ? lastNonZeroRef.current : simSpeed])].sort((a, b) => a - b);
    return vals;
  }, [simSpeed, paused]);

  return (
    <div className="topnav-icon-btn flex items-center gap-1 pl-2 pr-1 !w-auto">
      <span className="hidden md:flex items-center gap-1 text-[13px] font-dot tabular-nums" title="Simulation clock">
        <Timer className="w-3 h-3 opacity-70" />
        <span className="opacity-90">{formatSimClock(simTime)}</span>
      </span>
      <button
        onClick={togglePause}
        aria-label={paused ? "Resume simulation" : "Pause simulation"}
        title={paused ? "Resume" : "Pause"}
        className="w-6 h-6 rounded-lg flex items-center justify-center hover:opacity-80 transition-opacity"
      >
        {paused ? <Play className="w-3 h-3" /> : <Pause className="w-3 h-3" />}
      </button>
      <select
        value={paused ? "" : simSpeed}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (v > 0) {
            lastNonZeroRef.current = v;
            void sendSpeed(v);
          }
        }}
        disabled={paused}
        title="Simulation speed"
        aria-label="Simulation speed"
        className="h-6 rounded-lg appearance-none bg-transparent text-xs font-mono text-ink-soft hover:opacity-80 disabled:opacity-40 focus:outline-none cursor-pointer"
      >
        {paused && <option value="" className="bg-white text-ink">—</option>}
        {options.map((s) => (
          <option key={s} value={s} className="bg-white text-ink">{s}x</option>
        ))}
      </select>
    </div>
  );
}

/** Adaptive nav pill: label hidden on medium widths, shown at xl. */
function NavPill({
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
  return (
    <button
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`relative flex items-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 xl:px-3 ${
        active ? "text-white" : "text-ink-soft hover:text-ink"
      }`}
    >
      {active && (
        <motion.span
          layoutId="nav-pill"
          className="nav-pill-active absolute inset-0 rounded-lg"
          transition={{ type: "spring", stiffness: 400, damping: 32 }}
        />
      )}
      <Icon className="relative z-10 w-3.5 h-3.5 shrink-0" />
      <span className="relative z-10 hidden xl:inline">{label}</span>
    </button>
  );
}

export default function TopNav() {
  // Field selectors only — a bare useStore() here re-rendered the nav (and
  // everything under it) on every 10 Hz broadcast.
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  const searchQuery = useStore((s) => s.searchQuery);
  const setSearchQuery = useStore((s) => s.setSearchQuery);
  const dark = useStore((s) => s.dark);
  const setDark = useStore((s) => s.setDark);
  const aiChatOpen = useStore((s) => s.aiChatOpen);
  const setAiChatOpen = useStore((s) => s.setAiChatOpen);
  const aiUnread = useStore((s) => s.aiUnread);
  const setAiUnread = useStore((s) => s.setAiUnread);

  const [searchOpen, setSearchOpen] = useState(false);
  const [userOpen, setUserOpen] = useState(false);
  const searchWrapRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const userRef = useRef<HTMLDivElement>(null);

  const user = useAuth((s) => s.user);
  const role = useAuth((s) => s.role);

  useEffect(() => {
    if (!userOpen && !searchOpen) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (userOpen && !userRef.current?.contains(target)) setUserOpen(false);
      if (searchOpen && !searchWrapRef.current?.contains(target)) setSearchOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (searchOpen) setSearchOpen(false);
      else if (userOpen) setUserOpen(false);
    };
    window.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [userOpen, searchOpen]);

  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);

  useEffect(() => {
    if (view !== "fleet") setSearchOpen(false);
  }, [view]);

  const go = (v: ViewType) => {
    setView(v);
    setSearchOpen(false);
  };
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
          onClick={() => go("dashboard")}
          className="flex items-center gap-2.5 shrink-0 pl-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 rounded-xl"
        >
          <span className="w-8 h-8 rounded-lg bg-navy flex items-center justify-center text-white shrink-0">
            <Boxes size={18} />
          </span>
          <span className="hidden md:block text-left">
            <span className="block text-[13px] font-bold tracking-tight text-ink leading-none">HarborFlow</span>
            <span className="block text-[11px] font-mono uppercase tracking-[0.16em] text-ink-soft mt-0.5">Yard OS</span>
          </span>
        </button>

        {/* Adaptive nav — always visible, single path: icon+label at xl,
            icon-only on narrower widths. No mobile menu. */}
        <nav className="flex items-center gap-0.5 mx-auto p-1 overflow-x-auto no-scrollbar">
          {NAV.map(({ label, view: v, icon: Icon }) => (
            <NavPill
              key={v}
              label={label}
              icon={Icon}
              active={view === v}
              onClick={() => go(v)}
            />
          ))}
        </nav>

        {/* Right actions */}
        <div className="flex items-center gap-1 shrink-0">
          {/* System status — global sim clock (readout hidden below md) */}
          <SimClockChip />

          <div className="hidden sm:block topnav-divider" />

          {/* Search — only available on the Fleet page */}
          {view === "fleet" && (
            <div className="relative after:content-[''] after:absolute after:left-0 after:right-0 after:top-full after:h-2" ref={searchWrapRef}>
              <button
                onClick={() => setSearchOpen((o) => !o)}
                aria-label="Search"
                aria-expanded={searchOpen}
                aria-pressed={searchOpen}
                className={`topnav-icon-btn ${searchOpen ? "active" : ""} focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50`}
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
                    className="absolute right-0 top-11 w-[280px] p-2 glass-panel bg-white border border-line rounded-2xl shadow-xl z-50"
                  >
                    <input
                      ref={searchRef}
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && submitSearch()}
                      placeholder="Filter vehicles by id, node, status…"
                      aria-label="Filter vehicles"
                      className="w-full px-3 py-2 text-xs bg-slate-50 border border-line rounded-xl focus:outline-none focus:ring-2 focus:ring-accent/30"
                    />
                    <GlowButton
                      onClick={submitSearch}
                      className="mt-1.5 w-full py-1.5 rounded-lg text-[13px]"
                    >
                      Search in Fleet
                    </GlowButton>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          )}

          {/* Theme toggle */}
          <button
            onClick={toggleTheme}
            aria-label="Toggle dark mode"
            aria-pressed={dark}
            className="topnav-icon-btn focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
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
            aria-expanded={aiChatOpen}
            aria-pressed={aiChatOpen}
            title="AI assistant"
            className={`relative topnav-icon-btn focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${aiChatOpen ? "active" : ""}`}
          >
            <Bot className="w-4 h-4" />
            {aiUnread > 0 && (
              <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-rose-500 text-white text-[11px] font-bold flex items-center justify-center">
                {aiUnread}
              </span>
            )}
          </button>

          <div className="hidden sm:block topnav-divider" />

          {/* Settings (dedicated icon — account menu no longer duplicates it) */}
          <button
            onClick={() => go("settings")}
            aria-label="Settings"
            aria-current={view === "settings" ? "page" : undefined}
            className="topnav-icon-btn focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <Settings className="w-4 h-4" />
          </button>

          {/* Account */}
          <div className="relative after:content-[''] after:absolute after:left-0 after:right-0 after:top-full after:h-2" ref={userRef}>
            <button
              onClick={() => setUserOpen((o) => !o)}
              aria-label="Account"
              title="Account"
              aria-expanded={userOpen}
              aria-pressed={userOpen}
              className={`topnav-icon-btn focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50 ${userOpen ? "active" : ""}`}
            >
              <span className="w-6 h-6 rounded-full bg-navy text-white text-[13px] font-bold flex items-center justify-center uppercase">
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
                  role="dialog"
                  aria-label="Account menu"
                  className="absolute right-0 top-11 w-44 p-1.5 glass-panel bg-white border border-line rounded-2xl shadow-xl z-50"
                >
                  <div className="px-3 py-2">
                    <div className="text-xs font-semibold text-ink truncate">{user ?? "Operator"}</div>
                    <div className="text-xs font-mono text-ink-faint capitalize">
                      {role ? role.replace("_", " ") : "operator"}
                    </div>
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
        </div>
      </div>
    </div>
  );
}
