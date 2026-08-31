"""AGV model, simulation, and fleet management."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from enum import Enum
from typing import Optional

from .graph import PortGraph, Node, SearchResult


class AGVStatus(str, Enum):
    IDLE = "idle"
    EN_ROUTE = "en_route"
    CHARGING = "charging"
    DISABLED = "disabled"
    MAINTENANCE = "maintenance"


@dataclass
class AGV:
    id: str
    x: float
    y: float
    battery: float = 100.0
    speed: float = 1.0
    status: AGVStatus = AGVStatus.IDLE
    current_node: str = ""
    destination: str = ""
    current_task_id: Optional[str] = None
    path: list[str] = field(default_factory=list)
    path_index: int = 0
    pickup_path_index: int = -1
    loaded: bool = False
    priority: int = 1
    charge_target: str = ""
    is_crane: bool = False
    tow_target_id: str = ""
    towing_agv_id: str = ""
    _stalled_since: Optional[float] = None
    _waiting_notified: bool = False
    _last_replan_s: float = -1e12
    # Crane-only: after a failed rescue (no reachable charging station) the crane
    # backs off for a while instead of hot-looping dispatch->fail every tick.
    _rescue_backoff_until: float = -1e12

    def charging_state(self) -> str:
        if self.status == AGVStatus.CHARGING:
            return "charging"
        if self.charge_target:
            return "routing_to_station"
        return "not_charging"

    def to_dict(self, rescuable_threshold: Optional[float] = None) -> dict:
        rescuable = bool(rescuable_threshold is not None) and (
            self.status == AGVStatus.DISABLED
            or (self.status == AGVStatus.IDLE and self.battery <= rescuable_threshold)
        )
        return {
            "id": self.id,
            "x": round(self.x, 1),
            "y": round(self.y, 1),
            "battery": round(self.battery, 1),
            "speed": self.speed,
            "status": self.status.value,
            "is_crane": self.is_crane,
            "towing": self.towing_agv_id,
            "is_charging": self.status == AGVStatus.CHARGING,
            "charging_state": self.charging_state(),
            "charging_station_destination": self.charge_target or "",
            "current_node": self.current_node,
            "destination": self.destination,
            "current_task_id": self.current_task_id,
            "path": self.path,
            "path_index": self.path_index,
            "pickup_path_index": self.pickup_path_index,
            "loaded": self.loaded,
            "priority": self.priority,
            "rescuable": rescuable,
        }


class FleetManager:
    def __init__(
        self,
        graph: PortGraph,
        *,
        agv_count: int = 12,
        crane_count: int = 2,
        battery_threshold: float = 35.0,
        charge_rate: float = 8.0,
        battery_drain_rate: float = 0.15,
        agv_speed: float = 2.0,
        search_algorithm: str = "astar",
        enabled_charging_stations: Optional[list[str]] = None,
        reservation_margin_s: float = 6.0,
    ) -> None:
        self.graph = graph
        self.agvs: dict[str, AGV] = {}
        # node_id -> [(start_t, end_t, agv_id)] in simulation seconds
        self.reservation_table: dict[str, list[tuple[float, float, str]]] = {}
        self._congested_edges: set[tuple[str, str]] = set()
        self.sim_time: float = 0.0
        self.pixels_per_sec = 3.0
        self.battery_drain_rate_per_sec = battery_drain_rate
        self.charge_rate_per_sec = charge_rate
        self.charging_route_battery_reserve = 0.5
        self.charge_return_threshold = battery_threshold
        self.search_algorithm = search_algorithm
        self.reservation_margin_s = reservation_margin_s
        self.enabled_charging_stations: Optional[set[str]] = (
            set(enabled_charging_stations) if enabled_charging_stations else None
        )
        # Cumulative battery percentage drained across the fleet — a proxy for
        # energy consumption that feeds the planning tool's cost KPIs.
        self.total_energy_drain: float = 0.0
        # Cranes only queue behind *moving* AGVs. A non-target vehicle that has
        # been stuck on the lane longer than this is passed (driven around), so
        # a stranded/disabled AGV can never permanently roadblock a rescue.
        self.non_moving_grace = 4.0
        self._agv_count = agv_count
        self._crane_count = crane_count
        self._agv_speed = agv_speed
        self._init_fleet()

    def _init_fleet(self) -> None:
        starting_nodes = ["M-0", "M-2", "M-5", "M-9", "S-0", "S-4", "S-7", "S-9"]
        for i in range(self._agv_count):
            node_id = starting_nodes[i % len(starting_nodes)]
            node = self.graph.nodes[node_id]
            agv = AGV(
                id=f"AGV-{i+1:02d}",
                x=node.x,
                y=node.y,
                current_node=node_id,
                battery=85.0 + (i * 2) % 15,
                speed=self._agv_speed,
            )
            self.agvs[agv.id] = agv

        crane_nodes = ["M-4", "S-6"]
        for i in range(self._crane_count):
            node_id = crane_nodes[i % len(crane_nodes)]
            node = self.graph.nodes[node_id]
            crane = AGV(
                id=f"CRANE-{i+1}",
                x=node.x,
                y=node.y,
                current_node=node_id,
                battery=100.0,
                speed=2.5,
                is_crane=True,
            )
            self.agvs[crane.id] = crane

    def get_agv(self, agv_id: str) -> Optional[AGV]:
        return self.agvs.get(agv_id)

    def get_all_agvs(self) -> list[AGV]:
        return list(self.agvs.values())

    def idle_agvs(self) -> list[AGV]:
        return [
            a for a in self.agvs.values()
            if a.status == AGVStatus.IDLE and a.battery > self.charge_return_threshold and not a.is_crane
        ]

    def update_congestion(self) -> None:
        edge_counts: dict[tuple[str, str], int] = {}
        for agv in self.agvs.values():
            if agv.path and agv.path_index < len(agv.path) - 1:
                for i in range(agv.path_index, len(agv.path) - 1):
                    key = (agv.path[i], agv.path[i + 1])
                    edge_counts[key] = edge_counts.get(key, 0) + 1
        # Clear congestion from edges AGVs have left before applying new counts;
        # otherwise stale counts accumulate forever and skew routing.
        for key in self._congested_edges - edge_counts.keys():
            # Setting congestion on a removed/missing edge is a silent no-op,
            # so drop the stale key explicitly to keep the set bounded.
            self.graph.set_congestion(key[0], key[1], 0)
        # Only track edges that still exist in the graph (removed edges would
        # otherwise linger in _congested_edges forever as a leak).
        self._congested_edges = {k for k in edge_counts if k in self.graph.edges}
        for (n1, n2), count in edge_counts.items():
            self.graph.set_congestion(n1, n2, count)

    def _search(self, start_node: str, end_node: str, agv_id: str, agv_speed: float) -> Optional[SearchResult]:
        """Run the configured search algorithm against the live graph."""
        search = self.graph.dijkstra if self.search_algorithm == "dijkstra" else self.graph.astar
        return search(
            start_node,
            end_node,
            reservation_table=self.reservation_table,
            reserved_by=agv_id,
            now=self.sim_time,
            px_speed=self.pixels_per_sec * max(agv_speed, 0.1),
            reservation_margin_s=self.reservation_margin_s,
        )

    def _snap_to_current_node(self, agv: AGV) -> None:
        """Align live x,y with the node-based model.

        When a path is replaced while the AGV is mid-edge (low-battery charge
        reroute, manual replan), current_node is the last node reached but x,y
        can still be between nodes. Leaving x,y where it is makes the movement
        step cut across the yard off-road; snapping keeps the AGV on the road.
        """
        node = self.graph.nodes.get(agv.current_node)
        if node is not None:
            agv.x = node.x
            agv.y = node.y

    def plan_path(self, agv_id: str, start_node: str, end_node: str) -> Optional[SearchResult]:
        agv = self.agvs.get(agv_id)
        if agv is None:
            return None
        self.update_congestion()
        return self._search(start_node, end_node, agv_id, agv.speed)

    def assign_task(self, agv_id: str, task_id: str, pickup_node: str, dropoff_node: str, enforce_battery: bool = True) -> Optional[SearchResult]:
        agv = self.agvs.get(agv_id)
        if (
            agv is None
            or agv.is_crane
            or agv.status in (AGVStatus.MAINTENANCE, AGVStatus.DISABLED)
            or agv.battery <= self.charge_return_threshold
        ):
            return None

        # Plan: current position → pickup → dropoff
        to_pickup = self.plan_path(agv_id, agv.current_node, pickup_node)
        if not to_pickup or not to_pickup.path:
            return None
        to_dropoff = self.plan_path(agv_id, pickup_node, dropoff_node)
        if not to_dropoff or not to_dropoff.path:
            return None

        # Concatenate paths (avoid duplicate pickup node)
        full_path = to_pickup.path[:-1] + to_dropoff.path
        combined_cost = to_pickup.cost + to_dropoff.cost

        # Battery-affordability guard: don't dispatch an AGV that cannot even
        # complete the trip. This is a coarse pre-flight check only — it does NOT
        # demand the AGV also have enough left to drive home from the dropoff.
        # Requiring trip + return-to-charger is too strict: idle AGVs that can
        # clearly do the work get rejected as "unavailable" at the tail of a
        # move, even though the runtime low-battery pause routes the AGV to a
        # charger (or a crane rescues it) once it runs low. AGVs pass through
        # one another now, so a low-battery AGV can never become a roadblock.
        #
        # A user explicitly picking an AGV from the Tasks page has opted in to
        # whatever that AGV can physically do. Many delivery legs are genuinely
        # expensive (40-75% battery); blocking those finite, user-chosen
        # assignments that can't afford the full trip keeps returning a
        # misleading "No valid path or AGV available" for plainly idle AGVs.
        # The hard floor above (battery <= charge_return_threshold) still stops
        # a dead AGV, and the runtime low-battery pause + crane rescue recover
        # an AGV that runs dry mid-trip. So skip the affordability check on the
        # manual (source="assigned") path only.
        if enforce_battery:
            trip_needed = self._battery_needed_for_path(agv, full_path)
            # _battery_needed_for_path already includes the charging reserve, so
            # a single compare keeps every affordability check consistent.
            if agv.battery < trip_needed:
                return None

        agv.status = AGVStatus.EN_ROUTE
        agv.current_task_id = task_id
        agv._stalled_since = None
        agv.path = full_path
        agv.path_index = 0
        agv.pickup_path_index = len(to_pickup.path) - 1
        agv.loaded = False
        self._snap_to_current_node(agv)
        agv.destination = dropoff_node
        agv.charge_target = ""
        self._reserve_path(agv_id, full_path)

        return SearchResult(
            path=full_path,
            cost=combined_cost,
            nodes_expanded=to_pickup.nodes_expanded + to_dropoff.nodes_expanded,
            planning_time_ms=to_pickup.planning_time_ms + to_dropoff.planning_time_ms,
            steps=to_pickup.steps + to_dropoff.steps,
            algorithm="A*" if self.search_algorithm == "astar" else "Dijkstra",
        )

    def full_trip_battery_cost(self, agv_id: str, pickup_node: str, dropoff_node: str) -> Optional[float]:
        """Battery needed for the full current→pickup→dropoff trip, or None when
        this AGV could not be dispatched (crane/status/battery floor or no
        reachable path). Mirrors the affordability leg of ``assign_task``
        WITHOUT mutating the AGV. ``can_afford_task`` is just this value against
        the AGV's battery.
        """
        agv = self.agvs.get(agv_id)
        if (
            agv is None
            or agv.is_crane
            or agv.status in (AGVStatus.MAINTENANCE, AGVStatus.DISABLED)
            or agv.battery <= self.charge_return_threshold
        ):
            return None
        to_pickup = self.plan_path(agv_id, agv.current_node, pickup_node)
        if not to_pickup or not to_pickup.path:
            return None
        to_dropoff = self.plan_path(agv_id, pickup_node, dropoff_node)
        if not to_dropoff or not to_dropoff.path:
            return None
        full_path = to_pickup.path[:-1] + to_dropoff.path
        return self._battery_needed_for_path(agv, full_path)

    def can_afford_task(self, agv_id: str, pickup_node: str, dropoff_node: str) -> bool:
        """Whether this AGV could be dispatched on the given pickup→dropoff trip.

        Mirrors the affordability leg of ``assign_task`` (reachable path both
        ways AND enough battery to cover the full trip + reserve) WITHOUT
        mutating the AGV. Used to decide whether an idle AGV is genuinely
        workable or is sitting in the "too weak to work, too weak to charge"
        dead-zone. The manual-dispatch relaxation (enforce_battery=False) does
        NOT apply here: weak AGVs shouldn't be considered "capable" just because
        a user could force-assign them.
        """
        needed = self.full_trip_battery_cost(agv_id, pickup_node, dropoff_node)
        if needed is None:
            return False
        agv = self.agvs[agv_id]
        return agv.battery >= needed

    def is_rescuable(self, target: AGV) -> bool:
        """Whether an AGV qualifies for a crane tow right now.

        Mirrors the ``rescuable`` flag exposed in ``AGV.to_dict`` and always
        reads the live (adjustable) charge threshold, so it can never drift
        from what the UI shows.
        """
        return target.status == AGVStatus.DISABLED or (
            target.status == AGVStatus.IDLE and target.battery <= self.charge_return_threshold
        )

    def dispatch_crane(self, crane_id: str, target_id: str) -> tuple[bool, str]:
        """Manually command a crane to rescue a specific AGV.

        Reuses the same approach->hook->tow state machine as the automatic
        rescue: set the crane's tow_target, path to the target, and let
        ``_tick_crane`` take over from there. Returns (ok, message).
        """
        crane = self.agvs.get(crane_id)
        target = self.agvs.get(target_id)
        if crane is None or not crane.is_crane:
            return False, f"{crane_id} is not a crane"
        if target is None or target.is_crane:
            return False, f"{target_id} is not a towable AGV"
        if crane.tow_target_id or crane.towing_agv_id:
            return False, f"{crane.id} is already towing/dispatched"
        if not self.is_rescuable(target):
            return (
                False,
                f"{target.id} ({target.status.value}, {target.battery:.0f}%) is not in need of a crane "
                f"(only disabled or idle at/below the {self.charge_return_threshold:.0f}% charge threshold)",
            )
        path = self.plan_path(crane_id, crane.current_node, target.current_node)
        if not path or not path.path:
            return False, f"No route from {crane.id} to {target.id}"
        crane.tow_target_id = target.id
        crane.path = path.path
        crane.path_index = 0
        crane.destination = target.current_node
        crane.status = AGVStatus.EN_ROUTE
        crane._rescue_backoff_until = -1e12
        self._reserve_path(crane_id, path.path)
        return True, f"{crane.id} dispatched to rescue {target.id} at {target.current_node}"

    def charging_stations(self) -> list[str]:
        stations = [node.id for node in self.graph.nodes.values() if node.node_type == "charging"]
        if self.enabled_charging_stations is None:
            return stations
        return [s for s in stations if s in self.enabled_charging_stations]

    def _path_distance(self, path: list[str]) -> float:
        if len(path) < 2:
            return 0.0
        total = 0.0
        for i in range(1, len(path)):
            n1 = self.graph.nodes.get(path[i - 1])
            n2 = self.graph.nodes.get(path[i])
            if n1 is None or n2 is None:
                continue
            total += math.sqrt((n2.x - n1.x) ** 2 + (n2.y - n1.y) ** 2)
        return total

    def _battery_needed_for_path(self, agv: AGV, path: list[str]) -> float:
        distance = self._path_distance(path)
        speed = max(agv.speed, 0.1) * self.pixels_per_sec
        travel_seconds = distance / speed
        return (travel_seconds * self.battery_drain_rate_per_sec) + self.charging_route_battery_reserve

    def occupied_charging_stations(self) -> set[str]:
        """Station ids that are committed: being charged at, routed to, or towed toward."""
        occupied: set[str] = set()
        for a in self.agvs.values():
            if a.charge_target:
                occupied.add(a.charge_target)
            if a.is_crane and a.towing_agv_id and a.path:
                occupied.add(a.path[-1])
        return occupied

    def free_charging_stations(self) -> list[str]:
        occupied = self.occupied_charging_stations()
        return [s for s in self.charging_stations() if s not in occupied]

    def route_to_charge(self, agv_id: str, station_id: Optional[str] = None) -> Optional[SearchResult]:
        agv = self.agvs.get(agv_id)
        if agv is None:
            return None

        candidates = [station_id] if station_id else self.free_charging_stations()
        candidates = [c for c in candidates if c]
        if not candidates:
            return None

        self.update_congestion()
        best_result: Optional[SearchResult] = None
        best_station = ""
        for station in candidates:
            result = self._search(agv.current_node, station, agv.id, agv.speed)
            if not result.path:
                continue
            required_battery = self._battery_needed_for_path(agv, result.path)
            if agv.battery < required_battery:
                continue
            if best_result is None or result.cost < best_result.cost:
                best_result = result
                best_station = station

        if best_result is None:
            return None

        self._snap_to_current_node(agv)
        agv.path = best_result.path
        agv.path_index = 0
        agv.destination = best_station
        agv.charge_target = best_station
        agv._stalled_since = None
        agv.status = AGVStatus.EN_ROUTE
        self._reserve_path(agv_id, best_result.path)
        return best_result

    def replan(self, agv_id: str, pickup_node: Optional[str] = None) -> Optional[SearchResult]:
        agv = self.agvs.get(agv_id)
        if agv is None or not agv.destination:
            return None
        self.update_congestion()
        if pickup_node:
            to_pickup = self.plan_path(agv_id, agv.current_node, pickup_node)
            if not to_pickup or not to_pickup.path:
                return None
            to_dropoff = self.plan_path(agv_id, pickup_node, agv.destination)
            if not to_dropoff or not to_dropoff.path:
                return None
            full_path = to_pickup.path[:-1] + to_dropoff.path
            result = SearchResult(
                path=full_path,
                cost=to_pickup.cost + to_dropoff.cost,
                nodes_expanded=to_pickup.nodes_expanded + to_dropoff.nodes_expanded,
                planning_time_ms=to_pickup.planning_time_ms + to_dropoff.planning_time_ms,
                steps=to_pickup.steps + to_dropoff.steps,
                algorithm="A*" if self.search_algorithm == "astar" else "Dijkstra",
            )
        else:
            result = self._search(agv.current_node, agv.destination, agv_id, agv.speed)
        if result and result.path:
            self._snap_to_current_node(agv)
            agv.path = result.path
            agv.path_index = 0
            self._reserve_path(agv_id, result.path)
        return result

    def _edge_length(self, a_id: str, b_id: str) -> float:
        a = self.graph.nodes.get(a_id)
        b = self.graph.nodes.get(b_id)
        if a is None or b is None:
            return 0.0
        return math.sqrt((b.x - a.x) ** 2 + (b.y - a.y) ** 2)

    def _clear_reservations(self, agv_id: str) -> None:
        for node_id in list(self.reservation_table.keys()):
            intervals = self.reservation_table[node_id]
            intervals = [iv for iv in intervals if iv[2] != agv_id]
            if intervals:
                self.reservation_table[node_id] = intervals
            else:
                del self.reservation_table[node_id]

    def _reserve_path(self, agv_id: str, path: list[str]) -> None:
        """Reserve time slots on each node based on simulated arrival/exit times."""
        self._clear_reservations(agv_id)
        agv = self.agvs.get(agv_id)
        if agv is None or not path:
            return
        speed_px = self.pixels_per_sec * max(agv.speed, 0.1)
        t = self.sim_time

        start_idx = min(agv.path_index, len(path) - 1)
        if len(path) - start_idx < 2:
            self.reservation_table.setdefault(path[-1], []).append((t, float("inf"), agv_id))
            return

        for i in range(start_idx, len(path) - 1):
            arrive_next = t + self._edge_length(path[i], path[i + 1]) / speed_px
            self.reservation_table.setdefault(path[i], []).append((t, arrive_next, agv_id))
            t = arrive_next
        self.reservation_table.setdefault(path[-1], []).append((t, float("inf"), agv_id))

    def _occupied_nodes(
        self,
        except_id: str = "",
        exclude: Optional[set[str]] = None,
        for_crane: bool = False,
    ) -> set[str]:
        """Node ids currently occupied by blocking vehicles.

        One-way lanes make queueing deadlock-free: a follower simply holds at its
        current node until the leader vacates the next node. Only actively moving
        (EN_ROUTE) or disabled vehicles block the lane; idle/charging vehicles are
        parked off-route in spurs or block faces and must not gridlock the loop.
        The mover excludes itself; cranes also exclude the AGV they target/tow.

        For cranes, a non-target vehicle is only a barrier while it is actively
        moving or has been stalled for less than `non_moving_grace` seconds. Once
        that grace elapses the crane drives around it, so a stranded AGV can never
        permanently block a rescue line.
        """
        occupied: set[str] = set()
        for a in self.agvs.values():
            if a.id == except_id:
                continue
            if exclude and a.id in exclude:
                continue
            if a.status not in (AGVStatus.EN_ROUTE, AGVStatus.DISABLED):
                continue
            if for_crane:
                if a.status == AGVStatus.DISABLED:
                    stalled = a._stalled_since
                    if stalled is None or self.sim_time - stalled >= self.non_moving_grace:
                        continue
                elif a._stalled_since is not None:
                    if self.sim_time - a._stalled_since >= self.non_moving_grace:
                        continue
            if a.current_node:
                occupied.add(a.current_node)
        return occupied

    def _advance_crane(self, crane: AGV, dt: float) -> bool:
        """Move a crane one step along its path; True once it reaches the final node."""
        if crane.path_index >= len(crane.path) - 1:
            return True
        target_node_id = crane.path[crane.path_index + 1]
        target = self.graph.nodes[target_node_id]
        dx = target.x - crane.x
        dy = target.y - crane.y
        dist = math.sqrt(dx * dx + dy * dy)
        step = crane.speed * self.pixels_per_sec * dt
        if dist <= step:
            if target_node_id in self._occupied_nodes(
                except_id=crane.id,
                exclude={crane.tow_target_id, crane.towing_agv_id},
                for_crane=True,
            ):
                return False
            crane.x = target.x
            crane.y = target.y
            crane.current_node = target_node_id
            crane.path_index += 1
            return crane.path_index >= len(crane.path) - 1
        crane.x += (dx / dist) * step
        crane.y += (dy / dist) * step
        return False

    def _release_crane(self, crane: AGV) -> None:
        towed = self.agvs.get(crane.towing_agv_id) if crane.towing_agv_id else None
        crane.tow_target_id = ""
        crane.towing_agv_id = ""
        crane.path = []
        crane.path_index = 0
        crane.destination = ""
        crane.status = AGVStatus.IDLE
        crane._waiting_notified = False
        if towed is not None:
            towed.towing_agv_id = ""
        self._clear_reservations(crane.id)

    def _nearest_charging_path(self, crane: AGV, start_node: str) -> Optional[list[str]]:
        self.update_congestion()
        best_path: Optional[list[str]] = None
        best_cost: Optional[float] = None
        for station in self.free_charging_stations():
            result = self._search(start_node, station, crane.id, crane.speed)
            if result and result.path and (best_cost is None or result.cost < best_cost):
                best_cost = result.cost
                best_path = result.path
        return best_path

    def _tick_crane(self, crane: AGV, dt: float) -> list[dict]:
        """Crane cars never drain; they auto-dispatch to disabled AGVs and tow them to a charging station."""
        events: list[dict] = []

        if crane.towing_agv_id:
            towed = self.agvs.get(crane.towing_agv_id)
            if towed is None or towed.status != AGVStatus.DISABLED:
                self._release_crane(crane)
                return events
            arrived = self._advance_crane(crane, dt)
            towed.x = crane.x
            towed.y = crane.y
            towed.current_node = crane.current_node
            if arrived:
                station = crane.current_node
                towed.status = AGVStatus.CHARGING
                towed._stalled_since = None
                towed.charge_target = station
                towed.destination = station
                self._release_crane(crane)
                events.append({
                    "type": "rescue_complete",
                    "message": f"{crane.id} towed {towed.id} to {station}",
                    "severity": "info",
                    "agv_id": crane.id,
                    "towed_id": towed.id,
                })
            return events

        if crane.tow_target_id:
            target = self.agvs.get(crane.tow_target_id)
            if target is None or target.status != AGVStatus.DISABLED:
                self._release_crane(crane)
                return events
            if crane.path_index >= len(crane.path) - 1:
                if not self.free_charging_stations():
                    if not getattr(crane, "_waiting_notified", False):
                        crane._waiting_notified = True
                        events.append({
                            "type": "rescue_waiting",
                            "message": f"{crane.id} waiting at {target.current_node} — no charging station free",
                            "severity": "info",
                            "agv_id": crane.id,
                        })
                    return events
                tow_path = self._nearest_charging_path(crane, target.current_node)
                if tow_path is None:
                    # No charging station is reachable from where the disabled
                    # AGV is stuck. Release the crane but back off for a while so
                    # it doesn't hot-loop dispatch->fail every single tick (which
                    # spams thousands of events and fills the log). Retry after
                    # the backoff — the yard may clear and a route may open up.
                    crane._rescue_backoff_until = self.sim_time + 30.0
                    crane._waiting_notified = False
                    events.append({
                        "type": "rescue_failed",
                        "message": f"{crane.id} cannot reach a charging station from {target.current_node} — will retry",
                        "severity": "warning",
                        "agv_id": crane.id,
                    })
                    self._release_crane(crane)
                    return events
                crane.path = tow_path
                crane.path_index = 0
                crane.towing_agv_id = target.id
                target.towing_agv_id = crane.id
                crane._waiting_notified = False
                self._reserve_path(crane.id, tow_path)
                events.append({
                    "type": "rescue_hooked",
                    "message": f"{crane.id} hooked {target.id} at {target.current_node}, towing to {crane.path[-1]}",
                    "severity": "info",
                    "agv_id": crane.id,
                })
            else:
                self._advance_crane(crane, dt)
            return events

        # Don't re-dispatch immediately after a failed-rescue backoff; otherwise
        # an unreachable target makes the crane loop dispatch->fail every tick.
        if self.sim_time < crane._rescue_backoff_until:
            return events

        claimed = {
            c.tow_target_id or c.towing_agv_id
            for c in self.agvs.values()
            if c.is_crane and (c.tow_target_id or c.towing_agv_id)
        }
        disabled = [a for a in self.agvs.values() if a.status == AGVStatus.DISABLED and a.id not in claimed]
        if disabled:
            # Pick the closest reachable target along the one-way lanes, not the
            # geometrically closest: with directed roads the shortest visible
            # path may be the wrong direction and block on another disabled AGV.
            best: Optional[tuple[float, AGV, SearchResult]] = None
            for target in disabled:
                path = self.plan_path(crane.id, crane.current_node, target.current_node)
                if path and path.path and (best is None or path.cost < best[0]):
                    best = (path.cost, target, path)
            if best is not None:
                _, target, path = best
                crane.tow_target_id = target.id
                crane.path = path.path
                crane.path_index = 0
                crane.destination = target.current_node
                crane.status = AGVStatus.EN_ROUTE
                self._reserve_path(crane.id, path.path)
                events.append({
                    "type": "rescue_dispatched",
                    "message": f"{crane.id} dispatched to rescue {target.id} at {target.current_node}",
                    "severity": "warning",
                    "agv_id": crane.id,
                })
        return events

    def _disable_agv(self, agv: AGV) -> list[dict]:
        """Disable an AGV at 0% battery and release its resources."""
        agv.battery = 0.0
        agv.status = AGVStatus.DISABLED
        agv._stalled_since = self.sim_time
        agv.path = []
        agv.path_index = 0
        agv.destination = ""
        agv.charge_target = ""
        self._clear_reservations(agv.id)
        events: list[dict] = []
        if agv.current_task_id:
            events.append({
                "type": "task_paused_low_battery",
                "message": f"{agv.id} battery depleted while on {agv.current_task_id} — task paused",
                "severity": "warning",
                "agv_id": agv.id,
                "task_id": agv.current_task_id,
                "charging_station_destination": "",
            })
            agv.current_task_id = None
        events.append({
            "type": "battery_depleted",
            "message": f"{agv.id} battery depleted (0%). Vehicle disabled, awaiting rescue.",
            "severity": "critical",
            "agv_id": agv.id,
        })
        return events

    def tick(self, dt: float = 0.1) -> list[dict]:
        self.sim_time += dt
        events = []

        for agv in self.agvs.values():
            if agv.is_crane:
                events.extend(self._tick_crane(agv, dt))
                continue

            if agv.status == AGVStatus.EN_ROUTE and agv.path:
                if agv.battery <= 0.0:
                    events.extend(self._disable_agv(agv))
                    continue

                if agv.current_task_id and agv.battery <= self.charge_return_threshold and not agv.charge_target:
                    remaining = agv.path[agv.path_index:] if agv.path_index < len(agv.path) else []
                    can_finish_task = (
                        len(remaining) >= 2
                        and agv.battery >= self._battery_needed_for_path(agv, remaining)
                    )
                    if can_finish_task:
                        # Still enough charge to reach the dropoff — finish the
                        # task and charge afterwards instead of bouncing it.
                        pass
                    else:
                        paused_task_id = agv.current_task_id
                        agv.current_task_id = None
                        agv.path = []
                        agv.path_index = 0
                        agv.destination = ""
                        self._clear_reservations(agv.id)
                        charge_path = self.route_to_charge(agv.id)
                        if charge_path and charge_path.path:
                            events.append({
                                "type": "task_paused_low_battery",
                                "message": (
                                    f"{agv.id} battery at {agv.battery:.1f}% — paused {paused_task_id} "
                                    f"and routing to {agv.charge_target}"
                                ),
                                "severity": "warning",
                                "agv_id": agv.id,
                                "task_id": paused_task_id,
                                "charging_station_destination": agv.charge_target,
                            })
                        else:
                            if not self.free_charging_stations():
                                # All charging bays are busy, not a hardware
                                # failure. The task is already paused and the
                                # path cleared, so park the AGV as idle (no
                                # battery drain) and let the idle branch wait
                                # for a bay instead of disabling it.
                                agv.status = AGVStatus.IDLE
                                agv.current_task_id = None
                                agv.path = []
                                agv.path_index = 0
                                agv.destination = ""
                                events.append({
                                    "type": "task_paused_low_battery",
                                    "message": (
                                        f"{agv.id} battery at {agv.battery:.1f}% — paused {paused_task_id}, "
                                        "waiting for a free charging bay"
                                    ),
                                    "severity": "warning",
                                    "agv_id": agv.id,
                                    "task_id": paused_task_id,
                                    "charging_station_destination": "",
                                })
                            else:
                                agv.status = AGVStatus.DISABLED
                                agv._stalled_since = self.sim_time
                                events.append({
                                    "type": "task_paused_low_battery",
                                    "message": (
                                        f"{agv.id} battery at {agv.battery:.1f}% — paused {paused_task_id}, "
                                        "no reachable charging station — disabled, awaiting crane rescue"
                                    ),
                                    "severity": "critical",
                                    "agv_id": agv.id,
                                    "task_id": paused_task_id,
                                    "charging_station_destination": "",
                                })
                        continue

                agv.battery = max(0.0, agv.battery - (self.battery_drain_rate_per_sec * dt))
                self.total_energy_drain += self.battery_drain_rate_per_sec * dt
                if agv.battery <= 0.0:
                    events.extend(self._disable_agv(agv))
                    continue

                if agv.path_index < len(agv.path) - 1:
                    target_node_id = agv.path[agv.path_index + 1]
                    target = self.graph.nodes[target_node_id]
                    dx = target.x - agv.x
                    dy = target.y - agv.y
                    dist = math.sqrt(dx * dx + dy * dy)
                    step = agv.speed * self.pixels_per_sec * dt

                    # AGVs pass through one another: a mover always advances into
                    # its next node regardless of occupancy. One-way lanes make
                    # this safe by construction (co-travel is same-direction only),
                    # and it removes the queueing-hold that collapsed single-file
                    # convoys into deadlocks at high fleet counts. A mover even
                    # passes through a DISABLED AGV's node, so a stranded AGV can
                    # never sever the circulation loop.
                    if dist <= step:
                        agv._stalled_since = None
                        agv.x = target.x
                        agv.y = target.y
                        agv.current_node = target_node_id
                        agv.path_index += 1

                        if agv.path_index == agv.pickup_path_index and not agv.loaded and agv.current_task_id:
                            agv.loaded = True
                            events.append({
                                "type": "container_loaded",
                                "message": f"{agv.id} loaded container at {agv.current_node}",
                                "severity": "info",
                                "agv_id": agv.id,
                                "node": agv.current_node,
                                "task_id": agv.current_task_id,
                            })

                        if agv.path_index >= len(agv.path) - 1:
                            if agv.charge_target:
                                agv.status = AGVStatus.CHARGING
                                events.append({
                                    "type": "charging_started",
                                    "message": f"{agv.id} arrived at {agv.destination}, charging",
                                    "severity": "info",
                                    "agv_id": agv.id,
                                })
                            else:
                                if agv.loaded:
                                    agv.loaded = False
                                    events.append({
                                        "type": "container_dropped",
                                        "message": f"{agv.id} dropped container at {agv.destination}",
                                        "severity": "info",
                                        "agv_id": agv.id,
                                        "node": agv.destination,
                                        "task_id": agv.current_task_id or "",
                                    })
                                events.append({
                                    "type": "task_complete",
                                    "message": f"{agv.id} arrived at {agv.destination}",
                                    "severity": "info",
                                    "agv_id": agv.id,
                                })
                                agv.status = AGVStatus.IDLE
                                agv.current_task_id = None
                                agv.path = []
                                agv.path_index = 0
                                agv.destination = ""
                                self._clear_reservations(agv.id)
                    else:
                        agv._stalled_since = None
                        agv.x += (dx / dist) * step
                        agv.y += (dy / dist) * step

            elif agv.status == AGVStatus.CHARGING:
                agv.battery = min(100.0, agv.battery + (self.charge_rate_per_sec * dt))
                if agv.battery >= 100.0:
                    agv.status = AGVStatus.IDLE
                    agv.charge_target = ""
                    agv.destination = ""
                    agv.path = []
                    agv.path_index = 0
                    self._clear_reservations(agv.id)
                    events.append({
                        "type": "info",
                        "message": f"{agv.id} fully charged, back to idle",
                        "severity": "info",
                        "agv_id": agv.id,
                    })

            elif agv.status == AGVStatus.IDLE and agv.battery < self.charge_return_threshold:
                charge_path = self.route_to_charge(agv.id)
                if charge_path and charge_path.path:
                    events.append({
                        "type": "alert",
                        "message": f"{agv.id} routing to {agv.charge_target} (battery {agv.battery:.1f}%)",
                        "severity": "warning",
                        "agv_id": agv.id,
                    })
                elif not self.free_charging_stations():
                    # Every charging bay is busy — this isn't a hardware failure,
                    # just a full queue. An idle AGV drains nothing, so wait (and
                    # retry next tick) for a bay to free up instead of disabling.
                    events.append({
                        "type": "alert",
                        "message": f"{agv.id} battery at {agv.battery:.1f}% — waiting for a free charging bay",
                        "severity": "warning",
                        "agv_id": agv.id,
                    })
                else:
                    agv.status = AGVStatus.DISABLED
                    agv._stalled_since = self.sim_time
                    events.append({
                        "type": "agv_disabled",
                        "message": (
                            f"{agv.id} battery at {agv.battery:.1f}% with no reachable charging station — "
                            "disabled, awaiting crane rescue"
                        ),
                        "severity": "critical",
                        "agv_id": agv.id,
                    })

        return events
