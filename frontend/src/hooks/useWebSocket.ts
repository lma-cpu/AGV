import { useEffect, useRef } from "react";
import { useStore } from "../stores/useStore";
import { useAuth } from "../stores/useAuth";
import { getEvents, getFleet, getGraph, getSimState, getTasks } from "../api/sim";
import type { LiveKpis, ScenarioSpec } from "../types";

export function useWebSocket() {
  const wsRef = useRef<WebSocket | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSpecRef = useRef<string>("");

  useEffect(() => {
    const {
      setGraph, setFleet, setEvents, setTasks, setKpis,
      setSimTime, setSimSpeed, setEngineVersion, setActiveSpec,
      setContainerCounts, setInventory, setContainerFlow, setContainerState,
      setBatteryThreshold,
    } = useStore.getState();

    const applySpec = (spec: ScenarioSpec | null | undefined) => {
      const key = JSON.stringify(spec ?? null);
      if (key !== lastSpecRef.current) {
        lastSpecRef.current = key;
        if (spec) setActiveSpec(spec);
      }
    };

    // Same origin in both dev (vite proxies /api + /ws) and production.
    const loadInitialState = async () => {
      try {
        const [graphData, fleetData, eventsData, tasksData, simData] = await Promise.all([
          getGraph(),
          getFleet(),
          getEvents(50),
          getTasks(),
          getSimState(),
        ]);
        setGraph(graphData);
        setFleet(fleetData.agvs || []);
        if (typeof fleetData.battery_threshold === "number") setBatteryThreshold(fleetData.battery_threshold);
        setEvents(eventsData.events || []);
        setTasks(tasksData);
        if (simData.kpis) setKpis(simData.kpis);
        if (typeof simData.sim_time === "number") setSimTime(simData.sim_time);
        if (typeof simData.speed === "number") setSimSpeed(simData.speed);
        if (simData.engine_version) setEngineVersion(simData.engine_version);
        if (simData.container_counts) setContainerCounts(simData.container_counts);
        if (simData.fleet?.inventory) setInventory(simData.fleet.inventory);
        if (simData.fleet?.container_flow) setContainerFlow(simData.fleet.container_flow);
        if (simData.fleet?.container_state) {
          setContainerState(simData.fleet.container_state);
          setInventory(simData.fleet.container_state.stock ?? {});
        }
        applySpec(simData.spec);
      } catch {
        // 401 already logged out via apiReq; otherwise rely on live WS updates
      }
    };

    void loadInitialState();

    const connect = () => {
      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const authToken = useAuth.getState().token;
      const authQuery = authToken ? `?token=${encodeURIComponent(authToken)}` : "";
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws${authQuery}`);
      wsRef.current = ws;

      ws.onopen = () => {
        console.log("[HarborFlow] WebSocket connected");
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data.type === "initial_state" || data.type === "state_update") {
            // The server only includes the graph when its congestion changes,
            // so a missing graph field means "keep the current one".
            if (data.graph) setGraph(data.graph);
            if (data.fleet?.agvs) setFleet(data.fleet.agvs);
            if (typeof data.fleet?.battery_threshold === "number") setBatteryThreshold(data.fleet.battery_threshold);
            if (data.fleet?.inventory) setInventory(data.fleet.inventory);
            if (data.fleet?.container_flow) setContainerFlow(data.fleet.container_flow);
            if (data.fleet?.container_state) {
              setContainerState(data.fleet.container_state);
              setInventory(data.fleet.container_state.stock ?? {});
            }
            if (data.tasks) {
              const prev = useStore.getState().tasks;
              setTasks({
                pending: data.tasks.pending ?? prev.pending,
                active: data.tasks.active ?? prev.active,
                completed: data.tasks.completed ?? prev.completed,
              });
            }
            if (data.kpis) setKpis(data.kpis as LiveKpis);
            if (typeof data.sim_time === "number") setSimTime(data.sim_time);
            if (data.container_counts) setContainerCounts(data.container_counts as Record<string, number>);
            if (data.spec) applySpec(data.spec as ScenarioSpec);
            if (data.events) setEvents(data.events);
          }
        } catch {
          // ignore parse errors
        }
      };

      ws.onclose = (event) => {
        // Ignore stale sockets: cleanup() closes us after nulling wsRef, and
        // without this guard every close would re-arm a reconnect timer.
        if (wsRef.current !== ws) return;
        wsRef.current = null;
        if (event.code === 4401) {
          // Token expired/invalid — sign out instead of retrying forever.
          console.warn("[HarborFlow] WebSocket rejected (4401) — logging out");
          useAuth.getState().logout();
          return;
        }
        console.log("[HarborFlow] WebSocket disconnected, reconnecting in 2s...");
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(connect, 2000);
      };
    };

    connect();

    return () => {
      // Mark this socket stale first so its onclose won't re-arm a timer,
      // then actually close it.
      const ws = wsRef.current;
      wsRef.current = null;
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = null;
      ws?.close();
    };
  }, []);

  return wsRef;
}
