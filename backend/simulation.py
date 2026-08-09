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
import time
import uuid
from dataclasses import dataclass, field
from typing import Callable, Optional

from .graph import PortGraph
from .agv import FleetManager, AGVStatus
from .tasks import TaskManager, TaskPriority
from .alerts import AnomalyDetector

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
    assignment_policy: str = "first_idle"  # first_idle | nearest | highest_battery | round_robin
    task_mode: str = "none"  # none | list | arrival
    task_list: list[tuple[str, str]] = field(default_factory=list)
    task_arrival_rate: float = 0.0  # tasks per sim-minute in arrival mode
    task_count: int = 12
    stall_detect_s: float = 300.0
    seed: Optional[int] = None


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

        # Seeded runs use the sim clock so results are reproducible; the live
        # app keeps wall-clock timestamps.
        if cfg.seed is not None:
            self._clock: Callable[[], float] = lambda: self.fleet.sim_time
        else:
            self._clock = time.time

        self.task_mgr = TaskManager(clock=self._clock)
        self.anomaly_detector = AnomalyDetector(clock=self._clock)
        self.event_log: list[dict] = []

        self.assignment_policy = cfg.assignment_policy
        self.task_mode = cfg.task_mode
        self.stall_detect_s = cfg.stall_detect_s
        self._tasks_created = 0
        self._next_arrival = 0.0
        self._tick_count = 0
        self._rr_index = 0

        # KPI accumulators (robust to event-log rotation, unlike log mining)
        self._depleted_at: dict[str, float] = {}
        self._rescue_recoveries: list[float] = []
        self._disabled_count = 0
        self._charging_sessions = 0

        if self.task_mode == "list":
            self._create_tasks(cfg.task_list)
        elif self.task_mode == "arrival" and cfg.task_arrival_rate > 0:
            self._next_arrival = self._draw_arrival()

    # ------------------------------------------------------------------
    # Task generation
    # ------------------------------------------------------------------
    def _draw_arrival(self) -> float:
        rate_per_sec = self.config.task_arrival_rate / 60.0
        return self.fleet.sim_time + self.rng.expovariate(rate_per_sec)

    def _create_tasks(self, pairs: list[tuple[str, str]]) -> None:
        for pickup, dropoff in pairs:
            self.task_mgr.create_task(pickup, dropoff, TaskPriority.NORMAL)
            self._tasks_created += 1
            self.log_event("task_created", f"New task {self.task_mgr._counter:04d}: {pickup} → {dropoff}", "info")

    def _maybe_generate_tasks(self) -> None:
        if self.task_mode != "arrival":
            return
        if self._tasks_created >= self.config.task_count:
            return
        while self._next_arrival <= self.fleet.sim_time and self._tasks_created < self.config.task_count:
            pickup = self.rng.choice(PICKUP_NODES)
            dropoff = self.rng.choice(DROPOFF_NODES)
            for _ in range(5):
                if dropoff != pickup:
                    break
                dropoff = self.rng.choice(DROPOFF_NODES)
            task = self.task_mgr.create_task(pickup, dropoff, TaskPriority.NORMAL)
            self._tasks_created += 1
            self.log_event("task_created", f"New task {task.id}: {pickup} → {dropoff}", "info")
            self._next_arrival = self._draw_arrival()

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
        if len(self.event_log) > 500:
            self.event_log.pop(0)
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
        pending_tasks = self.task_mgr.pending_tasks()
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
            if not assigned:
                break

    def handle_low_battery_reassignment(self, task_id: str, low_battery_agv_id: str) -> None:
        task = self.task_mgr.get_task(task_id)
        if task is None:
            return

        if not self.task_mgr.requeue_task(task_id):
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
                self._depleted_at.setdefault(ev["agv_id"], self.sim_time)
                self._disabled_count += 1
            elif ev["type"] == "rescue_complete":
                towed = ev.get("towed_id") or ev.get("agv_id")
                departed = self._depleted_at.pop(towed, None)
                if departed is not None:
                    self._rescue_recoveries.append(self.sim_time - departed)
            elif ev["type"] == "info" and "arrived" in ev["message"] and "charging" in ev["message"]:
                self._charging_sessions += 1

            if ev["type"] == "task_paused_low_battery" and ev.get("task_id") and ev.get("agv_id"):
                self.handle_low_battery_reassignment(ev["task_id"], ev["agv_id"])

        self._tick_count += 1
        self._maybe_generate_tasks()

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
            anomalies = self.anomaly_detector.check(agvs_data, self.event_log[-20:])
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
            "recent_events": [e["message"] for e in self.event_log[-10:]],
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
