"""What-if scenario planner.

A scenario is a fully-parameterized headless simulation run. The runner executes
isolated, deterministic `Simulation` instances (seeded RNG + injected sim clock)
and reduces each run to a set of KPIs. Repetitions across seeds capture variance;
the aggregated result is what the comparison UI and the AI assistant consume.
"""

from __future__ import annotations

import gzip
import json
import re
import sqlite3
import statistics
import time
import uuid
from collections import OrderedDict
from dataclasses import dataclass
from pathlib import Path
from typing import Optional

from pydantic import BaseModel, ConfigDict, Field

from .graph import PortGraph
from .agv import AGVStatus
from .simulation import Simulation, SimConfig, percentile_sorted

ENGINE_VERSION = "1.0.0"

VALID_ALGORITHMS = ("astar", "dijkstra")
VALID_POLICIES = ("first_idle", "nearest", "highest_battery", "round_robin", "prolog")
VALID_TASK_MODES = ("list", "arrival")
TERMINATION_REASONS = ("all_completed", "time_cap", "stalled")
_RECORDING_ID_RE = re.compile(r"^[a-f0-9]{1,64}$")


class ScenarioSpec(BaseModel):
    """A single parameterization of a what-if run. All fields are plan knobs."""

    # validate_assignment so sweep()/setattr() re-validates bounds and types
    model_config = ConfigDict(extra="forbid", validate_assignment=True)

    name: str = "Untitled scenario"
    fleet_size: int = Field(default=12, ge=1, le=100)
    crane_count: int = Field(default=2, ge=0, le=50)
    battery_threshold: float = Field(default=35.0, ge=0, le=100)
    charge_rate: float = Field(default=8.0, ge=0.1, le=50)
    battery_drain_rate: float = Field(default=0.15, ge=0.01, le=5.0)
    agv_speed: float = Field(default=2.0, ge=0.5, le=8.0)
    algorithm: str = Field(default="astar", pattern="^(astar|dijkstra)$")
    assignment_policy: str = Field(default="prolog", pattern="^(first_idle|nearest|highest_battery|round_robin|prolog)$")
    congestion_sensitivity: float = Field(default=0.15, ge=0.0, le=1.0)
    reservation_margin_s: float = Field(default=6.0, ge=0.0, le=60.0)
    charging_stations: list[str] = Field(
        default_factory=lambda: ["Charge-1", "Charge-2", "Charge-3", "Charge-4"]
    )
    closed_edges: list[list[str]] = Field(default_factory=list)
    task_mode: str = Field(default="arrival", pattern="^(list|arrival)$")
    task_list: list[list[str]] = Field(default_factory=list)
    task_arrival_rate: float = Field(default=1.0, ge=0.0, le=30.0)
    task_count: int = Field(default=12, ge=0, le=500)
    seeds: int = Field(default=1, ge=1, le=10)
    sim_time_cap: float = Field(default=7200.0, ge=60.0, le=86400.0)
    warmup_s: float = Field(default=60.0, ge=0.0)
    stall_detect_s: float = Field(default=300.0, ge=10.0)
    timeline_step_s: float = Field(default=30.0, ge=5.0, le=600.0)
    record_interval_s: float = Field(default=0.5, ge=0.1, le=10.0)
    agv_cost_per_hour: float = Field(default=25.0, ge=0.0)
    energy_cost_per_battery_pct: float = Field(default=0.05, ge=0.0)
    container_seed: dict[str, int] | None = None
    workflow_mix: float = Field(default=1.0, ge=0.0, le=1.0)
    import_share: float = Field(default=0.7, ge=0.0, le=1.0)


def validate_spec(spec: ScenarioSpec) -> list[str]:
    """Return human-readable errors for an invalid spec, empty if valid."""
    errors: list[str] = []
    if spec.task_mode == "list" and not spec.task_list:
        errors.append("task_mode 'list' requires at least one task in task_list")
    if spec.task_mode == "arrival" and spec.task_arrival_rate <= 0:
        errors.append("task_mode 'arrival' requires task_arrival_rate > 0")

    g = PortGraph()
    for s in spec.charging_stations:
        node = g.nodes.get(s)
        if node is None or node.node_type != "charging":
            errors.append(f"unknown charging station: {s}")
    for pair in spec.closed_edges:
        if len(pair) != 2:
            errors.append(f"closed_edges entries must be [n1, n2], got {pair}")
            continue
        a, b = pair
        if (a, b) not in g.edges and (b, a) not in g.edges:
            errors.append(f"cannot close unknown edge: {a} - {b}")
    for pair in spec.task_list:
        if len(pair) != 2:
            errors.append(f"task_list entries must be [pickup, dropoff], got {pair}")
            continue
        p, d = pair
        if p not in g.nodes:
            errors.append(f"task_list pickup node does not exist: {p}")
        if d not in g.nodes:
            errors.append(f"task_list dropoff node does not exist: {d}")
    return errors


# ---------------------------------------------------------------------------
# Runner
# ---------------------------------------------------------------------------

def _to_pairs(spec: ScenarioSpec, key: str) -> list[tuple[str, str]]:
    return [(a, b) for a, b in getattr(spec, key)]


def spec_to_config(spec: ScenarioSpec) -> SimConfig:
    """Map a what-if spec onto an engine `SimConfig`.

    Shared by the headless runner and the live-simulation reconfiguration, so a
    scenario applied to the live app runs on exactly the same knobs the planner
    would use.
    """
    return SimConfig(
        fleet_size=spec.fleet_size,
        crane_count=spec.crane_count,
        battery_threshold=spec.battery_threshold,
        charge_rate=spec.charge_rate,
        battery_drain_rate=spec.battery_drain_rate,
        agv_speed=spec.agv_speed,
        search_algorithm=spec.algorithm,
        enabled_charging_stations=spec.charging_stations,
        reservation_margin_s=spec.reservation_margin_s,
        congestion_sensitivity=spec.congestion_sensitivity,
        closed_edges=_to_pairs(spec, "closed_edges"),
        assignment_policy=spec.assignment_policy,
        task_mode=spec.task_mode,
        task_list=_to_pairs(spec, "task_list"),
        task_arrival_rate=spec.task_arrival_rate,
        task_count=spec.task_count,
        stall_detect_s=spec.stall_detect_s,
        agv_cost_per_hour=spec.agv_cost_per_hour,
        energy_cost_per_battery_pct=spec.energy_cost_per_battery_pct,
        kpi_sample_interval_s=5.0,
        container_seed=spec.container_seed,
        workflow_mix=spec.workflow_mix,
        import_share=spec.import_share,
    )


@dataclass
class RunResult:
    seed: int
    termination_reason: str
    sim_seconds: float
    wall_time_ms: float
    kpis: dict
    timeline: list[dict]
    events: list[dict]
    frames: list[dict] | None = None
    graph: dict | None = None


def _sample(sim: Simulation, t: float) -> dict:
    agvs = [a for a in sim.fleet.get_all_agvs() if not a.is_crane]
    total = len(agvs) or 1
    en_route = sum(1 for a in agvs if a.status == AGVStatus.EN_ROUTE)
    charging = sum(1 for a in agvs if a.status == AGVStatus.CHARGING)
    disabled = sum(1 for a in agvs if a.status == AGVStatus.DISABLED)
    idle = sum(1 for a in agvs if a.status == AGVStatus.IDLE)
    avg_battery = sum(a.battery for a in agvs) / total
    usage: dict[str, int] = {}
    for a in agvs:
        if a.status == AGVStatus.EN_ROUTE and a.path:
            for n in a.path[max(0, a.path_index):]:
                usage[n] = usage.get(n, 0) + 1
    cnt = sim.counters()
    return {
        "t": round(t, 1),
        "completed": cnt["completed"],
        "pending": cnt["pending"],
        "active": cnt["active"],
        "en_route": en_route,
        "charging": charging,
        "disabled": disabled,
        "idle": idle,
        "avg_battery": round(avg_battery, 1),
        "max_queue": max(usage.values(), default=0),
    }


def _compute_kpis(sim: Simulation, spec: ScenarioSpec, timeline: list[dict]) -> dict:
    completed = sim.task_mgr.completed_tasks()
    total_created = len(sim.task_mgr.tasks)
    completion_rate = (len(completed) / total_created) if total_created else 0.0

    window_completed = [t for t in completed if (t.completed_at or 0) >= spec.warmup_s]
    sim_hours = max((sim.sim_time - spec.warmup_s) / 3600.0, 1e-9)
    moves_per_hour = len(window_completed) / sim_hours

    latencies = sorted(t.completed_at - t.created_at for t in completed if t.completed_at is not None)

    rescue_count = len(sim._rescue_recoveries)
    disabled_count = sim._disabled_count
    charging_sessions = sim._charging_sessions

    total_agvs = max(len([a for a in sim.fleet.agvs.values() if not a.is_crane]), 1)
    en_route_frac = sum(s["en_route"] for s in timeline) / (len(timeline) * total_agvs) if timeline else 0.0
    charging_frac = sum(s["charging"] for s in timeline) / (len(timeline) * total_agvs) if timeline else 0.0
    disabled_frac = sum(s["disabled"] for s in timeline) / (len(timeline) * total_agvs) if timeline else 0.0
    avg_queue = sum(s["max_queue"] for s in timeline) / len(timeline) if timeline else 0.0

    agv_hours = spec.fleet_size * sim_hours
    fleet_cost = agv_hours * spec.agv_cost_per_hour
    energy_cost = sim.fleet.total_energy_drain * spec.energy_cost_per_battery_pct
    total_cost = fleet_cost + energy_cost

    return {
        "tasks_created": total_created,
        "tasks_completed": len(completed),
        "completion_rate": round(completion_rate * 100, 1),
        "moves_per_hour": round(moves_per_hour, 2),
        "avg_task_latency_s": round(statistics.mean(latencies), 1) if latencies else 0.0,
        "p50_task_latency_s": round(percentile_sorted(latencies, 50), 1) if latencies else 0.0,
        "p95_task_latency_s": round(percentile_sorted(latencies, 95), 1) if latencies else 0.0,
        "utilization_pct": round(en_route_frac * 100, 1),
        "charging_pct": round(charging_frac * 100, 1),
        "downtime_pct": round(disabled_frac * 100, 1),
        "disabled_count": disabled_count,
        "rescue_count": rescue_count,
        "avg_rescue_recovery_s": round(statistics.mean(sim._rescue_recoveries), 1) if sim._rescue_recoveries else 0.0,
        "charging_sessions": charging_sessions,
        "avg_queue_depth": round(avg_queue, 2),
        "fleet_cost": round(fleet_cost, 2),
        "energy_cost": round(energy_cost, 2),
        "cost_per_move": round(total_cost / max(len(completed), 1), 2),
    }


# ---------------------------------------------------------------------------
# Replay recording (thin, gzip'd in-memory LRU)
# ---------------------------------------------------------------------------

_MAX_RECORD_FRAMES = 120_000
_MAX_RECORDINGS = 12
_RECORDING_FILE_CAP = 300
_RECORDINGS: "OrderedDict[str, bytes]" = OrderedDict()
RECORDING_DIR = Path(__file__).resolve().parent / "scenario_data" / "recordings"


def _frame_fleet(sim: Simulation) -> list[dict]:
    """Wire-format AGV snapshots (exactly what the maps consume live)."""
    return [a.to_dict() for a in sim.fleet.get_all_agvs() if not a.is_crane]


def _frame_signature(fleet: list[dict]) -> tuple:
    return tuple(
        (a["id"], a["x"], a["y"], a["status"], a["battery"], a["path_index"], a["current_node"], a["towing"])
        for a in fleet
    )


def _recording_path(recording_id: str) -> Path:
    return RECORDING_DIR / f"{recording_id}.json.gz"


def _store_recording(rid: str, payload: dict) -> None:
    raw = json.dumps(payload).encode("utf-8")
    data = gzip.compress(raw, mtime=0)
    _RECORDINGS[rid] = data
    _RECORDINGS.move_to_end(rid)
    while len(_RECORDINGS) > _MAX_RECORDINGS:
        _RECORDINGS.popitem(last=False)
    try:
        RECORDING_DIR.mkdir(parents=True, exist_ok=True)
        tmp = _recording_path(rid).with_suffix(".tmp")
        tmp.write_bytes(data)
        tmp.replace(_recording_path(rid))
        files = sorted(RECORDING_DIR.glob("*.json.gz"), key=lambda p: p.stat().st_mtime, reverse=True)
        for stale in files[_RECORDING_FILE_CAP:]:
            stale.unlink(missing_ok=True)
    except OSError:
        pass  # recordings are best-effort; the in-memory copy still serves reads


def get_recording(recording_id: str) -> Optional[dict]:
    if not _RECORDING_ID_RE.fullmatch(recording_id):
        return None
    raw = _RECORDINGS.get(recording_id)
    if raw is None:
        try:
            raw = _recording_path(recording_id).read_bytes()
            _RECORDINGS[recording_id] = raw
            _RECORDINGS.move_to_end(recording_id)
        except OSError:
            return None
    else:
        _RECORDINGS.move_to_end(recording_id)
    return json.loads(gzip.decompress(raw).decode("utf-8"))


def prune_recording(recording_id: str) -> None:
    if not _RECORDING_ID_RE.fullmatch(recording_id):
        return
    _RECORDINGS.pop(recording_id, None)
    try:
        _recording_path(recording_id).unlink(missing_ok=True)
    except OSError:
        pass


def run_single(spec: ScenarioSpec, seed: int, dt: float = 0.1, record: bool = False, record_interval_s: float = 0.5) -> RunResult:
    cfg = spec_to_config(spec)
    cfg.seed = seed
    sim = Simulation(cfg)

    t0 = time.perf_counter()
    timeline: list[dict] = []
    next_sample_t = 0.0
    last_completed = 0
    last_completion_t = 0.0
    reason = "all_completed"

    frames: list[dict] | None = [] if record else None
    next_frame_t = 0.0
    last_sig = None

    while True:
        sim.tick(dt)
        t = sim.sim_time
        cnt = sim.counters()

        if cnt["completed"] > last_completed:
            last_completed = cnt["completed"]
            last_completion_t = t

        while t >= next_sample_t + spec.timeline_step_s:
            next_sample_t += spec.timeline_step_s
            timeline.append(_sample(sim, next_sample_t))

        if record and frames is not None and t >= next_frame_t:
            next_frame_t += record_interval_s
            if len(frames) < _MAX_RECORD_FRAMES:
                fleet = _frame_fleet(sim)
                sig = _frame_signature(fleet)
                if sig != last_sig:
                    last_sig = sig
                    frames.append({"t": round(t, 2), "fleet": fleet})

        if t >= spec.sim_time_cap:
            reason = "time_cap"
            break
        if cnt["created"] > 0 and cnt["completed"] >= cnt["created"] and cnt["pending"] == 0 and cnt["active"] == 0:
            reason = "all_completed"
            break
        if (
            cnt["pending"] > 0
            and cnt["active"] == 0
            and cnt["en_route"] == 0
            and t - last_completion_t >= spec.stall_detect_s
        ):
            reason = "stalled"
            break

    wall_time_ms = (time.perf_counter() - t0) * 1000
    kpis = _compute_kpis(sim, spec, timeline)
    events = list(sim.event_log)[-200:]

    return RunResult(
        seed=seed,
        termination_reason=reason,
        sim_seconds=round(t, 1),
        wall_time_ms=round(wall_time_ms, 1),
        kpis=kpis,
        timeline=timeline,
        events=events,
        frames=frames,
        graph=sim.graph.to_dict() if record else None,
    )


def _aggregate(runs: list[RunResult]) -> dict:
    if not runs:
        return {"kpis": {}, "timeline": []}
    kpi_keys = sorted(set().union(*(r.kpis.keys() for r in runs)))
    aggregated: dict[str, dict] = {}
    for key in kpi_keys:
        values = [r.kpis.get(key, 0.0) for r in runs]
        aggregated[key] = {
            "mean": round(statistics.mean(values), 2) if values else 0.0,
            "p95": round(percentile_sorted(sorted(values), 95), 2) if values else 0.0,
            "min": round(min(values), 2),
            "max": round(max(values), 2),
            "std": round(statistics.pstdev(values), 2) if len(values) > 1 else 0.0,
        }

    min_len = min(len(r.timeline) for r in runs)
    timeline: list[dict] = []
    for i in range(min_len):
        point = {"t": runs[0].timeline[i]["t"]}
        for key in ("completed", "pending", "active", "en_route", "charging", "disabled", "idle", "max_queue"):
            point[key] = round(statistics.mean(r.timeline[i][key] for r in runs), 1)
        point["avg_battery"] = round(statistics.mean(r.timeline[i]["avg_battery"] for r in runs), 1)
        timeline.append(point)

    return {"kpis": aggregated, "timeline": timeline}


def run_spec(spec: ScenarioSpec, record: bool = False, record_interval_s: float | None = None) -> dict:
    """Run a spec (seeds repetitions) and return a full, aggregatable result dict."""
    errors = validate_spec(spec)
    if errors:
        raise ValueError("; ".join(errors))
    interval = record_interval_s or spec.record_interval_s
    runs = [
        run_single(
            spec,
            seed,
            record=record and seed == spec.seeds - 1,
            record_interval_s=interval,
        )
        for seed in range(spec.seeds)
    ]
    agg = _aggregate(runs)
    result = {
        "name": spec.name,
        "spec": spec.model_dump(),
        "runs": [
            {
                "seed": r.seed,
                "termination_reason": r.termination_reason,
                "sim_seconds": r.sim_seconds,
                "wall_time_ms": r.wall_time_ms,
                "kpis": r.kpis,
            }
            for r in runs
        ],
        "aggregated": agg["kpis"],
        "timeline": agg["timeline"],
        "events": runs[-1].events,
        "engine_version": ENGINE_VERSION,
    }
    last = runs[-1]
    if record and last.frames:
        rid = uuid.uuid4().hex[:10]
        _store_recording(
            rid,
            {
                "recording_id": rid,
                "name": spec.name,
                "interval_s": interval,
                "sim_seconds": last.sim_seconds,
                "graph": last.graph,
                "frames": last.frames,
            },
        )
        result["recording"] = {
            "recording_id": rid,
            "frames": len(last.frames),
            "interval_s": interval,
            "sim_seconds": last.sim_seconds,
        }
    return result


def summarize_result(result: dict) -> str:
    """Terse plain-text summary for the AI assistant."""
    a = result["aggregated"]
    reasons = sorted({r["termination_reason"] for r in result["runs"]})
    reason = reasons[0] if len(reasons) == 1 else "mixed"
    return (
        f"Scenario '{result['name']}': {reason} after {result['runs'][0]['sim_seconds']}s sim "
        f"({result['runs'][0]['wall_time_ms']}ms wall, {len(result['runs'])} seed(s)). "
        f"Throughput {a['moves_per_hour']['mean']} moves/hr, completion "
        f"{a['completion_rate']['mean']}%, avg task latency {a['avg_task_latency_s']['mean']}s, "
        f"utilization {a['utilization_pct']['mean']}%, downtime {a['downtime_pct']['mean']}%, "
        f"rescues {a['rescue_count']['mean']}, cost {a['cost_per_move']['mean']} per move."
    )


# ---------------------------------------------------------------------------
# Persistence (SQLite, stdlib-only)
# ---------------------------------------------------------------------------

class ScenarioStore:
    def __init__(self, db_path: str | Path) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = __import__("threading").Lock()
        self._raw_conn = self._connect()
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path, check_same_thread=False, timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")
        return conn

    class _ConnProxy:
        """Context manager that wraps the persistent connection with a lock."""
        __slots__ = ("_store", "_conn")

        def __init__(self, store: ScenarioStore) -> None:
            self._store = store
            self._conn = store._raw_conn

        def __enter__(self):
            self._store._lock.acquire()
            try:
                self._conn.execute("BEGIN IMMEDIATE")
            except sqlite3.OperatingError:
                pass  # transaction may already be active (auto-transaction)
            return self._conn

        def __exit__(self, exc_type, exc_val, exc_tb):
            try:
                if exc_type is None:
                    self._conn.commit()
                else:
                    self._conn.rollback()
            finally:
                self._store._lock.release()
            return False

    def _conn(self) -> _ConnProxy:
        return self._ConnProxy(self)

    def _init_schema(self) -> None:
        with self._lock:
            self._raw_conn.execute(
                "CREATE TABLE IF NOT EXISTS scenarios ("
                "id TEXT PRIMARY KEY, name TEXT, spec_json TEXT, created_at REAL)"
            )
            self._raw_conn.execute(
                "CREATE TABLE IF NOT EXISTS results ("
                "id TEXT PRIMARY KEY, scenario_id TEXT, result_json TEXT, created_at REAL)"
            )
            self._raw_conn.commit()

    def create_scenario(self, spec: ScenarioSpec) -> str:
        sid = uuid.uuid4().hex[:8]
        with self._conn() as c:
            c.execute(
                "INSERT INTO scenarios (id, name, spec_json, created_at) VALUES (?, ?, ?, ?)",
                (sid, spec.name, spec.model_dump_json(), time.time()),
            )
        return sid

    def list_scenarios(self) -> list[dict]:
        with self._conn() as c:
            rows = c.execute(
                "SELECT s.id, s.name, s.created_at, r.result_json "
                "FROM scenarios s "
                "LEFT JOIN results r ON r.scenario_id = s.id "
                "AND r.created_at = (SELECT MAX(created_at) FROM results WHERE scenario_id = s.id) "
                "ORDER BY s.created_at DESC"
            ).fetchall()
        results: list[dict] = []
        for r in rows:
            latest = None
            if r["result_json"]:
                raw = json.loads(r["result_json"])
                # Strip bulky fields not needed in the list view to reduce
                # payload and memory; full results are served by GET /{sid}.
                raw.pop("timeline", None)
                raw.pop("events", None)
                raw.pop("frames", None)
                latest = raw
            results.append({"id": r["id"], "name": r["name"], "created_at": r["created_at"], "latest": latest})
        return results

    def get_spec(self, sid: str) -> Optional[ScenarioSpec]:
        with self._conn() as c:
            row = c.execute("SELECT spec_json FROM scenarios WHERE id = ?", (sid,)).fetchone()
        if row is None:
            return None
        return ScenarioSpec.model_validate_json(row["spec_json"])

    def delete_scenario(self, sid: str) -> bool:
        with self._conn() as c:
            c.execute("DELETE FROM results WHERE scenario_id = ?", (sid,))
            cur = c.execute("DELETE FROM scenarios WHERE id = ?", (sid,))
            return cur.rowcount > 0

    def save_result(self, sid: str, result: dict) -> str:
        rid = uuid.uuid4().hex[:8]
        with self._conn() as c:
            c.execute(
                "INSERT INTO results (id, scenario_id, result_json, created_at) VALUES (?, ?, ?, ?)",
                (rid, sid, json.dumps(result), time.time()),
            )
        return rid

    def get_latest_result(self, sid: str) -> Optional[dict]:
        with self._conn() as c:
            row = c.execute(
                "SELECT result_json FROM results WHERE scenario_id = ? ORDER BY created_at DESC LIMIT 1",
                (sid,),
            ).fetchone()
        if row is None:
            return None
        return json.loads(row["result_json"])


# ---------------------------------------------------------------------------
# Planner facade (used by REST endpoints and the AI assistant)
# ---------------------------------------------------------------------------

class ScenarioPlanner:
    def __init__(self, store: ScenarioStore, live_sim: Optional[Simulation] = None) -> None:
        self.store = store
        self.live = live_sim

    # -- CRUD -----------------------------------------------------------
    def create(self, spec: ScenarioSpec) -> str:
        return self.store.create_scenario(spec)

    def list(self) -> list[dict]:
        return self.store.list_scenarios()

    def delete(self, sid: str) -> bool:
        latest = self.store.get_latest_result(sid)
        if latest and latest.get("recording"):
            prune_recording(latest["recording"]["recording_id"])
        return self.store.delete_scenario(sid)

    def get_result(self, sid: str) -> Optional[dict]:
        return self.store.get_latest_result(sid)

    # -- execution ------------------------------------------------------
    def run_scenario(self, sid: str) -> dict:
        spec = self.store.get_spec(sid)
        if spec is None:
            raise KeyError(sid)
        result = run_spec(spec, record=True)
        result["scenario_id"] = sid
        self.store.save_result(sid, result)
        return result

    def run_spec(self, spec: ScenarioSpec) -> dict:
        return run_spec(spec)

    def compare(self, scenario_ids: list[str]) -> dict:
        """Run each stored scenario fresh and return a comparison table."""
        rows = []
        for sid in scenario_ids:
            spec = self.store.get_spec(sid)
            if spec is None:
                raise KeyError(sid)
            result = run_spec(spec)
            result["scenario_id"] = sid
            self.store.save_result(sid, result)
            rows.append(_comparison_row(sid, result))
        return {"rows": rows}

    def sweep(self, base: dict, param: str, values: list) -> dict:
        """Vary one parameter across values on a base spec and compare."""
        if param not in ScenarioSpec.model_fields:
            raise ValueError(f"unknown sweep parameter: {param}")
        rows = []
        for value in values:
            spec = ScenarioSpec.model_validate(base)
            setattr(spec, param, value)
            spec.name = f"{spec.name} · {param}={value}"
            result = run_spec(spec)
            rows.append(_comparison_row("", result, label=f"{param}={value}"))
        return {"rows": rows}

    # -- baseline -------------------------------------------------------
    def baseline_spec(self) -> ScenarioSpec:
        """Derive a spec from the live simulation so AI 'what-if' questions start from reality.

        Carries over the live fleet composition, charging/routing knobs, the task
        mode and its parameters, so a delta against the baseline means a delta
        against what is actually running.
        """
        live = self.live
        defaults = ScenarioSpec()
        if live is None:
            return defaults
        cfg = live.config
        # Respect the enabled-station filter, not just every charging node.
        station_ids = live.fleet.charging_stations()
        data = defaults.model_dump()
        data.update({
            "fleet_size": sum(1 for a in live.fleet.agvs.values() if not a.is_crane),
            "crane_count": sum(1 for a in live.fleet.agvs.values() if a.is_crane),
            "battery_threshold": live.fleet.charge_return_threshold,
            "charge_rate": live.fleet.charge_rate_per_sec,
            "battery_drain_rate": live.fleet.battery_drain_rate_per_sec,
            "agv_speed": cfg.agv_speed,
            "algorithm": live.fleet.search_algorithm,
            "assignment_policy": cfg.assignment_policy,
            "congestion_sensitivity": cfg.congestion_sensitivity,
            "reservation_margin_s": cfg.reservation_margin_s,
            "charging_stations": station_ids,
            "closed_edges": [list(e) for e in cfg.closed_edges],
        })
        if cfg.task_mode == "list":
            data["task_mode"] = "list"
            data["task_list"] = [list(p) for p in cfg.task_list]
        elif cfg.task_mode == "arrival":
            data["task_mode"] = "arrival"
            data["task_arrival_rate"] = max(cfg.task_arrival_rate, 0.01)
            # Live sim runs unlimited (task_count=0); specs need a finite cap.
            data["task_count"] = cfg.task_count if cfg.task_count > 0 else defaults.task_count
        return ScenarioSpec.model_validate(data)


def _comparison_row(sid: str, result: dict, label: str = "") -> dict:
    return {
        "scenario_id": sid,
        "name": label or result["name"],
        "spec": result["spec"],
        "termination_reasons": sorted({r["termination_reason"] for r in result["runs"]}),
        "sim_seconds": result["runs"][0]["sim_seconds"],
        "wall_time_ms": result["runs"][0]["wall_time_ms"],
        "aggregated": result["aggregated"],
        "timeline": result["timeline"],
    }
