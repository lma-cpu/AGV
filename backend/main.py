"""HarborFlow — AGV Fleet Management System (FastAPI backend)."""

from __future__ import annotations

import asyncio
import csv
import gzip
import io
import json
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

load_dotenv()

from .simulation import Simulation
from .ai_assistant import AIAssistant
from .scenarios import (
    ScenarioSpec,
    ScenarioStore,
    ScenarioPlanner,
    get_recording,
    spec_to_config,
    validate_spec,
)
from .tasks import TaskPriority


# ---------------------------------------------------------------------------
# Global state
# ---------------------------------------------------------------------------
simulation = Simulation()
ai = AIAssistant()
scenario_store = ScenarioStore(Path(__file__).parent / "scenario_data" / "scenarios.db")
planner = ScenarioPlanner(scenario_store, live_sim=simulation)
ai.planner = planner
connected_clients: set[WebSocket] = set()
simulation_running = False
simulation_speed = 1.0
# The ScenarioSpec dict currently driving the live simulation (None until the
# user applies a scenario from the Simulation page).
active_spec: dict | None = None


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
    return simulation.get_fleet_state()


def get_sim_state() -> dict:
    return {
        "kpis": simulation.kpis(),
        "sim_time": round(simulation.sim_time, 1),
        "spec": active_spec,
        "speed": simulation_speed,
    }


# ---------------------------------------------------------------------------
# Simulation loop
# ---------------------------------------------------------------------------
async def simulation_loop() -> None:
    global simulation_running
    simulation_running = True
    tick_count = 0
    while simulation_running:
        try:
            simulation.tick(dt=0.1 * simulation_speed)

            # Broadcast state
            await broadcast({
                "type": "state_update",
                "fleet": get_fleet_state(),
                "graph": simulation.graph.to_dict(),
                "events": simulation.event_log[-20:],
                "tasks": simulation.task_mgr.to_dict(),
                "kpis": simulation.kpis(),
                "sim_time": round(simulation.sim_time, 1),
                "spec": active_spec,
            })
            tick_count += 1
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            # A single bad tick must never silently freeze the fleet: log it,
            # surface it as an event and keep simulating on the next tick.
            print(f"simulation tick error: {exc!r}", flush=True)
            simulation.log_event("simulation_error", f"Simulation tick failed: {exc!r}", "error")
            await asyncio.sleep(0.1)
            continue

        await asyncio.sleep(0.1)


# ---------------------------------------------------------------------------
# FastAPI app
# ---------------------------------------------------------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    simulation.start()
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
    return simulation.graph.to_dict()


@app.get("/api/fleet")
def get_fleet():
    return {"agvs": [a.to_dict() for a in simulation.fleet.get_all_agvs()]}


@app.get("/api/tasks")
def get_tasks():
    return simulation.task_mgr.to_dict()


@app.post("/api/tasks")
def create_task(body: dict):
    pickup = body.get("pickup_node", "M-0")
    dropoff = body.get("dropoff_node", "S-9")
    priority = TaskPriority(body.get("priority", "normal"))
    task = simulation.task_mgr.create_task(pickup, dropoff, priority)
    simulation.log_event("task_created", f"New task {task.id}: {pickup} → {dropoff}", "info")
    return task.to_dict()


@app.post("/api/tasks/{task_id}/assign")
def assign_task(task_id: str, body: dict):
    agv_id = body.get("agv_id", "")
    if simulation.fleet.get_agv(agv_id) is None:
        return {"error": "AGV not found"}

    task = simulation.task_mgr.get_task(task_id)
    if task is None:
        return {"error": "Task not found"}

    result = simulation.assign_task_to_agv(task_id, agv_id, "assigned")
    if not result:
        return {"error": "No path found"}
    return result


@app.post("/api/agv/{agv_id}/replan")
def replan_agv(agv_id: str, body: dict = {}):
    agv = simulation.fleet.get_agv(agv_id)
    if agv is None:
        return {"error": "AGV not found"}

    force_charge = body.get("force_charge", False) if body else False
    if force_charge:
        best = simulation.fleet.route_to_charge(agv_id)
        if best and best.path:
            simulation.log_event("reroute", f"{agv_id} rerouted to charger {agv.charge_target}", "info", agv_id)
            return {"path": best.path, "cost": best.cost, "nodes_expanded": best.nodes_expanded}
        return {"error": "No path to charger"}

    if agv.current_task_id:
        result = simulation.fleet.replan(agv_id)
        if result:
            simulation.log_event("reroute", f"{agv_id} rerouted ({result.nodes_expanded} nodes explored)", "info", agv_id)
            return {"path": result.path, "cost": result.cost, "nodes_expanded": result.nodes_expanded}
    return {"error": "Nothing to replan"}


@app.get("/api/events")
def get_events(limit: int = 50):
    return {"events": simulation.event_log[-limit:]}


def _path_result(result) -> dict:
    return {
        "path": result.path,
        "cost": result.cost,
        "nodes_expanded": result.nodes_expanded,
        "planning_time_ms": result.planning_time_ms,
        "algorithm": result.algorithm,
        "steps": [{"node": s.node, "phase": s.phase, "g_cost": s.g_cost, "f_cost": s.f_cost} for s in result.steps],
    }


@app.get("/api/path/astar")
def find_path_astar(start: str, goal: str):
    return _path_result(simulation.graph.astar(start, goal))


@app.get("/api/path/dijkstra")
def find_path_dijkstra(start: str, goal: str):
    return _path_result(simulation.graph.dijkstra(start, goal))


@app.get("/api/ai/health")
async def ai_health():
    return {"provider": ai._get_provider_name(), "online": await ai.health()}


@app.post("/api/ai/chat")
async def ai_chat(body: dict):
    message = body.get("message", "")
    fleet_state = get_fleet_state()
    reply = await ai.chat(message, fleet_state)
    return {"reply": reply}


@app.get("/api/settings")
def get_settings():
    return {
        "battery_threshold": simulation.anomaly_detector.low_battery_threshold,
        "stuck_threshold_s": simulation.anomaly_detector.stuck_threshold_s,
        "simulation_speed": simulation_speed,
    }


@app.put("/api/settings")
def update_settings(body: dict):
    global simulation_speed
    if "battery_threshold" in body:
        simulation.anomaly_detector.low_battery_threshold = body["battery_threshold"]
        simulation.fleet.charge_return_threshold = body["battery_threshold"]
    if "stuck_threshold_s" in body:
        simulation.anomaly_detector.stuck_threshold_s = body["stuck_threshold_s"]
    if "simulation_speed" in body:
        simulation_speed = max(0.25, min(5.0, float(body["simulation_speed"])))
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Live simulation control (drives the whole app)
# ---------------------------------------------------------------------------
@app.get("/api/sim/state")
def get_live_sim_state():
    return get_sim_state()


@app.post("/api/sim/configure")
def configure_live_sim(body: dict):
    """Rebuild the live simulation from a what-if spec.

    The whole app — 3D/2D maps, fleet, tasks, KPIs, reports — is fed by this one
    instance, so reconfigure it and every view follows automatically.
    """
    global simulation, active_spec
    spec_dict = body.get("spec") if isinstance(body.get("spec"), dict) else body
    try:
        spec = ScenarioSpec.model_validate(spec_dict)
    except Exception as exc:
        return {"error": f"Invalid spec: {exc}"}
    errors = validate_spec(spec)
    if errors:
        return {"error": "; ".join(errors)}

    new_sim = Simulation(spec_to_config(spec))
    new_sim.start()
    simulation = new_sim
    active_spec = spec.model_dump()
    planner.live = simulation
    return {"status": "ok", "spec": active_spec, "kpis": simulation.kpis()}


@app.get("/api/sim/kpis")
def get_live_kpis():
    return simulation.kpis()


# ---------------------------------------------------------------------------
# What-if scenario planner
# ---------------------------------------------------------------------------
@app.post("/api/scenarios")
def create_scenario(body: dict):
    spec_dict = body.get("spec") if isinstance(body.get("spec"), dict) else body
    try:
        spec = ScenarioSpec.model_validate(spec_dict)
    except Exception as exc:
        return {"error": f"Invalid spec: {exc}"}
    errors = validate_spec(spec)
    if errors:
        return {"error": "; ".join(errors)}
    sid = planner.create(spec)
    return {"id": sid, "name": spec.name}


@app.get("/api/scenarios")
def list_scenarios():
    return {"scenarios": planner.list()}


@app.post("/api/scenarios/sweep")
async def sweep_scenarios(body: dict):
    """Vary one parameter across values on a base spec, run all, compare."""
    base = body.get("base")
    param = body.get("param", "")
    values = body.get("values", [])
    if not isinstance(base, dict) or not values or param not in ScenarioSpec.model_fields:
        return {"error": "sweep requires a base spec, a known param, and values"}
    try:
        result = await asyncio.to_thread(planner.sweep, base, param, values)
    except Exception as exc:
        return {"error": f"{type(exc).__name__}: {exc}"}
    return result


@app.post("/api/scenarios/compare")
async def compare_scenarios(body: dict):
    """Run stored scenarios fresh and return a comparison table."""
    ids = body.get("scenario_ids", [])
    if not ids:
        return {"error": "scenario_ids is required"}
    try:
        return await asyncio.to_thread(planner.compare, ids)
    except Exception as exc:
        return {"error": f"{type(exc).__name__}: {exc}"}


@app.post("/api/scenarios/{sid}/run")
async def run_scenario(sid: str):
    try:
        result = await asyncio.to_thread(planner.run_scenario, sid)
    except KeyError:
        return {"error": "Scenario not found"}
    except Exception as exc:
        return {"error": f"{type(exc).__name__}: {exc}"}
    return result


@app.get("/api/scenarios/{sid}")
def get_scenario(sid: str):
    spec = scenario_store.get_spec(sid)
    if spec is None:
        return {"error": "Scenario not found"}
    result = planner.get_result(sid)
    return {"id": sid, "name": spec.name, "spec": spec.model_dump(), "latest": result}


@app.delete("/api/scenarios/{sid}")
def delete_scenario(sid: str):
    ok = planner.delete(sid)
    return {"deleted": ok}


@app.get("/api/scenarios/{sid}/result")
def get_scenario_result(sid: str):
    result = planner.get_result(sid)
    if result is None:
        return {"error": "No result yet — run the scenario first"}
    return result


@app.get("/api/scenarios/replay/{recording_id}")
def get_scenario_recording(recording_id: str):
    """Latest thin recording for a scenario, gzip'd on the wire (browser inflates)."""
    recording = get_recording(recording_id)
    if recording is None:
        return {"error": "Recording not found"}
    return Response(
        content=gzip.compress(json.dumps(recording).encode("utf-8"), mtime=0),
        media_type="application/json",
        headers={"Content-Encoding": "gzip"},
    )


@app.get("/api/scenarios/{sid}/export")
def export_scenario(sid: str):
    result = planner.get_result(sid)
    if result is None:
        return {"error": "No result yet — run the scenario first"}

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([f"Scenario: {result['name']}"])
    writer.writerow(["engine", result.get("engine_version", "")])
    writer.writerow(["termination", result["runs"][0]["termination_reason"]])
    writer.writerow(["sim_seconds", result["runs"][0]["sim_seconds"]])
    writer.writerow([])
    writer.writerow(["KPI", "mean", "p95", "min", "max", "std"])
    for key, agg in result["aggregated"].items():
        writer.writerow([key, agg["mean"], agg["p95"], agg["min"], agg["max"], agg["std"]])
    writer.writerow([])
    writer.writerow(["t", "completed", "pending", "active", "en_route", "charging", "disabled", "idle", "avg_battery", "max_queue"])
    for pt in result["timeline"]:
        writer.writerow([pt[k] for k in ("t", "completed", "pending", "active", "en_route", "charging", "disabled", "idle", "avg_battery", "max_queue")])

    content = buf.getvalue()
    return {
        "filename": f"{sid}-{result['name'].replace(' ', '-')}.csv",
        "content": content,
    }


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
            "graph": simulation.graph.to_dict(),
            "events": simulation.event_log[-50:],
            "tasks": simulation.task_mgr.to_dict(),
            "kpis": simulation.kpis(),
            "sim_time": round(simulation.sim_time, 1),
            "spec": active_spec,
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
