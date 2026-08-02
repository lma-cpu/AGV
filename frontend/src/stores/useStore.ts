import { create } from "zustand";
import type { AGV, GraphData, LogEvent, ViewType, AccentTheme, TasksData } from "../types";

interface AppState {
  graph: GraphData;
  fleet: AGV[];
  events: LogEvent[];
  selectedAgvId: string | null;
  tasks: TasksData;
  searchSteps: { node: string; phase: string }[];
  searchPath: string[];
  nodesExpanded: number;
  planningTimeMs: number;
  showSearchProcess: boolean;
  searchSpeed: number;
  showDijkstraComparison: boolean;
  comparisonResult: {
    path: string[];
    cost: number;
    nodes_expanded: number;
  } | null;
  dijkstraPath: string[];
  dijkstraSteps: { node: string; phase: string }[];
  prologExplanation: string;
  aiChatOpen: boolean;
  astroPopupOpen: boolean;
  notifications: LogEvent[];
  view: ViewType;
  startNode: string;
  endNode: string;
  aiAnalysis: string;
  searchQuery: string;
  accent: AccentTheme;
  aiChatMessages: { role: string; content: string }[];
  aiAnalysisMessages: { role: string; content: string }[];

  setGraph: (g: GraphData) => void;
  setFleet: (agvs: AGV[]) => void;
  setEvents: (e: LogEvent[]) => void;
  selectAgv: (id: string | null) => void;
  setTasks: (t: TasksData) => void;
  setSearchSteps: (s: { node: string; phase: string }[]) => void;
  setSearchPath: (p: string[]) => void;
  setNodesExpanded: (n: number) => void;
  setPlanningTimeMs: (n: number) => void;
  setShowSearchProcess: (v: boolean) => void;
  setSearchSpeed: (v: number) => void;
  setShowDijkstraComparison: (v: boolean) => void;
  setComparisonResult: (r: { path: string[]; cost: number; nodes_expanded: number } | null) => void;
  setDijkstraPath: (p: string[]) => void;
  setDijkstraSteps: (s: { node: string; phase: string }[]) => void;
  setPrologExplanation: (s: string) => void;
  setAiChatOpen: (v: boolean) => void;
  setAstroPopupOpen: (v: boolean) => void;
  addNotification: (e: LogEvent) => void;
  clearNotifications: () => void;
  setView: (v: ViewType) => void;
  setStartNode: (n: string) => void;
  setEndNode: (n: string) => void;
  setAiAnalysis: (s: string) => void;
  setSearchQuery: (q: string) => void;
  setAccent: (a: AccentTheme) => void;
  setAiChatMessages: (msgs: { role: string; content: string }[]) => void;
  setAiAnalysisMessages: (msgs: { role: string; content: string }[]) => void;
}

export const useStore = create<AppState>((set) => ({
  graph: { nodes: [], edges: [] },
  fleet: [],
  events: [],
  selectedAgvId: null,
  tasks: { pending: [], active: [], completed: [] },
  searchSteps: [],
  searchPath: [],
  nodesExpanded: 0,
  planningTimeMs: 0,
  showSearchProcess: true,
  searchSpeed: 1,
  showDijkstraComparison: false,
  comparisonResult: null,
  dijkstraPath: [],
  dijkstraSteps: [],
  prologExplanation: "",
  aiChatOpen: false,
  astroPopupOpen: false,
  notifications: [],
  view: "dashboard",
  startNode: "M-0",
  endNode: "S-9",
  aiAnalysis: "",
  searchQuery: "",
  accent: "orange",
  aiChatMessages: [],
  aiAnalysisMessages: [],

  setGraph: (g) => set({ graph: g }),
  setFleet: (agvs) => set({ fleet: agvs }),
  setEvents: (e) => set({ events: e }),
  selectAgv: (id) => set({ selectedAgvId: id }),
  setTasks: (t) => set({ tasks: t }),
  setSearchSteps: (s) => set({ searchSteps: s }),
  setSearchPath: (p) => set({ searchPath: p }),
  setNodesExpanded: (n) => set({ nodesExpanded: n }),
  setPlanningTimeMs: (n) => set({ planningTimeMs: n }),
  setShowSearchProcess: (v) => set({ showSearchProcess: v }),
  setSearchSpeed: (v) => set({ searchSpeed: v }),
  setShowDijkstraComparison: (v) => set({ showDijkstraComparison: v }),
  setComparisonResult: (r) => set({ comparisonResult: r }),
  setDijkstraPath: (p) => set({ dijkstraPath: p }),
  setDijkstraSteps: (s) => set({ dijkstraSteps: s }),
  setPrologExplanation: (s) => set({ prologExplanation: s }),
  setAiChatOpen: (v) => set({ aiChatOpen: v }),
  setAstroPopupOpen: (v) => set({ astroPopupOpen: v }),
  addNotification: (e) => set((s) => ({ notifications: [...s.notifications, e].slice(-50) })),
  clearNotifications: () => set({ notifications: [] }),
  setView: (v) => set({ view: v }),
  setStartNode: (n) => set({ startNode: n }),
  setEndNode: (n) => set({ endNode: n }),
  setAiAnalysis: (s) => set({ aiAnalysis: s }),
  setSearchQuery: (q) => set({ searchQuery: q }),
  setAccent: (a) => set({ accent: a }),
  setAiChatMessages: (msgs) => set({ aiChatMessages: msgs }),
  setAiAnalysisMessages: (msgs) => set({ aiAnalysisMessages: msgs }),
}));
