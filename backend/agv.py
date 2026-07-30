"""AGV model, simulation, and fleet management."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from enum import Enum
from typing import Optional

from .graph import PortGraph, SearchResult


class AGVStatus(str, Enum):
    IDLE = "idle"
    EN_ROUTE = "en_route"
    CHARGING = "charging"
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
    priority: int = 1
    charge_target: str = ""

    def charging_state(self) -> str:
        if self.status == AGVStatus.CHARGING:
            return "charging"
        if self.charge_target:
            return "routing_to_station"
        return "not_charging"

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "x": round(self.x, 1),
            "y": round(self.y, 1),
            "battery": round(self.battery, 1),
            "battery_level": round(self.battery, 1),
            "speed": self.speed,
            "status": self.status.value,
            "is_charging": self.status == AGVStatus.CHARGING,
            "charging_state": self.charging_state(),
            "charging_station_destination": self.charge_target or "",
            "current_node": self.current_node,
            "destination": self.destination,
            "current_task_id": self.current_task_id,
            "path": self.path,
            "path_index": self.path_index,
            "priority": self.priority,
        }


class FleetManager:
    def __init__(self, graph: PortGraph) -> None:
        self.graph = graph
        self.agvs: dict[str, AGV] = {}
        self.reservation_table: dict[str, dict[str, str]] = {}
        self.pixels_per_sec = 3.0
        self.battery_drain_rate_per_sec = 0.45
        self.charge_rate_per_sec = 8.0
        self.charging_route_battery_reserve = 1.5
        self._init_fleet()

    def _init_fleet(self) -> None:
        starting_nodes = ["M-0", "M-2", "M-5", "M-9", "S-0", "S-4", "S-7", "S-9"]
        for i in range(8):
            node_id = starting_nodes[i]
            node = self.graph.nodes[node_id]
            agv = AGV(
                id=f"AGV-{i+1:02d}",
                x=node.x,
                y=node.y,
                current_node=node_id,
                battery=85.0 + (i * 2) % 15,
                speed=2.0,
            )
            self.agvs[agv.id] = agv

    def get_agv(self, agv_id: str) -> Optional[AGV]:
        return self.agvs.get(agv_id)

    def get_all_agvs(self) -> list[AGV]:
        return list(self.agvs.values())

    def idle_agvs(self) -> list[AGV]:
        return [a for a in self.agvs.values() if a.status == AGVStatus.IDLE and a.battery > 20.0]

    def update_congestion(self) -> None:
        edge_counts: dict[tuple[str, str], int] = {}
        for agv in self.agvs.values():
            if agv.path and agv.path_index < len(agv.path) - 1:
                for i in range(agv.path_index, len(agv.path) - 1):
                    key = (agv.path[i], agv.path[i + 1])
                    edge_counts[key] = edge_counts.get(key, 0) + 1
        for (n1, n2), count in edge_counts.items():
            self.graph.set_congestion(n1, n2, count)

    def plan_path(self, agv_id: str, start_node: str, end_node: str) -> Optional[SearchResult]:
        agv = self.agvs.get(agv_id)
        if agv is None:
            return None
        self.update_congestion()
        return self.graph.astar(start_node, end_node, reservation_table=self.reservation_table)

    def assign_task(self, agv_id: str, task_id: str, pickup_node: str, dropoff_node: str) -> Optional[SearchResult]:
        agv = self.agvs.get(agv_id)
        if agv is None or agv.status == AGVStatus.MAINTENANCE or agv.battery <= 20.0:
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

        agv.status = AGVStatus.EN_ROUTE
        agv.current_task_id = task_id
        agv.path = full_path
        agv.path_index = 0
        agv.destination = dropoff_node
        agv.charge_target = ""
        self._reserve_path(agv_id, full_path)

        return SearchResult(
            path=full_path,
            cost=combined_cost,
            nodes_expanded=to_pickup.nodes_expanded + to_dropoff.nodes_expanded,
            planning_time_ms=to_pickup.planning_time_ms + to_dropoff.planning_time_ms,
            steps=to_pickup.steps + to_dropoff.steps,
            algorithm="A*",
        )

    def charging_stations(self) -> list[str]:
        return [node.id for node in self.graph.nodes.values() if node.node_type == "charging"]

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

    def route_to_charge(self, agv_id: str, station_id: Optional[str] = None) -> Optional[SearchResult]:
        agv = self.agvs.get(agv_id)
        if agv is None:
            return None

        candidates = [station_id] if station_id else self.charging_stations()
        candidates = [c for c in candidates if c]
        if not candidates:
            return None

        self.update_congestion()
        best_result: Optional[SearchResult] = None
        best_station = ""
        for station in candidates:
            result = self.graph.astar(agv.current_node, station, reservation_table=self.reservation_table)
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

        agv.path = best_result.path
        agv.path_index = 0
        agv.destination = best_station
        agv.charge_target = best_station
        agv.status = AGVStatus.EN_ROUTE
        self._reserve_path(agv_id, best_result.path)
        return best_result

    def replan(self, agv_id: str, task_id: str) -> Optional[SearchResult]:
        agv = self.agvs.get(agv_id)
        if agv is None or not agv.destination:
            return None
        self.update_congestion()
        result = self.graph.astar(agv.current_node, agv.destination, reservation_table=self.reservation_table)
        if result and result.path:
            agv.path = result.path
            agv.path_index = 0
            self._reserve_path(agv_id, result.path)
        return result

    def _reserve_path(self, agv_id: str, path: list[str]) -> None:
        for i, node_id in enumerate(path):
            slot = str(i)
            self.reservation_table.setdefault(node_id, {})[slot] = agv_id

    def check_collision(self, agv_id: str, path: list[str]) -> Optional[str]:
        for i, node_id in enumerate(path):
            slot = str(i)
            if node_id in self.reservation_table:
                reserved_by = self.reservation_table[node_id].get(slot)
                if reserved_by and reserved_by != agv_id:
                    return reserved_by
        return None

    def tick(self, dt: float = 0.1) -> list[dict]:
        events = []

        for agv in self.agvs.values():
            if agv.status == AGVStatus.EN_ROUTE and agv.path:
                if agv.battery <= 0.0:
                    agv.battery = 0.0
                    agv.status = AGVStatus.IDLE
                    agv.path = []
                    agv.path_index = 0
                    agv.destination = ""
                    agv.charge_target = ""
                    if agv.current_task_id:
                        agv.current_task_id = None
                    events.append({
                        "type": "battery_depleted",
                        "message": f"{agv.id} battery depleted (0%). Vehicle stopped.",
                        "severity": "critical",
                        "agv_id": agv.id,
                    })
                    continue

                if agv.current_task_id and agv.battery <= 20.0 and not agv.charge_target:
                    paused_task_id = agv.current_task_id
                    agv.current_task_id = None
                    agv.path = []
                    agv.path_index = 0
                    agv.destination = ""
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
                        agv.status = AGVStatus.IDLE
                        events.append({
                            "type": "task_paused_low_battery",
                            "message": (
                                f"{agv.id} battery at {agv.battery:.1f}% — paused {paused_task_id}, "
                                "but no reachable charging station is available with current battery"
                            ),
                            "severity": "critical",
                            "agv_id": agv.id,
                            "task_id": paused_task_id,
                            "charging_station_destination": "",
                        })
                    continue

                agv.battery = max(0.0, agv.battery - (self.battery_drain_rate_per_sec * dt))
                if agv.battery <= 0.0:
                    agv.status = AGVStatus.IDLE
                    agv.path = []
                    agv.path_index = 0
                    agv.destination = ""
                    agv.charge_target = ""
                    if agv.current_task_id:
                        agv.current_task_id = None
                    events.append({
                        "type": "battery_depleted",
                        "message": f"{agv.id} battery depleted (0%). Vehicle stopped.",
                        "severity": "critical",
                        "agv_id": agv.id,
                    })
                    continue

                if agv.path_index < len(agv.path) - 1:
                    target_node_id = agv.path[agv.path_index + 1]
                    target = self.graph.nodes[target_node_id]
                    dx = target.x - agv.x
                    dy = target.y - agv.y
                    dist = math.sqrt(dx * dx + dy * dy)
                    step = agv.speed * self.pixels_per_sec * dt

                    if dist <= step:
                        agv.x = target.x
                        agv.y = target.y
                        agv.current_node = target_node_id
                        agv.path_index += 1

                        if agv.path_index >= len(agv.path) - 1:
                            if agv.charge_target:
                                agv.status = AGVStatus.CHARGING
                                events.append({
                                    "type": "info",
                                    "message": f"{agv.id} arrived at {agv.destination}, charging",
                                    "severity": "info",
                                    "agv_id": agv.id,
                                })
                            else:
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
                    else:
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
                    events.append({
                        "type": "info",
                        "message": f"{agv.id} fully charged, back to idle",
                        "severity": "info",
                        "agv_id": agv.id,
                    })

            elif agv.status == AGVStatus.IDLE and agv.battery < 20.0:
                charge_path = self.route_to_charge(agv.id)
                if charge_path and charge_path.path:
                    events.append({
                        "type": "alert",
                        "message": f"{agv.id} routing to {agv.charge_target} (battery {agv.battery:.1f}%)",
                        "severity": "warning",
                        "agv_id": agv.id,
                    })

        return events
