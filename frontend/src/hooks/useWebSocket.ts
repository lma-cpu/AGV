import { useEffect, useRef } from "react";
import { useStore } from "../stores/useStore";
import type { LiveKpis, ScenarioSpec } from "../types";

export function useWebSocket() {
  const wsRef = useRef<WebSocket | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const notifiedIdsRef = useRef<Set<string>>(new Set());
  const lastSpecRef = useRef<string>("");
  const {
    setGraph,
    setFleet,
    setEvents,
    setTasks,
    setKpis,
    setSimTime,
    setActiveSpec,
    addNotification,
  } = useStore();

  useEffect(() => {
    const applySpec = (spec: ScenarioSpec | null | undefined) => {
      const key = JSON.stringify(spec ?? null);
      if (key !== lastSpecRef.current) {
        lastSpecRef.current = key;
        if (spec) setActiveSpec(spec);
      }
    };

    const apiBase = typeof window !== "undefined" && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
      ? "http://127.0.0.1:8000"
      : "";
    const wsBase = typeof window !== "undefined" && (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1")
      ? "127.0.0.1:8000"
      : window.location.host;

    const loadInitialState = async () => {
      try {
        const [graphRes, fleetRes, eventsRes, tasksRes, simRes] = await Promise.all([
          fetch(`${apiBase}/api/graph`),
          fetch(`${apiBase}/api/fleet`),
          fetch(`${apiBase}/api/events?limit=50`),
          fetch(`${apiBase}/api/tasks`),
          fetch(`${apiBase}/api/sim/state`),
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

        if (simRes.ok) {
          const simData = await simRes.json();
          if (simData.kpis) setKpis(simData.kpis);
          if (typeof simData.sim_time === "number") setSimTime(simData.sim_time);
          if (simData.spec) applySpec(simData.spec);
        }
      } catch {
        // ignore and rely on WebSocket/live updates if available
      }
    };

    void loadInitialState();

    const connect = () => {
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
            if (data.tasks) setTasks(data.tasks);
            if (data.kpis) setKpis(data.kpis as LiveKpis);
            if (typeof data.sim_time === "number") setSimTime(data.sim_time);
            if (data.spec) applySpec(data.spec as ScenarioSpec);
            if (data.events) {
              setEvents(data.events);
              for (const ev of data.events) {
                if (ev.severity && ev.severity !== "info" && ev.id && !notifiedIdsRef.current.has(ev.id)) {
                  if (notifiedIdsRef.current.size > 200) notifiedIdsRef.current.clear();
                  notifiedIdsRef.current.add(ev.id);
                  addNotification(ev);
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
        wsRef.current = null;
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(connect, 2000);
      };
    };

    connect();

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [setGraph, setFleet, setEvents, setTasks, setKpis, setSimTime, setActiveSpec, addNotification]);

  return wsRef;
}
