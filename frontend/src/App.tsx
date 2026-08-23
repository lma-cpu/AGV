import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useWebSocket } from "./hooks/useWebSocket";
import { useStore } from "./stores/useStore";
import { useAuth } from "./stores/useAuth";
import { getAuthStatus, getMe } from "./api/auth";
import { prefersReducedMotion } from "./components/ui/ui";
import TopNav from "./components/layout/TopNav";
import Toasts from "./components/ui/Toasts";
import DashboardView from "./components/dashboard/DashboardView";
import YardView from "./components/Yard/YardView";
import AnalyticsView from "./components/Analytics/AnalyticsView";
import ReportsView from "./components/Reports/ReportsView";
import SimulationView from "./components/Simulation/SimulationView";
import FleetView from "./components/Fleet/FleetView";
import TasksView from "./components/Tasks/TasksView";
import SettingsView from "./components/Settings/SettingsView";
import AIChat from "./components/AI/AIChat";
import LoginView from "./components/auth/LoginView";
import type { ViewType } from "./types";

const VIEW_COMPONENTS: Record<ViewType, React.ComponentType> = {
  dashboard: DashboardView,
  fleet: FleetView,
  tasks: TasksView,
  yard: YardView,
  analytics: AnalyticsView,
  reports: ReportsView,
  simulation: SimulationView,
  settings: SettingsView,
};

function BootSplash() {
  return (
    <div className="min-h-screen w-full bg-canvas text-ink antialiased flex items-center justify-center">
      <div className="flex flex-col items-center gap-3">
        <span className="w-6 h-6 rounded-full border-2 border-line border-t-accent animate-spin" />
        <span className="text-[10px] font-mono uppercase tracking-[0.16em] text-ink-faint">HarborFlow</span>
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

  useEffect(() => {
    const init = async () => {
      useAuth.getState().hydrate();
      let required = false;
      try {
        // Bounded boot probe: without a timeout a hanging backend would
        // leave the splash screen up forever.
        required = await Promise.race([
          getAuthStatus().then((r) => r.required),
          new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5000)),
        ]);
      } catch {
        required = false;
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
