"""HarborFlow — AGV Fleet Management System (FastAPI backend)."""
 
from __future__ import annotations

import asyncio
import json
import time
import uuid
from contextlib import asynccontextmanager
from dataclasses import asdict
from typing import Optional

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from .graph import PortGraph
from .agv import FleetManager, AGVStatus
from .tasks import TaskManager, TaskPriority, TaskStatus
from .prolog_kb import PrologKB
from .ai_assistant import AIAssistant
from .alerts import AnomalyDetector


# ---------------------------------------------------------------------------
# Global state
# ---------------------------------------------------------------------------
graph = PortGraph()
fleet = FleetManager(graph)
task_mgr = TaskManager()
prolog = PrologKB()
ai = AIAssistant()
anomaly_detector = AnomalyDetector()
event_log: list[dict] = []
connected_clients: set[WebSocket] = set()
simulation_running = False
simulation_paused = False
simulation_speed = 1.0


def log_event(event_type: str, message: str, severity: str = "info", agv_id: str = "") -> dict:
    ev = {
        "id": str(uuid.uuid4())[:8],
        "type": event_type,
        "message": message,
        "severity": severity,
        "agv_id": agv_id,
        "timestamp": time.time(),
    }
    event_log.append(ev)
    if len(event_log) > 500:
        event_log.pop(0)
    return ev


async def broadcast(data: dict) -> None:
    text = json.dumps(data, default=str)
    stale: list[WebSocket] = []
    for ws in connected_clients:
        try:
            await ws.send_text(text)
        except Exception:
            stale.append(ws)
    for ws in stale:
        connected_clients.discard(ws)


def get_fleet_state() -> dict:
    agvs = [a.to_dict() for a in fleet.get_all_agvs()]
    return {
        "agvs": agvs,
        "active_tasks": len(task_mgr.active_tasks()),
        "pending_tasks": len(task_mgr.pending_tasks()),
        "recent_events": [e["message"] for e in event_log[-10:]],
    }


def assign_task_to_agv(task_id: str, agv_id: str, source: str) -> bool:
    task = task_mgr.get_task(task_id)
    agv = fleet.get_agv(agv_id)
    if task is None or agv is None:
        return False
    if not task_mgr.assign_task(task_id, agv_id):
        return False

    result = fleet.assign_task(agv_id, task_id, task.pickup_node, task.dropoff_node)
    if not result or not result.path:
        task_mgr.requeue_task(task_id)
        return False

    log_event("task_assigned", f"{agv_id} {source} {task_id}: {task.pickup_node} → {task.dropoff_node}", "info", agv_id)
    prolog.sync_agv_fact(agv.id, agv.battery, agv.status.value, agv.current_node)
    prolog.sync_task_fact(task.id, task.pickup_node, task.dropoff_node, task.priority.value)
    return True


def auto_assign_pending_tasks() -> None:
    pending_tasks = task_mgr.pending_tasks()
    idle_agvs = fleet.idle_agvs()
    for task in pending_tasks:
        assigned = False
        for agv in idle_agvs:
            if assign_task_to_agv(task.id, agv.id, "auto-assigned"):
                idle_agvs = [idle for idle in idle_agvs if idle.id != agv.id]
                assigned = True
                break
        if not assigned:
            break


def handle_low_battery_reassignment(task_id: str, low_battery_agv_id: str) -> None:
    task = task_mgr.get_task(task_id)
    if task is None:
        return

    if not task_mgr.requeue_task(task_id):
        return

    for agv in fleet.idle_agvs():
        if agv.id == low_battery_agv_id:
            continue
        if assign_task_to_agv(task_id, agv.id, "reassigned"):
            log_event(
                "task_reassigned",
                f"{task_id} reassigned from {low_battery_agv_id} to {agv.id} due to low battery",
                "warning",
                agv.id,
            )
            return

    log_event(
        "task_reassignment_pending",
        f"{task_id} paused from {low_battery_agv_id}: no available AGV for reassignment",
        "warning",
        low_battery_agv_id,
    )


# ---------------------------------------------------------------------------
# Seed initial tasks
# ---------------------------------------------------------------------------
def seed_initial_tasks() -> None:
    pickups = ["QC-1", "QC-2", "QC-3", "Gate"]
    dropoffs = ["a-entry", "e-entry", "f-entry", "Warehouse"]
    for p, d in zip(pickups, dropoffs):
        task_mgr.create_task(p, d)

    auto_assign_pending_tasks()


# ---------------------------------------------------------------------------
# Simulation loop
# ---------------------------------------------------------------------------
async def simulation_loop() -> None:
    global simulation_running, simulation_paused
    simulation_running = True
    tick_count = 0
    while simulation_running:
        if simulation_paused:
            await asyncio.sleep(0.1)
            continue

        events = fleet.tick(dt=0.1 * simulation_speed)
        for ev in events:
            log_event(ev["type"], ev["message"], ev["severity"], ev.get("agv_id", ""))
            if ev["type"] == "task_paused_low_battery" and ev.get("task_id") and ev.get("agv_id"):
                handle_low_battery_reassignment(ev["task_id"], ev["agv_id"])

        # Task completion + auto-assignment
        tick_count += 1
        if tick_count % 20 == 0:
            for task in task_mgr.active_tasks():
                if task.assigned_agv:
                    agv = fleet.get_agv(task.assigned_agv)
                    if agv and agv.status == AGVStatus.IDLE and not agv.path:
                        task_mgr.complete_task(task.id)
                        log_event("task_completed", f"{task.id} completed by {agv.id}", "info", agv.id)

            # Auto-assign pending tasks
            auto_assign_pending_tasks()

        # Sync Prolog every 2 seconds
        if tick_count % 20 == 0:
            for agv in fleet.get_all_agvs():
                prolog.sync_agv_fact(agv.id, agv.battery, agv.status.value, agv.current_node)

        # Anomaly detection every 5 seconds
        if tick_count % 50 == 0:
            agvs_data = [a.to_dict() for a in fleet.get_all_agvs()]
            anomalies = anomaly_detector.check(agvs_data, event_log[-20:])
            if anomalies:
                for a in anomalies:
                    log_event(a.type, a.message, a.severity, a.agv_id or "")

        # Broadcast state
        await broadcast({
            "type": "state_update",
            "fleet": get_fleet_state(),
            "graph": graph.to_dict(),
            "events": event_log[-20:],
            "tasks": task_mgr.to_dict(),
        })

        await asyncio.sleep(0.1)


# ---------------------------------------------------------------------------
# FastAPI app
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    seed_initial_tasks()
    task = asyncio.create_task(simulation_loop())
    yield
    global simulation_running
    simulation_running = False
    task.cancel()


app = FastAPI(title="HarborFlow", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


# ---------------------------------------------------------------------------
# REST endpoints
# ---------------------------------------------------------------------------
@app.get("/api/graph")
def get_graph():
    return graph.to_dict()


@app.get("/api/fleet")
def get_fleet():
    return {"agvs": [a.to_dict() for a in fleet.get_all_agvs()]}


@app.get("/api/fleet/{agv_id}")
def get_agv(agv_id: str):
    agv = fleet.get_agv(agv_id)
    if agv is None:
        return {"error": "AGV not found"}
    return agv.to_dict()


@app.get("/api/battery")
def get_battery_status():
    return {
        "agvs": [
            {
                "id": agv.id,
                "battery_level": round(agv.battery, 1),
                "charging_state": agv.charging_state(),
                "charging_station_destination": agv.charge_target or "",
                "status": agv.status.value,
                "current_task_id": agv.current_task_id,
            }
            for agv in fleet.get_all_agvs()
        ]
    }


@app.get("/api/battery/{agv_id}")
def get_agv_battery_status(agv_id: str):
    agv = fleet.get_agv(agv_id)
    if agv is None:
        return {"error": "AGV not found"}
    return {
        "id": agv.id,
        "battery_level": round(agv.battery, 1),
        "charging_state": agv.charging_state(),
        "charging_station_destination": agv.charge_target or "",
        "status": agv.status.value,
        "current_task_id": agv.current_task_id,
    }


@app.get("/api/charging-stations")
def get_charging_stations():
    charging_stations = []
    agvs = fleet.get_all_agvs()
    for station_id in fleet.charging_stations():
        station = graph.nodes.get(station_id)
        if station is None:
            continue
        queue = [
            agv.id
            for agv in agvs
            if agv.charge_target == station_id
            or (agv.status == AGVStatus.CHARGING and agv.current_node == station_id)
        ]
        charging_stations.append(
            {
                "id": station_id,
                "x": station.x,
                "y": station.y,
                "queue": queue,
                "queue_length": len(queue),
            }
        )
    return {"stations": charging_stations}


@app.get("/api/tasks")
def get_tasks():
    return task_mgr.to_dict()


@app.post("/api/tasks")
def create_task(body: dict):
    pickup = body.get("pickup_node", "M-0")
    dropoff = body.get("dropoff_node", "S-9")
    priority = TaskPriority(body.get("priority", "normal"))
    task = task_mgr.create_task(pickup, dropoff, priority)
    log_event("task_created", f"New task {task.id}: {pickup} → {dropoff}", "info")
    return task.to_dict()


@app.post("/api/tasks/{task_id}/assign")
def assign_task(task_id: str, body: dict):
    agv_id = body.get("agv_id", "")
    agv = fleet.get_agv(agv_id)
    if agv is None:
        return {"error": "AGV not found"}

    task = task_mgr.get_task(task_id)
    if task is None:
        return {"error": "Task not found"}

    task_mgr.assign_task(task_id, agv_id)
    result = fleet.assign_task(agv_id, task_id, task.pickup_node, task.dropoff_node)

    if result and result.path:
        log_event("task_assigned", f"{agv_id} assigned {task_id}", "info", agv_id)
        return {
            "task": task.to_dict(),
            "path": result.path,
            "cost": result.cost,
            "nodes_expanded": result.nodes_expanded,
            "planning_time_ms": result.planning_time_ms,
        }
    return {"error": "No path found"}


@app.post("/api/agv/{agv_id}/replan")
def replan_agv(agv_id: str, body: dict = {}):
    agv = fleet.get_agv(agv_id)
    if agv is None:
        return {"error": "AGV not found"}

    force_charge = body.get("force_charge", False) if body else False
    if force_charge:
        best = fleet.route_to_charge(agv_id)
        if best and best.path:
            log_event("reroute", f"{agv_id} rerouted to charger {agv.charge_target}", "info", agv_id)
            return {"path": best.path, "cost": best.cost, "nodes_expanded": best.nodes_expanded}
        return {"error": "No path to charger"}

    if agv.current_task_id:
        result = fleet.replan(agv_id, agv.current_task_id)
        if result:
            log_event("reroute", f"{agv_id} rerouted ({result.nodes_expanded} nodes explored)", "info", agv_id)
            return {"path": result.path, "cost": result.cost, "nodes_expanded": result.nodes_expanded}
    return {"error": "Nothing to replan"}


@app.get("/api/path/astar")
def find_path_astar(start: str, goal: str):
    result = graph.astar(start, goal)
    return {
        "path": result.path,
        "cost": result.cost,
        "nodes_expanded": result.nodes_expanded,
        "planning_time_ms": result.planning_time_ms,
        "algorithm": result.algorithm,
        "steps": [{"node": s.node, "phase": s.phase, "g_cost": s.g_cost, "f_cost": s.f_cost} for s in result.steps],
    }


@app.get("/api/path/dijkstra")
def find_path_dijkstra(start: str, goal: str):
    result = graph.dijkstra(start, goal)
    return {
        "path": result.path,
        "cost": result.cost,
        "nodes_expanded": result.nodes_expanded,
        "planning_time_ms": result.planning_time_ms,
        "algorithm": result.algorithm,
        "steps": [{"node": s.node, "phase": s.phase, "g_cost": s.g_cost, "f_cost": s.f_cost} for s in result.steps],
    }


@app.get("/api/events")
def get_events(limit: int = 50):
    return {"events": event_log[-limit:]}


@app.get("/api/prolog/explain/{agv_id}")
def explain_agv(agv_id: str, context: str = "eligibility"):
    explanation = prolog.explain_decision(agv_id, context)
    return {"agv_id": agv_id, "context": context, "explanation": explanation}


@app.post("/api/ai/chat")
async def ai_chat(body: dict):
    message = body.get("message", "")
    fleet_state = get_fleet_state()
    reply = await ai.chat(message, fleet_state)
    return {"reply": reply}


@app.get("/api/settings")
def get_settings():
    return {
        "ollama_url": ai.ollama_url,
        "ollama_model": ai.model,
        "battery_threshold": anomaly_detector.low_battery_threshold,
        "stuck_threshold_s": anomaly_detector.stuck_threshold_s,
        "simulation_speed": 1.0,
    }


@app.put("/api/settings")
def update_settings(body: dict):
    if "ollama_url" in body:
        ai.ollama_url = body["ollama_url"]
    if "ollama_model" in body:
        ai.model = body["ollama_model"]
    if "battery_threshold" in body:
        anomaly_detector.low_battery_threshold = body["battery_threshold"]
    if "stuck_threshold_s" in body:
        anomaly_detector.stuck_threshold_s = body["stuck_threshold_s"]
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Simulation control
# ---------------------------------------------------------------------------
@app.get("/api/simulation")
def get_simulation_status():
    return {
        "running": simulation_running,
        "paused": simulation_paused,
        "speed": simulation_speed,
        "fleet_size": len(fleet.get_all_agvs()),
        "active_tasks": len(task_mgr.active_tasks()),
        "pending_tasks": len(task_mgr.pending_tasks()),
    }


@app.post("/api/simulation/pause")
def pause_simulation():
    global simulation_paused
    simulation_paused = True
    log_event("simulation", "Simulation paused", "info")
    return {"status": "paused"}


@app.post("/api/simulation/resume")
def resume_simulation():
    global simulation_paused
    simulation_paused = False
    log_event("simulation", "Simulation resumed", "info")
    return {"status": "resumed"}


@app.post("/api/simulation/speed")
def set_simulation_speed(body: dict):
    global simulation_speed
    speed = float(body.get("speed", 1.0))
    simulation_speed = max(0.1, min(10.0, speed))
    log_event("simulation", f"Simulation speed set to {simulation_speed:.1f}x", "info")
    return {"speed": simulation_speed}


# ---------------------------------------------------------------------------
# WebSocket
# ---------------------------------------------------------------------------
@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    await ws.accept()
    connected_clients.add(ws)
    try:
        # Send initial state
        await ws.send_text(json.dumps({
            "type": "initial_state",
            "fleet": get_fleet_state(),
            "graph": graph.to_dict(),
            "events": event_log[-50:],
            "tasks": task_mgr.to_dict(),
        }, default=str))
        while True:
            data = await ws.receive_text()
            msg = json.loads(data)
            if msg.get("type") == "ping":
                await ws.send_text(json.dumps({"type": "pong"}))
    except WebSocketDisconnect:
        connected_clients.discard(ws)
    except Exception:
        connected_clients.discard(ws)
