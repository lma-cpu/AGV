import { create } from "zustand";
import type { AGV, GraphData, LogEvent, ViewType, TasksData, LiveKpis, ScenarioSpec } from "../types";

export interface Toast {
  id: number;
  message: string;
  tone: "info" | "success" | "error";
}

interface AppState {
  graph: GraphData;
  fleet: AGV[];
  events: LogEvent[];
  selectedAgvId: string | null;
  tasks: TasksData;
  aiChatOpen: boolean;
  aiUnread: number;
  astroPopupOpen: boolean;
  notifications: LogEvent[];
  toasts: Toast[];
  view: ViewType;
  startNode: string;
  endNode: string;
  searchQuery: string;
  dark: boolean;
  aiChatMessages: { role: string; content: string }[];
  replayFleet: AGV[] | null;
  replayGraph: GraphData | null;
  kpis: LiveKpis | null;
  simTime: number;
  simSpeed: number;
  engineVersion: string;
  activeSpec: ScenarioSpec | null;

  setGraph: (g: GraphData) => void;
  setFleet: (agvs: AGV[]) => void;
  setEvents: (e: LogEvent[]) => void;
  selectAgv: (id: string | null) => void;
  setTasks: (t: TasksData) => void;
  setAiChatOpen: (v: boolean) => void;
  setAiUnread: (v: number) => void;
  setAstroPopupOpen: (v: boolean) => void;
  addNotification: (e: LogEvent) => void;
  clearNotifications: () => void;
  pushToast: (message: string, tone?: Toast["tone"]) => void;
  dismissToast: (id: number) => void;
  setView: (v: ViewType) => void;
  setStartNode: (n: string) => void;
  setEndNode: (n: string) => void;
  setSearchQuery: (q: string) => void;
  setDark: (v: boolean) => void;
  setAiChatMessages: (msgs: { role: string; content: string }[]) => void;
  setReplayFleet: (agvs: AGV[] | null) => void;
  setReplayGraph: (g: GraphData | null) => void;
  clearReplay: () => void;
  setKpis: (k: LiveKpis) => void;
  setSimTime: (t: number) => void;
  setSimSpeed: (v: number) => void;
  setEngineVersion: (v: string) => void;
  setActiveSpec: (s: ScenarioSpec | null) => void;
}

export const useStore = create<AppState>((set) => ({
  graph: { nodes: [], edges: [] },
  fleet: [],
  events: [],
  selectedAgvId: null,
  tasks: { pending: [], active: [], completed: [] },
  aiChatOpen: false,
  aiUnread: 0,
  astroPopupOpen: false,
  notifications: [],
  toasts: [],
  view: "dashboard",
  startNode: "M-0",
  endNode: "S-9",
  searchQuery: "",
  dark: true,
  aiChatMessages: [],
  replayFleet: null,
  replayGraph: null,
  kpis: null,
  simTime: 0,
  simSpeed: 1,
  engineVersion: "",
  activeSpec: null,

  setGraph: (g) => set({ graph: g }),
  setFleet: (agvs) => set({ fleet: agvs }),
  setEvents: (e) => set({ events: e }),
  selectAgv: (id) => set({ selectedAgvId: id }),
  setTasks: (t) => set({ tasks: t }),
  setAiChatOpen: (v) => set({ aiChatOpen: v }),
  setAiUnread: (v) => set({ aiUnread: v }),
  setAstroPopupOpen: (v) => set({ astroPopupOpen: v }),
  addNotification: (e) => set((s) => ({ notifications: [...s.notifications, e].slice(-50) })),
  clearNotifications: () => set({ notifications: [] }),
  pushToast: (message, tone = "info") =>
    set((s) => ({ toasts: [...s.toasts, { id: Date.now() + Math.random(), message, tone }].slice(-4) })),
  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
  setView: (v) => set({ view: v }),
  setStartNode: (n) => set({ startNode: n }),
  setEndNode: (n) => set({ endNode: n }),
  setSearchQuery: (q) => set({ searchQuery: q }),
  setDark: (v) => set({ dark: v }),
  setAiChatMessages: (msgs) => set({ aiChatMessages: msgs }),
  setReplayFleet: (agvs) => set({ replayFleet: agvs }),
  setReplayGraph: (g) => set({ replayGraph: g }),
  clearReplay: () => set({ replayFleet: null, replayGraph: null }),
  setKpis: (k) => set({ kpis: k }),
  setSimTime: (t) => set({ simTime: t }),
  setSimSpeed: (v) => set({ simSpeed: v }),
  setEngineVersion: (v) => set({ engineVersion: v }),
  setActiveSpec: (s) => set({ activeSpec: s }),
}));
