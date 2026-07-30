import { useWebSocket } from "./hooks/useWebSocket";
import { useStore } from "./stores/useStore";
import LeftSidebar from "./components/Sidebar/LeftSidebar";
import TopBar from "./components/Sidebar/TopBar";
import RightSidebar from "./components/Sidebar/RightSidebar";
import PortMap from "./components/Map/PortMap";
import EventLog from "./components/EventLog/EventLog";
import AIChat from "./components/AI/AIChat";
import AIAnalysisView from "./components/AI/AIAnalysisView";
import FleetView from "./components/Fleet/FleetView";
import TasksView from "./components/Tasks/TasksView";
import SettingsView from "./components/Settings/SettingsView";

function App() {
  useWebSocket();
  const { view } = useStore();

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-neutral-50">
      <LeftSidebar />
      <div className="flex-1 flex flex-col min-w-0">
        <TopBar />
        <div className="flex-1 flex min-h-0">
          <div className="flex-1 flex flex-col min-w-0 min-h-0">
            {view === "map" && (
              <div className="flex-1 relative min-h-0">
                <PortMap />
              </div>
            )}
            {view === "fleet" && <FleetView />}
            {view === "tasks" && <TasksView />}
            {view === "ai" && <AIAnalysisView />}
            {view === "settings" && <SettingsView />}
            <EventLog />
          </div>
          <RightSidebar />
        </div>
      </div>
      <AIChat />
    </div>
  );
}

export default App;
