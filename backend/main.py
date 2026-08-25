"""HarborFlow — AGV Fleet Management System (FastAPI backend)."""

from __future__ import annotations

import asyncio
import csv
import gzip
import io
import json
import os
from contextlib import asynccontextmanager
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

load_dotenv()

from .auth import AUTH_REQUIRED, ADMIN_USER, create_token, verify_password, verify_token
from .simulation import Simulation
from .ai_assistant import AIAssistant
from .scenarios import (
    ENGINE_VERSION,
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
# Signature of the last graph payload broadcast; the graph is static except for
# congestion counts, so it is only re-sent when those change.
_last_graph_sig: tuple | None = None
_last_completed_len: int = 0
_last_spec_sent: dict | None = None


def graph_signature(graph: dict) -> tuple:
    return tuple((e["n1"], e["n2"], e["congestion"]) for e in graph.get("edges", []))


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
        "engine_version": ENGINE_VERSION,
    }


# ---------------------------------------------------------------------------
# Simulation loop
# ---------------------------------------------------------------------------
async def simulation_loop() -> None:
    global simulation_running, _last_graph_sig, _last_completed_len, _last_spec_sent
    simulation_running = True
    tick_count = 0
    while simulation_running:
        try:
            simulation.tick(dt=0.1 * simulation_speed)

            # Broadcast state. The graph is only included when its congestion
            # signature changes — it is otherwise static and resending it at
            # 10 Hz churns every client for nothing.
            graph = simulation.graph.to_dict()
            sig = graph_signature(graph)
            include_graph = sig != _last_graph_sig
            if include_graph:
                _last_graph_sig = sig

            payload: dict = {
                "type": "state_update",
                "fleet": get_fleet_state(),
                "events": list(simulation.event_log)[-20:],
                "kpis": simulation.kpis(),
                "sim_time": round(simulation.sim_time, 1),
            }

            # Tasks: send pending + active every tick; completed list only
            # when it changes (it only grows) so long-running sims don't
            # bloat every 10 Hz message with thousands of entries.
            tm = simulation.task_mgr
            tasks: dict = {
                "pending": [t.to_dict() for t in tm.pending_tasks()],
                "active": [t.to_dict() for t in tm.active_tasks()],
            }
            completed = tm.completed_tasks()
            if len(completed) != _last_completed_len:
                tasks["completed"] = [t.to_dict() for t in completed]
                _last_completed_len = len(completed)
            payload["tasks"] = tasks

            # Spec: only when the scenario changes.
            if active_spec is not _last_spec_sent:
                payload["spec"] = active_spec
                _last_spec_sent = active_spec

            if include_graph:
                payload["graph"] = graph
            await broadcast(payload)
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

_cors_raw = os.getenv("CORS_ORIGINS", "").strip()
_cors_origins: list[str] = [o.strip() for o in _cors_raw.split(",") if o.strip()] if _cors_raw else ["*"]

# ---------------------------------------------------------------------------
# Rate limiting (login brute-force protection)
# ---------------------------------------------------------------------------
import time as _time

_login_attempts: dict[str, list[float]] = {}
_LOGIN_WINDOW = 300  # 5 minutes
_LOGIN_MAX = 10      # max attempts per window


def _check_login_rate_limit(ip: str) -> bool:
    """Returns True if the request is allowed, False if rate-limited."""
    now = _time.time()
    attempts = _login_attempts.setdefault(ip, [])
    # Prune old entries
    attempts[:] = [t for t in attempts if now - t < _LOGIN_WINDOW]
    if len(attempts) >= _LOGIN_MAX:
        return False
    attempts.append(now)
    return True

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    # Auth uses Bearer headers, not cookies — credentials mode is neither
    # needed nor spec-compatible with a wildcard origin.
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ---------------------------------------------------------------------------
# Auth
# ---------------------------------------------------------------------------
# Paths reachable without a token. The docs UI and the two auth bootstrap
# routes are always public; everything else (REST + /ws) requires a token when
# AUTH_REQUIRED is on.
PUBLIC_PATHS = {
    "/",
    "/favicon.svg",
    "/icons.svg",
    "/api/auth/status",
    "/api/auth/login",
    "/api/health",
}


@app.middleware("http")
async def require_auth_middleware(request: Request, call_next):
    path = request.url.path
    public = (
        path in PUBLIC_PATHS
        or path.startswith("/assets")
        or path.startswith("/docs")
        or path.startswith("/redoc")
        or path.startswith("/openapi.json")
    )
    if AUTH_REQUIRED and not public:
        header = request.headers.get("authorization", "")
        token = header[7:] if header.lower().startswith("bearer ") else ""
        payload = verify_token(token)
        if payload is None:
            return JSONResponse({"error": "Unauthorized"}, status_code=401)
        request.state.auth_user = payload
    return await call_next(request)


@app.get("/api/auth/status")
def auth_status():
    return {"required": AUTH_REQUIRED, "user": ADMIN_USER if AUTH_REQUIRED else None}


@app.post("/api/auth/login")
def auth_login(body: dict, request: Request):
    if not AUTH_REQUIRED:
        return {"token": create_token(), "user": ADMIN_USER, "role": "admin"}
    client_ip = request.client.host if request.client else "unknown"
    if not _check_login_rate_limit(client_ip):
        return JSONResponse({"error": "Too many attempts. Try again later."}, status_code=429)
    if body.get("username") != ADMIN_USER or not verify_password(body.get("password", "")):
        return JSONResponse({"error": "Invalid credentials"}, status_code=401)
    return {"token": create_token(ADMIN_USER), "user": ADMIN_USER, "role": "admin"}


@app.get("/api/auth/me")
def auth_me(request: Request):
    payload = getattr(request.state, "auth_user", None)
    user = payload["sub"] if payload else ADMIN_USER
    role = payload["role"] if payload else "admin"
    return {"user": user, "role": role}


@app.post("/api/auth/logout")
def auth_logout():
    return {"status": "ok"}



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
    pickup = body.get("pickup_node")
    dropoff = body.get("dropoff_node")
    if not pickup or not dropoff:
        return JSONResponse({"error": "pickup_node and dropoff_node are required"}, status_code=400)
    if pickup not in simulation.graph.nodes:
        return JSONResponse({"error": f"Unknown pickup node: {pickup}"}, status_code=400)
    if dropoff not in simulation.graph.nodes:
        return JSONResponse({"error": f"Unknown dropoff node: {dropoff}"}, status_code=400)
    try:
        priority = TaskPriority(body.get("priority", "normal"))
    except ValueError:
        return JSONResponse({"error": f"Invalid priority: {body.get('priority')}"}, status_code=400)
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
def replan_agv(agv_id: str, body: dict | None = None):
    agv = simulation.fleet.get_agv(agv_id)
    if agv is None:
        return JSONResponse({"error": "AGV not found"}, status_code=404)

    force_charge = bool(body.get("force_charge", False)) if isinstance(body, dict) else False
    if force_charge:
        # Reassign any active task so it isn't phantom-completed after
        # the AGV finishes charging.
        if agv.current_task_id:
            task_id = agv.current_task_id
            agv.current_task_id = None
            simulation.handle_low_battery_reassignment(task_id, agv_id)
        best = simulation.fleet.route_to_charge(agv_id)
        if best and best.path:
            simulation.log_event("reroute", f"{agv_id} rerouted to charger {agv.charge_target}", "info", agv_id)
            return {"path": best.path, "cost": best.cost, "nodes_expanded": best.nodes_expanded}
        return JSONResponse({"error": "No path to charger"}, status_code=409)

    if agv.current_task_id:
        task = simulation.task_mgr.get_task(agv.current_task_id)
        pickup = None
        if task is not None:
            remaining = agv.path[min(agv.path_index, len(agv.path) - 1):]
            pickup = task.pickup_node if task.pickup_node in remaining[1:] else None
        result = simulation.fleet.replan(agv_id, pickup_node=pickup)
        if result:
            simulation.log_event("reroute", f"{agv_id} rerouted ({result.nodes_expanded} nodes explored)", "info", agv_id)
            return {"path": result.path, "cost": result.cost, "nodes_expanded": result.nodes_expanded}
    return JSONResponse({"error": "Nothing to replan"}, status_code=409)


@app.get("/api/events")
def get_events(limit: int = 50, kind: str = ""):
    # kind=exceptions serves the dedicated long exception log (severity != info)
    # so full-run reports survive the 500-event info ring buffer.
    if kind == "exceptions":
        limit = max(0, min(limit, 2000))
        return {"events": list(simulation.exception_log)[-limit:] if limit else []}
    limit = max(0, min(limit, 500))
    return {"events": list(simulation.event_log)[-limit:] if limit else []}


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
    if start not in simulation.graph.nodes or goal not in simulation.graph.nodes:
        return JSONResponse({"error": "Unknown start or goal node"}, status_code=400)
    return _path_result(simulation.graph.astar(start, goal))


@app.get("/api/path/dijkstra")
def find_path_dijkstra(start: str, goal: str):
    if start not in simulation.graph.nodes or goal not in simulation.graph.nodes:
        return JSONResponse({"error": "Unknown start or goal node"}, status_code=400)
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


@app.get("/api/prolog/status")
def prolog_status():
    """Prolog dispatch status: availability, active policy, and the rule
    chain behind the most recent assignments (the 'why' behind dispatch)."""
    from .prolog import prolog_available

    last = getattr(simulation, "_prolog_last", None)
    return {
        "available": prolog_available(),
        "assignment_policy": simulation.assignment_policy,
        "last_dispatch": last,
    }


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
    try:
        if "battery_threshold" in body:
            threshold = max(0.0, min(100.0, float(body["battery_threshold"])))
            simulation.anomaly_detector.low_battery_threshold = threshold
            simulation.fleet.charge_return_threshold = threshold
        if "stuck_threshold_s" in body:
            stuck = max(0.0, float(body["stuck_threshold_s"]))
            simulation.anomaly_detector.stuck_threshold_s = stuck
        if "simulation_speed" in body:
            # 0 is allowed — it's how the UI's global pause button freezes the
            # tick loop (dt * 0 = no advancement). Everything else clamps to 0.25–5.
            simulation_speed = max(0.0, min(5.0, float(body["simulation_speed"])))
    except (TypeError, ValueError) as exc:
        return JSONResponse({"error": f"Invalid settings value: {exc}"}, status_code=400)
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
    if not isinstance(body, dict):
        return JSONResponse({"error": "Request body must be a JSON object"}, status_code=400)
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
    # Carry runtime settings (Settings page) across the rebuild so they
    # survive a scenario being applied to the live sim.
    new_sim.anomaly_detector.low_battery_threshold = simulation.anomaly_detector.low_battery_threshold
    new_sim.anomaly_detector.stuck_threshold_s = simulation.anomaly_detector.stuck_threshold_s
    simulation = new_sim
    active_spec = spec.model_dump()
    planner.live = simulation
    global _last_completed_len, _last_spec_sent, _last_graph_sig
    _last_completed_len = 0
    _last_spec_sent = None
    _last_graph_sig = None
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
    if not result.get("runs"):
        return JSONResponse({"error": "Scenario has no completed runs"}, status_code=404)

    def _csv_safe(v: str) -> str:
        if v and v[0] in ("=", "+", "-", "@", "\t"):
            return "'" + v
        return v

    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([_csv_safe(f"Scenario: {result['name']}")])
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
    if AUTH_REQUIRED:
        token = ws.query_params.get("token", "")
        if verify_token(token) is None:
            # Accept first so the client actually receives the 4401 close
            # frame (closing before accept sends a bare handshake rejection).
            await ws.close(code=4401)
            return
    connected_clients.add(ws)
    try:
        # Send initial state
        await ws.send_text(json.dumps({
            "type": "initial_state",
            "fleet": get_fleet_state(),
            "graph": simulation.graph.to_dict(),
            "events": list(simulation.event_log)[-50:],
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


@app.get("/api/health")
def health():
    return {"status": "ok"}


# ---------------------------------------------------------------------------
# Static frontend (single-service deployment)
#
# In production the built React app (frontend/dist) is served from the same
# FastAPI process that hosts /api and /ws, so Railway runs one service. The
# SPA fallback returns index.html for any non-API route (the app uses
# client-side view switching, not real URL paths).
# ---------------------------------------------------------------------------
FRONTEND_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if FRONTEND_DIST.exists() and (FRONTEND_DIST / "assets").exists():
    from fastapi.responses import FileResponse
    from fastapi.staticfiles import StaticFiles

    app.mount("/assets", StaticFiles(directory=FRONTEND_DIST / "assets"), name="assets")

    # IMPORTANT: This catch-all MUST be registered last — FastAPI resolves
    # routes by registration order. Any route added after this line will be
    # shadowed by the {full_path:path} pattern.
    @app.get("/{full_path:path}", include_in_schema=False)
    def spa_fallback(full_path: str):
        # Never shadow API, WebSocket, docs, or the auth bootstrap routes.
        if (
            full_path.startswith("api/")
            or full_path == "api"
            or full_path.startswith("ws")
            or full_path.startswith("docs")
            or full_path.startswith("redoc")
            or full_path.startswith("openapi.json")
        ):
            return JSONResponse({"error": "Not Found"}, status_code=404)

        candidate = (FRONTEND_DIST / full_path).resolve()
        # Containment check: reject traversal like /../../backend/auth.py
        if full_path and candidate.is_file() and candidate.is_relative_to(FRONTEND_DIST.resolve()):
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST / "index.html")
