import { useEffect, useRef } from "react";
import { useStore } from "../stores/useStore";

export function useWebSocket() {
  const wsRef = useRef<WebSocket | null>(null);
  const { setGraph, setFleet, setEvents, setTasks, addNotification } = useStore();

  useEffect(() => {
    const apiBase = typeof window !== "undefined" && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
      ? "http://127.0.0.1:8000"
      : "";
    const wsBase = typeof window !== "undefined" && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
      ? "127.0.0.1:8000"
      : window.location.host;

    const loadInitialState = async () => {
      try {
        const [graphRes, fleetRes, eventsRes, tasksRes] = await Promise.all([
          fetch(`${apiBase}/api/graph`),
          fetch(`${apiBase}/api/fleet`),
          fetch(`${apiBase}/api/events?limit=50`),
          fetch(`${apiBase}/api/tasks`),
        ]);

        if (graphRes.ok) {
          const graphData = await graphRes.json();
          setGraph(graphData);
        }

        if (fleetRes.ok) {
          const fleetData = await fleetRes.json();
          setFleet(fleetData.agvs || []);
        }

        if (eventsRes.ok) {
          const eventsData = await eventsRes.json();
          setEvents(eventsData.events || []);
        }

        if (tasksRes.ok) {
          const tasksData = await tasksRes.json();
          setTasks(tasksData);
        }
      } catch {
        // ignore and rely on WebSocket/live updates if available
      }
    };

    void loadInitialState();

    const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${protocol}//${wsBase}/ws`);
    wsRef.current = ws;

    ws.onopen = () => {
      console.log("[HarborFlow] WebSocket connected");
    };

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.type === "initial_state" || data.type === "state_update") {
          if (data.graph) setGraph(data.graph);
          if (data.fleet?.agvs) setFleet(data.fleet.agvs);
          if (data.events) setEvents(data.events);
          if (data.tasks) setTasks(data.tasks);
          if (data.fleet?.agvs) {
            for (const agv of data.fleet.agvs) {
              if (agv.status === "maintenance") {
                addNotification({
                  id: `maint-${agv.id}`,
                  type: "maintenance",
                  message: `${agv.id} in maintenance`,
                  severity: "critical",
                  agv_id: agv.id,
                  timestamp: Date.now() / 1000,
                });
              }
            }
          }
        }
      } catch {
        // ignore parse errors
      }
    };

    ws.onclose = () => {
      console.log("[HarborFlow] WebSocket disconnected, reconnecting in 2s...");
      setTimeout(() => {
        wsRef.current = null;
      }, 2000);
    };

    return () => {
      ws.close();
    };
  }, [setGraph, setFleet, setEvents, setTasks, addNotification]);

  return wsRef;
}
