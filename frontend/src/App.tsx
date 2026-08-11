import { useEffect } from "react";
import { useWebSocket } from "./hooks/useWebSocket";
import { useStore } from "./stores/useStore";
import TopNav from "./components/layout/TopNav";
import DashboardView from "./components/dashboard/DashboardView";
import YardView from "./components/Yard/YardView";
import AnalyticsView from "./components/Analytics/AnalyticsView";
import ReportsView from "./components/Reports/ReportsView";
import SimulationView from "./components/Simulation/SimulationView";
import FleetView from "./components/Fleet/FleetView";
import TasksView from "./components/Tasks/TasksView";
import SettingsView from "./components/Settings/SettingsView";
import AIChat from "./components/AI/AIChat";

function App() {
  useWebSocket();
  const { view, dark } = useStore();

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
  }, [dark]);

  return (
    <div className="min-h-screen w-full bg-canvas text-ink antialiased">
      <TopNav />
      <main className="pt-4 pb-10">
        {view === "dashboard" && <DashboardView />}
        {view === "fleet" && <FleetView />}
        {view === "tasks" && <TasksView />}
        {view === "yard" && <YardView />}
        {view === "analytics" && <AnalyticsView />}
        {view === "reports" && <ReportsView />}
        {view === "simulation" && <SimulationView />}
        {view === "settings" && <SettingsView />}
      </main>
      <AIChat />
    </div>
  );
}

export default App;
