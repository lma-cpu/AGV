import { useState } from "react";
import { useStore } from "../../stores/useStore";
import { Ship, ListTodo, Map, Bot, Settings, User, PanelLeftClose, PanelLeft } from "lucide-react";

const navItems = [
  { icon: Map, label: "Map", view: "map" as const },
  { icon: Ship, label: "Fleet", view: "fleet" as const },
  { icon: ListTodo, label: "Tasks", view: "tasks" as const },
  { icon: Bot, label: "AI Analysis", view: "ai" as const },
  { icon: Settings, label: "Settings", view: "settings" as const },
];

export default function LeftSidebar() {
  const { fleet, view, setView } = useStore();
  const [collapsed, setCollapsed] = useState(false);

  const online = fleet.filter((a) => a.status !== "maintenance").length;
  const avgBattery = fleet.length ? fleet.reduce((s, a) => s + a.battery, 0) / fleet.length : 0;

  return (
    <div className={`h-screen bg-white border-r border-neutral-200 flex flex-col shrink-0 transition-all duration-200 ${collapsed ? "w-[56px]" : "w-[220px]"}`}>
      <div className="px-3 py-4 border-b border-neutral-100 flex items-center justify-between">
        {collapsed ? (
          <div className="w-7 h-7 bg-black rounded flex items-center justify-center mx-auto">
            <Ship className="w-3.5 h-3.5 text-white" />
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <div className="w-7 h-7 bg-black rounded flex items-center justify-center">
              <Ship className="w-3.5 h-3.5 text-white" />
            </div>
            <div>
              <h1 className="text-sm font-semibold tracking-tight text-neutral-900">HarborFlow</h1>
              <p className="text-[9px] font-mono text-neutral-400">Rotterdam APM-2</p>
            </div>
          </div>
        )}
        <button
          onClick={() => setCollapsed((c) => !c)}
          className="text-neutral-400 hover:text-neutral-600 transition-colors"
        >
          {collapsed ? <PanelLeft className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
        </button>
      </div>

      <nav className="flex-1 py-2 px-2 space-y-0.5">
        {navItems.map(({ icon: Icon, label, view: targetView }) => (
          <button
            key={label}
            onClick={() => setView(targetView)}
            className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors ${
              view === targetView
                ? "bg-neutral-100 text-neutral-900 font-medium"
                : "text-neutral-500 hover:text-neutral-700 hover:bg-neutral-50"
            } ${collapsed ? "justify-center px-0" : ""}`}
            title={collapsed ? label : undefined}
          >
            <Icon className="w-4 h-4 shrink-0" />
            {!collapsed && label}
          </button>
        ))}
      </nav>

      {!collapsed && (
        <>
          <div className="px-4 py-3 border-t border-neutral-100">
            <div className="text-[9px] font-mono text-neutral-400 mb-1">FLEET</div>
            <div className="flex justify-between text-[11px] text-neutral-600">
              <span>{online}/{fleet.length} online</span>
              <span>{avgBattery.toFixed(0)}% avg</span>
            </div>
          </div>

          <div className="px-4 py-3 border-t border-neutral-100 flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-full bg-neutral-200 flex items-center justify-center">
              <User className="w-3.5 h-3.5 text-neutral-500" />
            </div>
            <div className="text-[11px]">
              <div className="font-medium text-neutral-700">Operator</div>
              <div className="text-[9px] font-mono text-neutral-400">admin</div>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
