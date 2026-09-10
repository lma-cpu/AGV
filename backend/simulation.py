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

import math
import random
import statistics
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from typing import Callable, Optional

from .graph import PortGraph
from .agv import FleetManager, AGVStatus
from .tasks import TaskManager, TaskPriority, priority_rank
from .alerts import AnomalyDetector
from .container_ledger import ContainerLedger, Container


def percentile_sorted(values: list[float], p: float) -> float:
    """p-th percentile (0–100) of an already sorted list."""
    if not values:
        return 0.0
    idx = min(len(values) - 1, int(round((p / 100) * (len(values) - 1))))
    return values[idx]

PICKUP_NODES = ["QC-1", "QC-2", "QC-3", "a-entry", "b-entry", "c-entry", "d-entry", "e-entry", "f-entry"]
DROPOFF_NODES = ["a-entry", "b-entry", "c-entry", "d-entry", "e-entry", "f-entry", "Gate"]
BLOCK_ENTRY_NODES = ["a-entry", "b-entry", "c-entry", "d-entry", "e-entry", "f-entry"]
QC_NODES = ["QC-1", "QC-2", "QC-3"]
GATE_NODE = "Gate"
YARD_NODE = "Yard"


@dataclass
class SimConfig:
    """Engine-only knobs. KPI/runner concerns live in the scenario spec."""

    fleet_size: int = 12
    crane_count: int = 2
    battery_threshold: float = 35.0
    charge_rate: float = 8.0
    battery_drain_rate: float = 0.15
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
    container_seed: dict[str, int] | None = None
    # Container workflow knobs. workflow_mix drives the port as a real
    # import/export pipeline; import_share is the fraction of new arrivals that
    # are imports (remaining are exports). Valid range 0.0–1.0.
    workflow_mix: float = 1.0
    import_share: float = 0.7
    yard_staging_p: float = 0.25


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
        # Open (unresolved) exceptions keyed by (type, agv_id). Each fires at
        # most once — repeat notifications that carry the same information
        # merge into the open one instead of piling up in the log / report.
        # Entries close (allowing a fresh episode to reopen) once the
        # underlying condition actually recovers, so distinct recurrences are
        # still reported without spamming identical warnings.
        self._open_exceptions: dict[tuple[str, str], dict] = {}

        self.assignment_policy = cfg.assignment_policy
        self.task_mode = cfg.task_mode
        self.stall_detect_s = cfg.stall_detect_s
        self._tasks_created = 0
        self._tick_count = 0
        self._rr_index = 0

        # Per-node task counter used to keep auto-generated tasks spread
        # evenly across the candidate nodes (staging faces, QCs, boundaries)
        # instead of piling onto whichever is cheapest/nearest each time.
        self._node_task_counts: dict[str, int] = {}

        # Discrete-container ledger — the single source of truth for stock and
        # directed throughput. Node->type map lets it classify storage areas.
        self.ledger = ContainerLedger({node_id: n.node_type for node_id, n in self.graph.nodes.items()})
        self.ledger.set_clock(self._clock)
        self._seed_ledger(getattr(cfg, "container_seed", None))

        # Configured workflow knobs for import/export container generation.
        self.workflow_mix = getattr(cfg, "workflow_mix", 1.0)
        self.import_share = getattr(cfg, "import_share", 0.7)
        self.yard_staging_p = getattr(cfg, "yard_staging_p", 0.25)

        # Last Prolog dispatch round (decisions + rule chain) for the
        # /api/prolog/status explain endpoint; None until a prolog run.
        self._prolog_last: Optional[dict] = None
        # Tuned KB knobs — runtime-adjustable via /api/prolog/tuning and
        # injected as overriding facts each round. Defaults mirror dispatch.pl.
        self.prolog_tuning = {"congestion_penalty_per": 12.0}
        # Rolling record of recent dispatch rounds for /api/prolog/history
        # (newest appended last; includes failed/no-op rounds).
        self.prolog_history: deque = deque(maxlen=30)
        self._prolog_unavailable_t: float = -1e9

        # KPI accumulators (robust to event-log rotation, unlike log mining)
        self._depleted_at: dict[str, float] = {}
        self._rescue_recoveries: list[float] = []
        self._disabled_count = 0
        self._charging_sessions = 0
        self._containers_picked = 0
        self._containers_dropped = 0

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

        # Containers whose next hop had no feasible destination (warn once each,
        # not every tick, so infeasible battery economics don't spam the log).
        self._no_feasible_warned: set[str] = set()

    def _seed_ledger(self, seed: dict[str, int] | None) -> None:
        """Pre-populate the ledger with the legacy per-node boot stock so the
        ledger is consistent from t=0 (every counted container is a real
        object). Container kind is inferred from where it starts (import at a
        QC, export at the Gate, otherwise import)."""
        default = {
            "QC-1": 24, "QC-2": 24, "QC-3": 24, "Gate": 18,
            "a-entry": 10, "b-entry": 10, "c-entry": 10, "d-entry": 10,
            "e-entry": 10, "f-entry": 10, "Yard": 14,
        }
        if seed:
            for node, value in seed.items():
                if node in self.graph.nodes and value >= 0:
                    default[node] = value
        for node, count in default.items():
            if node not in self.graph.nodes:
                continue
            for i in range(count):
                kind = "export" if node == GATE_NODE else "import"
                origin = "truck" if kind == "export" else "ship"
                self.ledger.seed(node, 1, kind=kind, origin=origin)

    # ------------------------------------------------------------------
    # Task generation
    # ------------------------------------------------------------------
    def _create_task(
        self,
        container_id: str,
        pickup: str,
        dropoff: str,
        label: str = "",
    ):
        """Create a move task bound to ``container_id`` and count it."""
        task = self.task_mgr.create_task(pickup, dropoff, TaskPriority.NORMAL, container_id=container_id)
        self._tasks_created += 1
        self._node_task_counts[pickup] = self._node_task_counts.get(pickup, 0) + 1
        self._node_task_counts[dropoff] = self._node_task_counts.get(dropoff, 0) + 1
        self.log_event("task_created", f"New task {task.id}: {pickup} → {dropoff} ({label})", "info")
        return task

    def _pick_balanced(self, candidates: list[str], prefer: Optional[set[str]] = None) -> str:
        """Pick one of ``candidates`` so usage stays evenly spread.

        Bias selection toward the least-used candidate(s) (lowest per-node task
        count), breaking ties toward the smaller id for determinism. ``prefer``
        optionally marks a candidate group that should win over the rest when
        its members are equally under-used (e.g. prefer the Yard over block
        faces on a picked draw).
        """
        if not candidates:
            raise ValueError("cannot pick from an empty candidate list")
        counts = {n: self._node_task_counts.get(n, 0) for n in candidates}
        min_count = min(counts.values())
        least_used = [n for n, c in counts.items() if c == min_count]
        if prefer:
            if not prefer & set(candidates):
                return sorted(least_used)[0]
            return sorted(least_used, key=lambda n: (n not in prefer, n))[0]
        return sorted(least_used)[0]

    def _leg_battery_cost(self, node_a: str, node_b: str) -> Optional[float]:
        """Battery % a fresh AGV needs for one leg node_a → node_b, or None when
        unreachable. Uses the fleet's canonical speed/drain and includes the
        charging-route reserve, matching FleetManager._battery_needed_for_path."""
        if node_a == node_b:
            return 0.0
        res = self.fleet._search(node_a, node_b, "_planner", self.config.agv_speed)
        if not res or not res.path:
            return None
        distance = self.fleet._path_distance(res.path)
        speed = max(self.config.agv_speed, 0.1) * self.fleet.pixels_per_sec
        return (distance / speed) * self.fleet.battery_drain_rate_per_sec + self.fleet.charging_route_battery_reserve

    def _feasible(self, cost: Optional[float]) -> bool:
        """A leg is single-charge-feasible when a fully charged AGV (≤100%)
        can cover the travel plus the charging-route reserve."""
        return cost is not None and cost <= 100.0

    def _staging_dest(self, origin: str, kind: str) -> Optional[str]:
        """Pick a staging destination the pipeline can actually sustain.

        Only candidates that are single-charge-feasible from ``origin`` AND keep
        the follow-up delivery leg (import→Gate, export→nearest feasible QC)
        feasible are considered, so staging never strands the port at hop 2.
        Among the feasible candidates the least-used one is chosen, keeping
        tasks spread evenly across the Yard and block faces.  With probability
        ``yard_staging_p`` the Yard wins the tie so it stays in the mix.
        Returns None when no candidate works.
        """
        def _deliver_cost(dest: str) -> Optional[float]:
            if kind == "import":
                return self._leg_battery_cost(dest, GATE_NODE)
            qcs = [qc for qc in QC_NODES if self._feasible(self._leg_battery_cost(dest, qc))]
            if not qcs:
                return None
            # The deliver hop uses the same nearest-feasible-QC rule.
            return min(self._leg_battery_cost(dest, qc) for qc in qcs)

        prefer_yard = self.rng.random() < self.yard_staging_p
        candidates = [YARD_NODE] + list(BLOCK_ENTRY_NODES)

        viable: list[str] = []
        one_leg: list[str] = []

        for dest in candidates:
            leg1 = self._leg_battery_cost(origin, dest)
            if not self._feasible(leg1):
                continue
            one_leg.append(dest)
            leg2 = _deliver_cost(dest)
            if leg2 is None or not self._feasible(leg2):
                continue
            viable.append(dest)
        # Prefer destinations that sustain the full two-hop pipeline, but never
        # strand a container that only a one-leg move is affordable for.
        if viable:
            return self._pick_balanced(viable, prefer={YARD_NODE} if prefer_yard else None)
        if one_leg:
            return self._pick_balanced(one_leg, prefer={YARD_NODE} if prefer_yard else None)
        return None

    def _spawn_new_arrival(self) -> Optional[Container]:
        """Create a new container at a port boundary (import at a quay crane,
        export at the gate) according to the configured import/export mix."""
        if self.rng.random() < self.import_share:
            kind = "import"
            entry = self.rng.choice(QC_NODES)
        else:
            kind = "export"
            entry = GATE_NODE
        c = self.ledger.spawn(kind, entry)
        self.log_event("container_arrival", f"{c.id} ({kind}) arrived at {entry}", "info")
        return c

    def _create_next_hop(self, c: Container) -> bool:
        """Issue the next move-task for an in-port container, or stop at its
        exit boundary (the boundary drop itself is handled in `tick`).

        Destinations are filtered by single-charge feasibility — a move-task is
        never created that no fully-charged AGV could complete. When nothing
        feasible exists the container stays ``in_port`` (no task, warned once)
        and is retried on a later tick once battery economics allow.
        """
        if c.status != "in_port" or c.current_node is None:
            return False
        node = c.current_node
        area = self.ledger.area_of(node)
        if c.kind == "import":
            if area == "qc":
                dest = self._staging_dest(node, "import")
                if dest is None:
                    return self._skip_infeasible(c, "import staging")
                self._create_task(c.id, node, dest, "import staging")
                return True
            if area in ("block", "yard"):
                if not self._feasible(self._leg_battery_cost(node, GATE_NODE)):
                    return self._skip_infeasible(c, "import to gate")
                self._create_task(c.id, node, GATE_NODE, "import to gate")
                return True
        else:  # export
            if area == "gate":
                dest = self._staging_dest(node, "export")
                if dest is None:
                    return self._skip_infeasible(c, "export staging")
                self._create_task(c.id, node, dest, "export staging")
                return True
            if area in ("block", "yard"):
                qcs = [qc for qc in QC_NODES if self._feasible(self._leg_battery_cost(node, qc))]
                if not qcs:
                    return self._skip_infeasible(c, "export to quay")
                dest = self._pick_balanced(qcs)
                self._create_task(c.id, node, dest, "export to quay")
                return True
        return False

    def _skip_infeasible(self, c: Container, hop: str) -> bool:
        """No single-charge-feasible destination for ``c``'s next hop: keep it
        in-port for retry and warn once per container instead of creating a
        doomed task (or spamming the log every tick)."""
        if c.id not in self._no_feasible_warned:
            self._no_feasible_warned.add(c.id)
            self.log_event(
                "task_infeasible",
                f"{c.id} at {c.current_node}: no single-charge-feasible {hop} destination "
                f"(drain {self.fleet.battery_drain_rate_per_sec:.2f}%/s) — waiting",
                "warning",
                c.id,
            )
        return False

    def _bound_container_ids(self) -> set[str]:
        return {
            t.container_id
            for t in self.task_mgr.tasks.values()
            if t.container_id and t.status.value in ("pending", "active")
        }

    def _stage_next_hops(self, limit: int) -> int:
        """Create move-tasks for staged containers that don't yet have one."""
        bound = self._bound_container_ids()
        staged = [
            c for c in self.ledger.containers.values()
            if c.status == "in_port" and c.id not in bound
        ]
        created = 0
        for c in staged:
            if created >= limit:
                break
            if self._create_next_hop(c):
                created += 1
        return created

    def _generate_import_export_tasks(self, seed: bool = False) -> None:
        """Demand-driven container pipeline: feed staged containers and spawn
        new arrivals to fill idle capacity.

        Generator is gated by worker capacity — a new move/arrival only appears
        while idle AGVs outnumber pending tasks — so no idle AGV waits for work.
        Capacity is split between draining the staged (incl. seeded) backlog and
        admitting new import/export arrivals, so both stay active. task_count
        caps total tasks so finite what-if runs stay deterministic.
        """
        cap = self.config.task_count
        if cap > 0 and self._tasks_created >= cap:
            return
        idle = [a for a in self.fleet.get_all_agvs() if not a.is_crane and a.status == AGVStatus.IDLE]
        if not idle:
            return
        deficit = len(idle) - len(self.task_mgr.pending_tasks())
        if deficit <= 0:
            return

        budget = deficit
        arrival_budget = 1 if budget == 1 else max(1, budget // 2)
        staging_budget = budget - arrival_budget
        budget -= self._stage_next_hops(staging_budget)

        while arrival_budget > 0:
            if cap > 0 and self._tasks_created >= cap:
                break
            c = self._spawn_new_arrival()
            if c is None:
                break
            arrival_budget -= 1
            self._create_next_hop(c)
            # A fresh boundary container normally gains its first (staging) hop
            # right away; when that hop isn't affordable it simply stays in_port
            # with no task and _stage_next_hops retries it on a later tick.

    @staticmethod
    def _classify_move(pickup: str, dropoff: str) -> tuple[str, str]:
        """Classify a pickup→dropoff move into a container kind (import/export)
        and a descriptive label for the event log / task list."""
        if pickup in QC_NODES and dropoff in BLOCK_ENTRY_NODES + [YARD_NODE]:
            return "import", "import staging"
        if pickup in BLOCK_ENTRY_NODES + [YARD_NODE] and dropoff == GATE_NODE:
            return "import", "import to gate"
        if pickup == GATE_NODE and dropoff in BLOCK_ENTRY_NODES + [YARD_NODE]:
            return "export", "export staging"
        if pickup in BLOCK_ENTRY_NODES + [YARD_NODE] and dropoff in QC_NODES:
            return "export", "export to quay"
        return "import", "import staging"

    def _create_tasks(self, pairs: list[tuple[str, str]]) -> None:
        # Explicit list mode: bind a real container to each requested move so
        # stock/throughput stay consistent with the discrete ledger.
        for pickup, dropoff in pairs:
            if pickup == dropoff:
                continue
            kind, label = self._classify_move(pickup, dropoff)
            c = self.ledger.spawn(kind, pickup)
            self._create_task(c.id, pickup, dropoff, label)

    def create_manual_task(self, pickup: str, dropoff: str, priority: TaskPriority = TaskPriority.NORMAL):
        """Create a user-requested move task bound to a real container.

        Manual tasks (e.g. from the Tasks page) must be container-backed the
        same way list-mode tasks are, otherwise the ledger never attributes
        the pickup/dropoff — and the 3D block/quay/gate counters (driven by
        ``node_pickups``/``node_dropoffs``) would stay frozen even though the
        dashboard KPIs move.
        """
        if pickup == dropoff:
            raise ValueError("pickup and dropoff nodes must differ")
        kind, label = self._classify_move(pickup, dropoff)
        c = self.ledger.spawn(kind, pickup)
        return self._create_task(c.id, pickup, dropoff, label)

    def _maybe_generate_tasks(self) -> None:
        if self.task_mode != "arrival":
            return
        self._generate_import_export_tasks()

    # ------------------------------------------------------------------
    # Events
    # ------------------------------------------------------------------
    def log_event(self, event_type: str, message: str, severity: str = "info", agv_id: str = "") -> dict:
        ts = self._clock()
        if severity == "info":
            ev = {
                "id": str(uuid.uuid4())[:8],
                "type": event_type,
                "message": message,
                "severity": severity,
                "agv_id": agv_id,
                "timestamp": ts,
            }
            self.event_log.append(ev)
            return ev

        # Exceptions: emit a given (type, agv_id) notification at most once
        # while it is unresolved. If the same one is already open, merge the
        # recurrence into it rather than appending a duplicate that would
        # spam the notification bell and pile up in full-run reports.
        return self._emit_or_merge_exception(event_type, message, severity, agv_id, ts)

    def _emit_or_merge_exception(self, event_type: str, message: str, severity: str, agv_id: str, ts: float) -> dict:
        key = (event_type, agv_id)
        open_ev = self._open_exceptions.get(key)
        if open_ev is not None:
            open_ev["count"] = open_ev.get("count", 1) + 1
            open_ev["last_seen"] = ts
            open_ev["message"] = message
            open_ev["severity"] = severity
            return open_ev

        ev = {
            "id": str(uuid.uuid4())[:8],
            "type": event_type,
            "message": message,
            "severity": severity,
            "agv_id": agv_id,
            "timestamp": ts,
            "count": 1,
            "first_seen": ts,
            "last_seen": ts,
        }
        self._open_exceptions[key] = ev
        self.event_log.append(ev)
        self.exception_log.append(ev)
        return ev

    def _close_resolved_exceptions(self) -> None:
        """Release open exceptions whose underlying condition has cleared, so
        a genuinely new episode is free to reopen (and be reported once)."""
        now = self._clock()
        agvs = {a.id: a for a in self.fleet.get_all_agvs() if not a.is_crane}
        for key in list(self._open_exceptions):
            etype, agv_id = key
            open_ev = self._open_exceptions.get(key)
            if open_ev is None:
                continue

            agv = agvs.get(agv_id)
            resolved = False
            if etype == "stuck":
                # Stuck clears as soon as the AGV moves again or is no longer
                # en route.
                resolved = agv is None or agv.status != AGVStatus.EN_ROUTE
            elif etype in ("low_battery", "recharge", "alert", "task_paused_low_battery", "battery_depleted", "agv_disabled"):
                # Battery-family conditions clear on charge / recovery.
                if agv is None:
                    resolved = True
                elif agv.status == AGVStatus.CHARGING or agv.battery > self.anomaly_detector.low_battery_threshold + 5.0:
                    resolved = True
            else:
                # Generic notifications (congestion, reroute thrashing, rescue,
                # etc.) self-cooldown in the detector; let them reopen after
                # that cooldown window instead of staying latched forever.
                resolved = now - open_ev.get("last_seen", now) >= 60.0

            if resolved:
                self._open_exceptions.pop(key, None)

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

        result = self.fleet.assign_task(
            agv_id, task_id, task.pickup_node, task.dropoff_node,
            enforce_battery=(source != "assigned"),
        )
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
            return float("inf")
        return math.sqrt((agv.x - target.x) ** 2 + (agv.y - target.y) ** 2)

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

    def _route_weak_idle_agvs(self) -> None:
        """Break the 'weak-idle productive dead-zone'.

        An idle AGV can be simultaneously too weak to do the available work
        (auto-assign rejects it on trip affordability) while being above the
        auto-route-to-charge / crane-tow floor — so it would otherwise sit idle
        forever doing nothing. This routes such an AGV to a charger to top up —
        but ONLY when a single full charge could cover the cheapest pending
        trip (min_needed ≤ 100). If even a fully charged AGV can't do the work,
        the task set itself is infeasible and pumping the battery is pointless,
        so healthy AGVs are left idle instead of being swept into a charger.
        AGVs that can't even reach a charger with their current battery are
        flagged DISABLED so the existing crane auto-rescue tows them. Runs only
        when there's actually unaffordable work pending (no proactive top-up
        otherwise).
        """
        pending = self.task_mgr.pending_tasks()
        if not pending:
            return

        # Group pending trips by pickup->dropoff so we evaluate each unique
        # (source->destination) leg once instead of once per pending task.
        legs: dict[tuple[str, str], None] = {}
        for t in pending:
            legs.setdefault((t.pickup_node, t.dropoff_node), None)

        for agv in self.fleet.get_all_agvs():
            if agv.is_crane or agv.status != AGVStatus.IDLE:
                continue
            if agv.battery <= self.fleet.charge_return_threshold:
                # The fleet's idle branch already handles routing/flagging these.
                continue
            # Can it already do any distinct pending trip? Then normal
            # auto-assign dispatches it — leave it alone.
            min_needed = float("inf")
            workable = False
            for (pk, do) in legs:
                cost = self.fleet.full_trip_battery_cost(agv.id, pk, do)
                if cost is None:
                    continue
                if agv.battery >= cost:
                    workable = True
                    break
                min_needed = min(min_needed, cost)
            if workable or min_needed == float("inf"):
                continue
            # A top-up only helps when a single full charge can actually cover
            # the cheapest pending trip. If even 100% can't (min_needed > 100),
            # the work itself is infeasible — pumping this AGV's battery for it
            # is pointless (and previously swept healthy 80-100% AGVs into the
            # charger). Leave it idle.
            if min_needed > 100.0:
                continue
            # Weak AND idle: send it to a charger to recover.
            if self.fleet.route_to_charge(agv.id):
                self.log_event(
                    "recharge",
                    f"{agv.id} too weak for pending work ({agv.battery:.0f}%) — routing to charger {agv.charge_target}",
                    "warning",
                    agv.id,
                )
                continue
            # Can't reach any free charger with its current battery. This AGV is
            # still ABOVE the charge-return threshold, so it's not actually out
            # of battery — don't disable it for crane rescue. Leave it idle:
            # auto-assign will dispatch it once feasible work appears, and the
            # normal below-threshold branches handle genuine low-battery cases.
            continue

    def _hot_nodes(self) -> dict:
        """Per-node planned-traffic pressure: sum of incident edge congestion.

        Injected as facts so the Prolog KB can charge a virtual distance
        penalty for dispatching into a congested pickup zone. Mirrored
        undirected edges appear twice in graph.edges as the SAME Edge object,
        so they are counted once via object identity — otherwise every
        bidirectional lane would silently double its penalty.
        """
        levels: dict[str, int] = {}
        seen: set[int] = set()
        for (a, b), edge in self.graph.edges.items():
            if id(edge) in seen:
                continue
            seen.add(id(edge))
            lvl = getattr(edge, "congestion", 0)
            if lvl > 0:
                levels[a] = levels.get(a, 0) + lvl
                levels[b] = levels.get(b, 0) + lvl
        return levels

    def _dispatch_distances(self, agvs: list, pending_tasks: list) -> dict:
        """Real road-network metres per (agv_id, pickup_node) for this round.

        Idle AGVs get true congestion-aware path lengths from their current
        node — matching what routing will actually drive in a strictly
        one-way yard, where crow-flies "nearest" is often not nearest by
        road. Non-idle AGVs keep the cheap straight-line estimate because
        they cannot be chosen anyway. Searches are memoised per node pair;
        unreachable pairs get a large sentinel so they sort last but stay
        finite and visible in the eligibility trace.
        """
        search = (
            self.graph.dijkstra
            if self.fleet.search_algorithm == "dijkstra"
            else self.graph.astar
        )
        memo: dict[tuple[str, str], float] = {}

        def pair_len(a: str, b: str) -> float:
            key = (a, b)
            if key not in memo:
                res = search(a, b)
                memo[key] = res.cost if res.path else float("inf")
            return memo[key]

        pickups = {t.pickup_node for t in pending_tasks}
        out: dict[tuple[str, str], float] = {}
        UNREACHABLE = 1_000_000.0
        for agv in agvs:
            start = agv.current_node or ""
            idle = getattr(agv.status, "value", agv.status) == "idle"
            usable = bool(start) and start in self.graph.nodes
            for p in pickups:
                n = self.graph.nodes.get(p)
                if n is None:
                    continue
                dx, dy = agv.x - n.x, agv.y - n.y
                euclid = (dx * dx + dy * dy) ** 0.5
                if usable and idle:
                    d = pair_len(start, p)
                    if d == float("inf"):
                        d = UNREACHABLE + euclid
                else:
                    d = euclid
                out[(agv.id, p)] = round(d, 3)
        return out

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
            # No free AGVs is a normal capacity condition, NOT a Prolog failure.
            # Record it as a distinct outcome so the UI shows "awaiting capacity"
            # instead of a red "failed" tick, and so no misleading
            # "prolog_unavailable" warning is emitted.
            self._prolog_last = {
                "ok": True,
                "outcome": "no_idle_agv",
                "source": kind,
                "error": None,
                "decisions": [],
                "trace": {"candidates": [], "rejected": []},
            }
            self._record_prolog_round(self._prolog_last, pending_tasks)
            return

        # Pass the whole non-crane fleet so the KB (and the eligibility trace)
        # can see why busy / low-battery AGVs are skipped.
        agvs = [a for a in self.fleet.get_all_agvs() if not a.is_crane]
        result = prolog_dispatch(
            agvs,
            pending_tasks,
            self.graph,
            self.config.battery_threshold,
            hot_nodes=self._hot_nodes(),
            source=kind,
            congestion_penalty_per_m=self.prolog_tuning["congestion_penalty_per"],
            distances=self._dispatch_distances(agvs, pending_tasks),
        )
        result["outcome"] = "error" if not result.get("ok") else "dispatched"
        self._prolog_last = result
        self._record_prolog_round(result, pending_tasks)

    def _record_prolog_round(self, result: dict, pending_tasks: list = ()) -> None:
        """Append a compact snapshot of one dispatch round to the history."""
        self.prolog_history.append(
            {
                "sim_time": round(self.sim_time, 1),
                "wall_clock": time.time(),
                "source": result.get("source", "dispatch"),
                "outcome": result.get("outcome", "error" if not result.get("ok") else "dispatched"),
                "ok": bool(result.get("ok")),
                "elapsed_ms": result.get("elapsed_ms"),
                "error": result.get("error"),
                "decisions": result.get("decisions", []),
            }
        )

        if not result["ok"]:
            # A real Prolog failure — NOT the benign "no idle AGVs" capacity
            # state (that path sets ok=True, outcome='no_idle_agv' and never
            # reaches here). While tasks stay pending with no idle AGVs this
            # path runs every assignment round (~1s sim time) — refire the
            # warning at most once a minute so the log/bell aren't flooded.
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

    def _task_container(self, task_id: str) -> Optional[str]:
        """Resolve the container bound to a move-task (empty string -> None)."""
        if not task_id:
            return None
        task = self.task_mgr.get_task(task_id)
        return task.container_id if task else None

    def handle_low_battery_reassignment(self, task_id: str, low_battery_agv_id: str) -> None:
        task = self.task_mgr.get_task(task_id)
        if task is None:
            return

        # If the AGV was already carrying the container when it was interrupted,
        # "drop at current location": leave the container where the AGV stopped
        # and continue the SAME move-task from there. This keeps the discrete
        # ledger conserved (the container is never lost or double-counted).
        if task.container_id:
            agv = self.fleet.get_agv(low_battery_agv_id)
            c = self.ledger.containers.get(task.container_id)
            if agv is not None and c is not None and c.status == "in_transit":
                where = agv.current_node or task.pickup_node
                self.ledger.drop_at_current(task.container_id, where)
                task.pickup_node = where
                self.log_event(
                    "container_requeued",
                    f"{task.container_id} dropped at {where}, {task_id} continues there",
                    "warning",
                    low_battery_agv_id,
                )

        if not self.task_mgr.requeue_task(task_id):
            return

        # Recovery rounds go through the same Prolog KB as normal dispatch —
        # the requeued task is dispatched as a single-task round and the KB's
        # rules (cost, tie-break) pick the replacement AGV,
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
                via = (
                    "via Prolog recovery round"
                    if getattr(self, "_prolog_last", {}).get("ok")
                    else "via fallback (Prolog unavailable)"
                )
                self.log_event(
                    "task_reassigned",
                    f"{task_id} reassigned from {low_battery_agv_id} to {winner} {via}",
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
        # Warm-start the (non-arrival) default mode with a batch of bounded
        # import/export arrivals that immediately get a staging move-task.
        n = max(3, int(len(self.fleet.get_all_agvs()) * 1.5))
        for _ in range(n):
            if self.config.task_count > 0 and self._tasks_created >= self.config.task_count:
                break
            c = self._spawn_new_arrival()
            if c is None:
                break
            self._create_next_hop(c)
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
            "containers_picked": self._containers_picked,
            "containers_dropped": self._containers_dropped,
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
            elif ev["type"] == "container_loaded":
                self._containers_picked += 1
                node = ev.get("node", "")
                cid = self._task_container(ev.get("task_id", ""))
                if cid and node:
                    self.ledger.pickup(cid, ev.get("agv_id", ""), node)
            elif ev["type"] == "container_dropped":
                self._containers_dropped += 1
                node = ev.get("node", "")
                cid = self._task_container(ev.get("task_id", ""))
                if cid and node:
                    self.ledger.drop(cid, node)
                    c = self.ledger.containers.get(cid)
                    if c and c.status == "in_port" and c.current_node == node and self.ledger.area_of(node) == c.exit_area:
                        self.ledger.exit_port(cid, node)
                        self.log_event("container_exited", f"{cid} ({c.kind}) left the port at {node}", "info")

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
            # After auto-assign has dispatched everything it can, route any
            # remaining weak idle AGVs to a charger (or to crane rescue if they
            # can't even reach one) so they never sit permanently in the
            # "too weak to work" dead-zone.
            self._route_weak_idle_agvs()

        # Anomaly detection every 5 sim-seconds
        if self._tick_count % 50 == 0:
            self._close_resolved_exceptions()
            agvs_data = [a.to_dict() for a in self.fleet.get_all_agvs()]
            anomalies = self.anomaly_detector.check(agvs_data, list(self.event_log)[-20:])
            for a in anomalies:
                self.log_event(a.type, a.message, a.severity, a.agv_id or "")

        return events

    # ------------------------------------------------------------------
    # State snapshots
    # ------------------------------------------------------------------
    def get_fleet_state(self) -> dict:
        threshold = self.fleet.charge_return_threshold
        agvs = [a.to_dict(threshold) for a in self.fleet.get_all_agvs()]
        return {
            "agvs": agvs,
            "active_tasks": len(self.task_mgr.active_tasks()),
            "pending_tasks": len(self.task_mgr.pending_tasks()),
            "recent_events": [e["message"] for e in list(self.event_log)[-10:]],
            "inventory": dict(self.ledger.stock),
            "container_flow": dict(self.ledger.throughput),
            "container_state": self.container_state(),
            "battery_threshold": threshold,
        }

    def counters(self) -> dict:
        return {
            "pending": len(self.task_mgr.pending_tasks()),
            "active": len(self.task_mgr.active_tasks()),
            "completed": len(self.task_mgr.completed_tasks()),
            "created": len(self.task_mgr.tasks),
            "en_route": sum(1 for a in self.fleet.agvs.values() if a.status == AGVStatus.EN_ROUTE),
            "containers_picked": self._containers_picked,
            "containers_dropped": self._containers_dropped,
        }

    @property
    def sim_time(self) -> float:
        return self.fleet.sim_time

    def container_counts(self) -> dict:
        return self.ledger.stock

    def container_state(self) -> dict:
        """Structured container workload snapshot for the UI: per-node stock,
        per-area occupancy, directed throughput, and boundary counters."""
        L = self.ledger
        return {
            "stock": dict(L.stock),
            "areas": dict(L.areas),
            "throughput": dict(L.throughput),
            "area_moves": dict(L.area_moves),
            "area_pickups": dict(L.area_pickups),
            "area_dropoffs": dict(L.area_dropoffs),
            "node_pickups": dict(L.node_pickups),
            "node_dropoffs": dict(L.node_dropoffs),
            "counters": dict(L.counters),
            "in_transit": L.in_transit_count(),
            "outbound": L.outbound_count(),
        }
