import { useEffect } from "react";
import { useWebSocket } from "./hooks/useWebSocket";
import { useStore } from "./stores/useStore";
import TopNav from "./components/layout/TopNav";
import DashboardView from "./components/dashboard/DashboardView";
import YardView from "./components/Yard/YardView";
import AnalyticsView from "./components/Analytics/AnalyticsView";
import ReportsView from "./components/Reports/ReportsView";
import AIAnalysisView from "./components/AI/AIAnalysisView";
import FleetView from "./components/Fleet/FleetView";
import SettingsView from "./components/Settings/SettingsView";
import AIChat from "./components/AI/AIChat";

function App() {
  useWebSocket();
  const { view, accent } = useStore();

  useEffect(() => {
    document.documentElement.classList.toggle("theme-blue", accent === "blue");
  }, [accent]);

  return (
    <div className="min-h-screen w-full bg-canvas text-ink antialiased">
      <TopNav />
      <main className="pt-4 pb-10">
        {view === "dashboard" && <DashboardView />}
        {view === "fleet" && <FleetView />}
        {view === "yard" && <YardView />}
        {view === "analytics" && <AnalyticsView />}
        {view === "reports" && <ReportsView />}
        {view === "ai" && <AIAnalysisView />}
        {view === "settings" && <SettingsView />}
      </main>
      <AIChat />
    </div>
  );
}

export default App;
