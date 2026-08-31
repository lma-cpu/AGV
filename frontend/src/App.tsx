import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useWebSocket } from "./hooks/useWebSocket";
import { initColorScheme } from "./helpers/scheme";
import { useStore } from "./stores/useStore";
import { useAuth } from "./stores/useAuth";
import { getAuthStatus, getMe } from "./api/auth";
import { prefersReducedMotion } from "./components/ui/ui";
import TopNav from "./components/layout/TopNav";
import Toasts from "./components/ui/Toasts";
import DashboardView from "./components/dashboard/DashboardView";
import YardView from "./components/Yard/YardView";
import AnalyticsView from "./components/Analytics/AnalyticsView";
import SimulationView from "./components/Simulation/SimulationView";
import FleetView from "./components/Fleet/FleetView";
import TasksView from "./components/Tasks/TasksView";
import PrologView from "./components/Prolog/PrologView";
import SettingsView from "./components/Settings/SettingsView";
import AIChat from "./components/AI/AIChat";
import LoginView from "./components/auth/LoginView";
import type { ViewType } from "./types";

const VIEW_COMPONENTS: Record<ViewType, React.ComponentType> = {
  dashboard: DashboardView,
  fleet: FleetView,
  tasks: TasksView,
  prolog: PrologView,
  yard: YardView,
  analytics: AnalyticsView,
  simulation: SimulationView,
  settings: SettingsView,
};

function BootSplash() {
  return (
    <div className="min-h-screen w-full bg-canvas text-ink antialiased flex items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <span className="w-6 h-6 rounded-full border-2 border-line border-t-accent animate-spin" />
        <span className="text-xs font-mono uppercase tracking-[0.16em] text-ink-faint">HarborFlow</span>
      </div>
    </div>
  );
}

function AppShell() {
  useWebSocket();
  // Selector subscriptions — a bare useStore() here re-rendered the entire
  // app tree on every 10 Hz broadcast.
  const view = useStore((s) => s.view);
  const View = VIEW_COMPONENTS[view];
  const reducedMotion = prefersReducedMotion();
  return (
    <div className="relative min-h-screen w-full bg-canvas text-ink antialiased">
      {/* Ambient edge glows — rendered under alternate schemes; hues come
          from the --blob-* vars defined per scheme in index.css. */}
      <div className="app-glow-blobs pointer-events-none absolute inset-0" aria-hidden>
        <div className="absolute -top-40 left-1/2 h-[34rem] w-[54rem] -translate-x-1/2 rounded-full bg-[var(--blob-1)] blur-[120px]" />
        <div className="absolute left-1/2 top-1/2 h-[26rem] w-[40rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--blob-2)] blur-[110px]" />
        <div className="absolute -bottom-48 -left-40 h-[30rem] w-[30rem] rounded-full bg-[var(--blob-3)] blur-[110px]" />
        <div className="absolute -right-40 top-1/3 h-[28rem] w-[28rem] rounded-full bg-[var(--blob-4)] blur-[120px]" />
      </div>
      <TopNav />
      {/* The dashboard hero runs edge-to-edge behind the floating nav; the
          other views need top padding so they clear it. */}
      <main className="relative">
        <div className={view === "dashboard" ? "pb-10" : "pt-[88px] pb-10"}>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={view}
              initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reducedMotion ? { opacity: 0 } : { opacity: 0 }}
              transition={{ duration: 0.13, ease: "easeOut" }}
            >
              <View />
            </motion.div>
          </AnimatePresence>
        </div>
      </main>
      <AIChat />
      <Toasts />
    </div>
  );
}

function App() {
  const dark = useStore((s) => s.dark);
  const { token, authRequired, booting } = useAuth();

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  // Color scheme (classic / deep-harbor) — applied pre-render and kept in
  // sync with the Settings control via a window event.
  useEffect(() => {
    initColorScheme();
  }, []);

  useEffect(() => {
    const init = async () => {
      useAuth.getState().hydrate();
      let required = false;
      // Bounded boot probe with retries: a single 5s timeout could false-negative
      // a slow-but-healthy backend and leave the app shelled with no auth. Retry
      // with backoff so a genuinely-reachable backend is eventually discovered.
      for (let attempt = 0; attempt < 3; attempt++) {
        let timedOut = false;
        const timer = new Promise<boolean>((resolve) =>
          setTimeout(() => {
            timedOut = true;
            resolve(false);
          }, 5000)
        );
        try {
          required = await Promise.race([getAuthStatus().then((r) => r.required), timer]);
        } catch {
          required = false;
          break; // hard failure — treat as no auth
        }
        if (!timedOut) break; // a real answer; stop retrying
        // Timed out — back off and retry a slow-but-alive backend.
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      }
      useAuth.getState().setAuthRequired(required);
      if (required && useAuth.getState().token) {
        try {
          await getMe();
        } catch {
          // invalid/expired token — apiReq already cleared it
        }
      }
      useAuth.getState().setBooting(false);
    };
    void init();
  }, []);

  if (booting || authRequired === null) return <BootSplash />;
  if (authRequired && !token) return <LoginView />;
  return <AppShell />;
}

export default App;
