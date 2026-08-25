"""Simulation engine container.

A `Simulation` owns one full fleet state — graph, AGVs, task manager, anomaly
detector, event log — plus the orchestration that used to live in `main.py`
(task completion checks, auto-assignment, low-battery reassignment, anomaly
scanning, and task generation).

The live app runs one instance (the "live view"). The what-if planner runs many
isolated instances, each fully deterministic when given a seed: all timestamps
flow through an injected clock and any randomness through a seeded RNG.
"""

from __future__ import annotations

import random
import statistics
import uuid
from collections import deque
from dataclasses import dataclass, field
from typing import Callable, Optional

from .graph import PortGraph
from .agv import FleetManager, AGVStatus
from .tasks import TaskManager, TaskPriority, priority_rank
from .alerts import AnomalyDetector


def percentile_sorted(values: list[float], p: float) -> float:
    """p-th percentile (0–100) of an already sorted list."""
    if not values:
        return 0.0
    idx = min(len(values) - 1, int(round((p / 100) * (len(values) - 1))))
    return values[idx]

PICKUP_NODES = ["QC-1", "QC-2", "QC-3", "Gate"]
DROPOFF_NODES = ["a-entry", "e-entry", "f-entry", "Yard"]


@dataclass
class SimConfig:
    """Engine-only knobs. KPI/runner concerns live in the scenario spec."""

    fleet_size: int = 8
    crane_count: int = 2
    battery_threshold: float = 35.0
    charge_rate: float = 8.0
    battery_drain_rate: float = 0.25
    agv_speed: float = 2.0
    search_algorithm: str = "astar"  # astar | dijkstra
    enabled_charging_stations: Optional[list[str]] = None
    reservation_margin_s: float = 6.0
    congestion_sensitivity: float = 0.15
    closed_edges: list[tuple[str, str]] = field(default_factory=list)
    assignment_policy: str = "prolog"  # first_idle | nearest | highest_battery | round_robin | prolog
    task_mode: str = "arrival"  # none | list | arrival
    task_list: list[tuple[str, str]] = field(default_factory=list)
    task_arrival_rate: float = 1.0  # tasks per sim-minute (schema compat; generation is demand-driven)
    # Total task cap. 0 = unlimited (live app keeps the port busy forever);
    # scenario specs always pass an explicit finite cap so runs stay deterministic.
    task_count: int = 0
    stall_detect_s: float = 300.0
    seed: Optional[int] = None
    # Cost / KPI knobs (mirrors the what-if planner's ScenarioSpec)
    agv_cost_per_hour: float = 25.0
    energy_cost_per_battery_pct: float = 0.05
    # Rolling KPI sample cadence (sim-seconds between samples)
    kpi_sample_interval_s: float = 5.0


class Simulation:
    def __init__(self, config: Optional[SimConfig] = None) -> None:
        self.config = config or SimConfig()
        cfg = self.config
        self.rng = random.Random(cfg.seed) if cfg.seed is not None else random.Random()

        self.graph = PortGraph()
        self.graph.congestion_factor = cfg.congestion_sensitivity
        for a, b in cfg.closed_edges:
            self.graph.remove_edge(a, b)

        self.fleet = FleetManager(
            self.graph,
            agv_count=cfg.fleet_size,
            crane_count=cfg.crane_count,
            battery_threshold=cfg.battery_threshold,
            charge_rate=cfg.charge_rate,
            battery_drain_rate=cfg.battery_drain_rate,
            agv_speed=cfg.agv_speed,
            search_algorithm=cfg.search_algorithm,
            enabled_charging_stations=cfg.enabled_charging_stations,
            reservation_margin_s=cfg.reservation_margin_s,
        )

        # All timestamps flow through the injected sim clock, so the live app
        # and seeded runs share one reproducible timebase (event log, tasks and
        # KPI latencies all read as sim-seconds since the run started).
        self._clock: Callable[[], float] = lambda: self.fleet.sim_time

        self.task_mgr = TaskManager(clock=self._clock)
        self.anomaly_detector = AnomalyDetector(clock=self._clock)
        self.event_log: deque[dict] = deque(maxlen=500)
        # Exceptions (severity != info) are rare — keep a much longer, dedicated
        # log so full-run post-mortems aren't bounded by the chatty 500-event
        # ring buffer.
        self.exception_log: deque[dict] = deque(maxlen=2000)

        self.assignment_policy = cfg.assignment_policy
        self.task_mode = cfg.task_mode
        self.stall_detect_s = cfg.stall_detect_s
        self._tasks_created = 0
        self._tick_count = 0
        self._rr_index = 0

        # Last Prolog dispatch round (decisions + rule chain) for the
        # /api/prolog/status explain endpoint; None until a prolog run.
        self._prolog_last: Optional[dict] = None
        self._prolog_unavailable_t: float = -1e9

        # KPI accumulators (robust to event-log rotation, unlike log mining)
        self._depleted_at: dict[str, float] = {}
        self._rescue_recoveries: list[float] = []
        self._disabled_count = 0
        self._charging_sessions = 0

        # Rolling fleet-state samples for utilization / queue KPIs
        self._kpi_samples: deque[dict] = deque(maxlen=7200)
        self._next_kpi_sample_t = 0.0
        # Sorted task-latency cache, rebuilt only when a task completes (the
        # completed list only ever grows), so kpis() stays O(1) between events.
        self._latencies_sorted: list[float] = []
        self._latencies_len = -1
        self.kpi_sample_interval_s = cfg.kpi_sample_interval_s
        self.agv_cost_per_hour = cfg.agv_cost_per_hour
        self.energy_cost_per_battery_pct = cfg.energy_cost_per_battery_pct

        if self.task_mode == "list":
            self._create_tasks(cfg.task_list)

    # ------------------------------------------------------------------
    # Task generation
    # ------------------------------------------------------------------
    def _create_tasks(self, pairs: list[tuple[str, str]]) -> None:
        for pickup, dropoff in pairs:
            task = self.task_mgr.create_task(pickup, dropoff, TaskPriority.NORMAL)
            self._tasks_created += 1
            self.log_event("task_created", f"New task {task.id}: {pickup} → {dropoff}", "info")

    def _maybe_generate_tasks(self) -> None:
        """Demand-driven generation: keep every idle AGV fed.

        New tasks appear only while the fleet has spare capacity — whenever idle
        AGVs outnumber pending tasks we top the backlog back up, so no idle AGV
        waits for work. The total created is still capped by task_count so what-if
        runs stay finite and deterministic.
        """
        if self.task_mode != "arrival":
            return
        if self.config.task_count > 0 and self._tasks_created >= self.config.task_count:
            return
        idle = [a for a in self.fleet.get_all_agvs() if not a.is_crane and a.status == AGVStatus.IDLE]
        if not idle:
            return
        deficit = len(idle) - len(self.task_mgr.pending_tasks())
        if deficit <= 0:
            return
        for _ in range(deficit):
            if self.config.task_count > 0 and self._tasks_created >= self.config.task_count:
                break
            pickup = self.rng.choice(PICKUP_NODES)
            dropoff = self.rng.choice(DROPOFF_NODES)
            for _ in range(5):
                if dropoff != pickup:
                    break
                dropoff = self.rng.choice(DROPOFF_NODES)
            task = self.task_mgr.create_task(pickup, dropoff, TaskPriority.NORMAL)
            self._tasks_created += 1
            self.log_event("task_created", f"New task {task.id}: {pickup} → {dropoff}", "info")

    # ------------------------------------------------------------------
    # Events
    # ------------------------------------------------------------------
    def log_event(self, event_type: str, message: str, severity: str = "info", agv_id: str = "") -> dict:
        ev = {
            "id": str(uuid.uuid4())[:8],
            "type": event_type,
            "message": message,
            "severity": severity,
            "agv_id": agv_id,
            "timestamp": self._clock(),
        }
        self.event_log.append(ev)
        if severity != "info":
            self.exception_log.append(ev)
        return ev

    # ------------------------------------------------------------------
    # Task assignment orchestration
    # ------------------------------------------------------------------
    def assign_task_to_agv(self, task_id: str, agv_id: str, source: str) -> Optional[dict]:
        task = self.task_mgr.get_task(task_id)
        agv = self.fleet.get_agv(agv_id)
        if task is None or agv is None:
            return None
        if not self.task_mgr.assign_task(task_id, agv_id):
            return None

        result = self.fleet.assign_task(agv_id, task_id, task.pickup_node, task.dropoff_node)
        if not result or not result.path:
            self.task_mgr.requeue_task(task_id)
            return None

        self.log_event("task_assigned", f"{agv_id} {source} {task_id}: {task.pickup_node} → {task.dropoff_node}", "info", agv_id)
        return {
            "task": task.to_dict(),
            "path": result.path,
            "cost": result.cost,
            "nodes_expanded": result.nodes_expanded,
            "planning_time_ms": result.planning_time_ms,
        }

    def _ordered_idle_agvs(self, pickup_node: str) -> list:
        idle = self.fleet.idle_agvs()
        if self.assignment_policy == "nearest":
            node = self.graph.nodes.get(pickup_node)
            idle = sorted(idle, key=lambda a: self._distance(a, node))
        elif self.assignment_policy == "highest_battery":
            idle = sorted(idle, key=lambda a: a.battery, reverse=True)
        return idle

    def _distance(self, agv, target) -> float:
        if target is None:
            return 0.0
        return (agv.x - target.x) ** 2 + (agv.y - target.y) ** 2

    def auto_assign_pending_tasks(self) -> None:
        pending_tasks = sorted(
            self.task_mgr.pending_tasks(),
            key=lambda t: (-priority_rank(t.priority), t.created_at),
        )
        if not pending_tasks:
            return
        if self.assignment_policy == "prolog":
            self._assign_via_prolog(pending_tasks)
            return
        for task in pending_tasks:
            ordered = self._ordered_idle_agvs(task.pickup_node)
            if self.assignment_policy == "round_robin" and ordered:
                ordered = ordered[self._rr_index:] + ordered[: self._rr_index]
            assigned = False
            for agv in ordered:
                if self.assign_task_to_agv(task.id, agv.id, "auto-assigned"):
                    if self.assignment_policy == "round_robin":
                        self._rr_index = (self._rr_index + 1) % len(ordered)
                    assigned = True
                    break
            # Move on to the next task even if this one found no path —
            # breaking here would starve every later (assignable) task
            # behind one bad pickup node.
            if not assigned:
                continue

    def _hot_nodes(self) -> dict:
        """Per-node planned-traffic pressure: sum of incident edge congestion.

        Injected as hot_node/2 facts so the Prolog KB can charge a virtual
        distance penalty for dispatching into a congested pickup zone.
        Undirected edges appear twice in graph.edges, which only doubles the
        level uniformly — fine for a relative signal.
        """
        levels: dict[str, int] = {}
        for (a, b), edge in self.graph.edges.items():
            lvl = getattr(edge, "congestion", 0)
            if lvl > 0:
                levels[a] = levels.get(a, 0) + lvl
                levels[b] = levels.get(b, 0) + lvl
        return levels

    def _assign_via_prolog(self, pending_tasks, kind: str = "dispatch") -> None:
        """Dispatch pending tasks through the SWI-Prolog knowledge base.

        One batched query per tick (fast enough at 10 Hz). Records the decision
        + rule chain on self._prolog_last so the app can explain assignments.
        Degrades to the "nearest" policy if SWI-Prolog is unavailable.
        `kind` distinguishes normal rounds from recovery reassignments so the
        UI can flag them.
        """
        from .prolog import dispatch as prolog_dispatch

        idle = self.fleet.idle_agvs()
        if not idle:
            self._prolog_last = {
                "ok": False,
                "source": kind,
                "error": "no idle AGVs",
                "decisions": [],
                "trace": {"candidates": [], "rejected": []},
            }
            return

        # Pass the whole non-crane fleet so the KB (and the eligibility trace)
        # can see why busy / low-battery AGVs are skipped.
        agvs = [a for a in self.fleet.get_all_agvs() if not a.is_crane]
        result = prolog_dispatch(
            agvs,
            pending_tasks,
            self.graph,
            self.config.battery_threshold,
            sim_time=self.sim_time,
            hot_nodes=self._hot_nodes(),
            source=kind,
        )
        self._prolog_last = result

        if not result["ok"]:
            # While tasks stay pending with no idle AGVs this path runs every
            # assignment round (~1s sim time) — refire the warning at most
            # once a minute so the log/bell aren't flooded by one fact.
            if self.sim_time - self._prolog_unavailable_t >= 60.0:
                self._prolog_unavailable_t = self.sim_time
                self.log_event(
                    "prolog_unavailable",
                    f"Prolog dispatch unavailable ({result.get('error')}) — falling back to nearest",
                    "warning",
                )
            for task in pending_tasks:
                for agv in self._ordered_idle_agvs(task.pickup_node):
                    if self.assign_task_to_agv(task.id, agv.id, "prolog-fallback"):
                        break
            return

        for decision in result["decisions"]:
            self.assign_task_to_agv(decision["task_id"], decision["agv_id"], "prolog")

    def handle_low_battery_reassignment(self, task_id: str, low_battery_agv_id: str) -> None:
        task = self.task_mgr.get_task(task_id)
        if task is None:
            return

        if not self.task_mgr.requeue_task(task_id):
            return

        # Recovery rounds go through the same Prolog KB as normal dispatch —
        # the requeued task is dispatched as a single-task round and the KB's
        # rules (cost, tie-break, escalation) pick the replacement AGV,
        # instead of the old "first idle in dict order" shortcut.
        if self.assignment_policy == "prolog":
            self._assign_via_prolog([task], kind="reassignment")
            still_pending = any(t.id == task_id for t in self.task_mgr.pending_tasks())
            if not still_pending:
                winner = next(
                    (
                        d["agv_id"]
                        for d in getattr(self, "_prolog_last", {}).get("decisions", [])
                        if d["task_id"] == task_id
                    ),
                    "?",
                )
                self.log_event(
                    "task_reassigned",
                    f"{task_id} reassigned from {low_battery_agv_id} to {winner} via Prolog recovery round",
                    "warning",
                    winner,
                )
                return
            self.log_event(
                "task_reassignment_pending",
                f"{task_id} paused from {low_battery_agv_id}: Prolog found no eligible AGV",
                "warning",
                low_battery_agv_id,
            )
            return

        for agv in self.fleet.idle_agvs():
            if agv.id == low_battery_agv_id:
                continue
            if self.assign_task_to_agv(task_id, agv.id, "reassigned"):
                self.log_event(
                    "task_reassigned",
                    f"{task_id} reassigned from {low_battery_agv_id} to {agv.id} due to low battery",
                    "warning",
                    agv.id,
                )
                return

        self.log_event(
            "task_reassignment_pending",
            f"{task_id} paused from {low_battery_agv_id}: no available AGV for reassignment",
            "warning",
            low_battery_agv_id,
        )

    def seed_initial_tasks(self) -> None:
        pairs = list(zip(PICKUP_NODES, DROPOFF_NODES))
        self._create_tasks(pairs)
        self.auto_assign_pending_tasks()

    def start(self) -> None:
        """Seed the run according to the configured task mode.

        Called once on boot and again after every scenario reconfiguration so
        the whole app restarts from the new configuration. Idempotent — list
        tasks are already created in __init__, so this only seeds when empty.
        """
        if len(self.task_mgr.tasks) > 0:
            return
        if self.task_mode == "list":
            self._create_tasks(self.config.task_list)
            self.auto_assign_pending_tasks()
        elif self.task_mode == "arrival":
            pass  # arrival generation kicks in on the first tick
        else:
            self.seed_initial_tasks()

    # ------------------------------------------------------------------
    # Live KPI sampling (same language as the what-if planner)
    # ------------------------------------------------------------------
    def _sample_kpi(self) -> None:
        agvs = [a for a in self.fleet.get_all_agvs() if not a.is_crane]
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
        self._kpi_samples.append({
            "t": round(self.sim_time, 1),
            "en_route": en_route,
            "charging": charging,
            "disabled": disabled,
            "idle": idle,
            "avg_battery": round(avg_battery, 1),
            "max_queue": max(usage.values(), default=0),
        })

    def kpis(self) -> dict:
        """Accumulated KPIs for the live simulation, mirroring `_compute_kpis`.

        These are the same metrics the what-if planner aggregates per seed, so
        every view (dashboard, analytics, reports) reports the scenario in the
        same vocabulary.
        """
        completed = self.task_mgr.completed_tasks()
        total_created = len(self.task_mgr.tasks)
        completion_rate = (len(completed) / total_created) if total_created else 0.0

        sim_hours = max(self.sim_time / 3600.0, 1e-9)
        moves_per_hour = len(completed) / sim_hours

        if len(completed) != self._latencies_len:
            self._latencies_sorted = sorted(
                t.completed_at - t.created_at for t in completed if t.completed_at is not None
            )
            self._latencies_len = len(completed)
        latencies = self._latencies_sorted

        samples = self._kpi_samples
        total_agvs = max(len([a for a in self.fleet.agvs.values() if not a.is_crane]), 1)
        en_route_frac = sum(s["en_route"] for s in samples) / (len(samples) * total_agvs) if samples else 0.0
        charging_frac = sum(s["charging"] for s in samples) / (len(samples) * total_agvs) if samples else 0.0
        disabled_frac = sum(s["disabled"] for s in samples) / (len(samples) * total_agvs) if samples else 0.0
        avg_queue = sum(s["max_queue"] for s in samples) / len(samples) if samples else 0.0

        agv_hours = total_agvs * sim_hours
        fleet_cost = agv_hours * self.agv_cost_per_hour
        energy_cost = self.fleet.total_energy_drain * self.energy_cost_per_battery_pct
        total_cost = fleet_cost + energy_cost

        return {
            "sim_time": round(self.sim_time, 1),
            "tasks_created": total_created,
            "tasks_completed": len(completed),
            "completion_rate": round(completion_rate * 100, 1),
            "moves_per_hour": round(moves_per_hour, 2),
            "avg_task_latency_s": round(statistics.mean(latencies), 1) if latencies else 0.0,
            "p50_task_latency_s": round(statistics.median(latencies), 1) if latencies else 0.0,
            "p95_task_latency_s": round(percentile_sorted(latencies, 95), 1) if latencies else 0.0,
            "utilization_pct": round(en_route_frac * 100, 1),
            "charging_pct": round(charging_frac * 100, 1),
            "downtime_pct": round(disabled_frac * 100, 1),
            "disabled_count": self._disabled_count,
            "rescue_count": len(self._rescue_recoveries),
            "avg_rescue_recovery_s": round(statistics.mean(self._rescue_recoveries), 1) if self._rescue_recoveries else 0.0,
            "charging_sessions": self._charging_sessions,
            "avg_queue_depth": round(avg_queue, 2),
            "fleet_cost": round(fleet_cost, 2),
            "energy_cost": round(energy_cost, 2),
            "cost_per_move": round(total_cost / max(len(completed), 1), 2),
        }

    # ------------------------------------------------------------------
    # Simulation step
    # ------------------------------------------------------------------
    def tick(self, dt: float = 0.1) -> list[dict]:
        events = self.fleet.tick(dt)
        for ev in events:
            self.log_event(ev["type"], ev["message"], ev["severity"], ev.get("agv_id", ""))

            # KPI accumulators (use raw event dicts: towed_id is not logged)
            if ev["type"] == "battery_depleted" and ev.get("agv_id"):
                self._depleted_at[ev["agv_id"]] = self.sim_time
                self._disabled_count += 1
            elif ev["type"] == "agv_disabled" and ev.get("agv_id"):
                # Only record the depletion timestamp; do NOT increment
                # _disabled_count here — battery_depleted already counted it.
                self._depleted_at.setdefault(ev["agv_id"], self.sim_time)
            elif ev["type"] == "rescue_complete":
                towed = ev.get("towed_id") or ev.get("agv_id")
                departed = self._depleted_at.pop(towed, None)
                if departed is not None:
                    self._rescue_recoveries.append(self.sim_time - departed)
            elif ev["type"] == "charging_started":
                self._charging_sessions += 1

            if ev["type"] == "task_paused_low_battery" and ev.get("task_id") and ev.get("agv_id"):
                self.handle_low_battery_reassignment(ev["task_id"], ev["agv_id"])

        self._tick_count += 1
        self._maybe_generate_tasks()

        if self.sim_time >= self._next_kpi_sample_t:
            self._next_kpi_sample_t = self.sim_time + self.kpi_sample_interval_s
            self._sample_kpi()

        # Task completion + auto-assignment
        if self._tick_count % 20 == 0:
            for task in self.task_mgr.active_tasks():
                if task.assigned_agv:
                    agv = self.fleet.get_agv(task.assigned_agv)
                    if agv and agv.status == AGVStatus.IDLE and not agv.path:
                        self.task_mgr.complete_task(task.id)
                        self.log_event("task_completed", f"{task.id} completed by {agv.id}", "info", agv.id)

            self.auto_assign_pending_tasks()

        # Anomaly detection every 5 sim-seconds
        if self._tick_count % 50 == 0:
            agvs_data = [a.to_dict() for a in self.fleet.get_all_agvs()]
            anomalies = self.anomaly_detector.check(agvs_data, list(self.event_log)[-20:])
            for a in anomalies:
                self.log_event(a.type, a.message, a.severity, a.agv_id or "")

        return events

    # ------------------------------------------------------------------
    # State snapshots
    # ------------------------------------------------------------------
    def get_fleet_state(self) -> dict:
        agvs = [a.to_dict() for a in self.fleet.get_all_agvs()]
        return {
            "agvs": agvs,
            "active_tasks": len(self.task_mgr.active_tasks()),
            "pending_tasks": len(self.task_mgr.pending_tasks()),
            "recent_events": [e["message"] for e in list(self.event_log)[-10:]],
        }

    def counters(self) -> dict:
        return {
            "pending": len(self.task_mgr.pending_tasks()),
            "active": len(self.task_mgr.active_tasks()),
            "completed": len(self.task_mgr.completed_tasks()),
            "created": len(self.task_mgr.tasks),
            "en_route": sum(1 for a in self.fleet.agvs.values() if a.status == AGVStatus.EN_ROUTE),
        }

    @property
    def sim_time(self) -> float:
        return self.fleet.sim_time
