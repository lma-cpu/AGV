"""Port graph: nodes, edges, A*, Dijkstra, and visualization data."""

from __future__ import annotations

import heapq
import math
import time
from dataclasses import dataclass
from typing import Optional

# Space-time reservation: a node reserved by another AGV within MARGIN seconds of
# our arrival gets this penalty. Large but soft so a path always exists.
RESERVATION_PENALTY = 10000.0
RESERVATION_MARGIN_S = 6.0


@dataclass(frozen=True)
class Node:
    id: str
    x: float
    y: float
    zone: str = ""
    node_type: str = "waypoint"  # waypoint | crane | block | gate | yard | charging


@dataclass(frozen=True)
class Edge:
    n1: str
    n2: str
    base_cost: float = 1.0
    congestion: int = 0
    directed: bool = False  # True = one-way from n1 to n2 only


@dataclass
class SearchStep:
    node: str
    phase: str  # "open" | "closed" | "current" | "path"
    g_cost: float = 0.0
    f_cost: float = 0.0
    timestamp: float = 0.0


@dataclass
class SearchResult:
    path: list[str]
    cost: float
    nodes_expanded: int
    planning_time_ms: float
    steps: list[SearchStep]
    algorithm: str


class PortGraph:
    def __init__(self) -> None:
        self.nodes: dict[str, Node] = {}
        self.edges: dict[tuple[str, str], Edge] = {}
        self.adjacency: dict[str, list[str]] = {}
        # Congestion adds `congestion_factor` slowdown per AGV sharing an edge.
        self.congestion_factor: float = 0.15
        self._build_port()

    def _add_node(self, node: Node) -> None:
        self.nodes[node.id] = node
        self.adjacency.setdefault(node.id, [])

    def _add_edge(self, n1: str, n2: str, base_cost: Optional[float] = None, directed: bool = False) -> None:
        if base_cost is None:
            a = self.nodes.get(n1)
            b = self.nodes.get(n2)
            if a is not None and b is not None:
                base_cost = math.sqrt((a.x - b.x) ** 2 + (a.y - b.y) ** 2)
            else:
                base_cost = 1.0
        edge = Edge(n1=n1, n2=n2, base_cost=base_cost, directed=directed)
        self.adjacency.setdefault(n1, [])
        self.adjacency.setdefault(n2, [])
        if directed:
            # One-way: n1 -> n2 only, stored under the exact key.
            self.edges[(n1, n2)] = edge
            if n2 not in self.adjacency[n1]:
                self.adjacency[n1].append(n2)
        else:
            # Bidirectional: same Edge object reachable from both keys.
            self.edges[(n1, n2)] = edge
            self.edges[(n2, n1)] = edge
            if n2 not in self.adjacency[n1]:
                self.adjacency[n1].append(n2)
            if n1 not in self.adjacency[n2]:
                self.adjacency[n2].append(n1)

    def get_edge(self, n1: str, n2: str) -> Optional[Edge]:
        return self.edges.get((n1, n2))

    def edge_cost(self, n1: str, n2: str) -> float:
        edge = self.get_edge(n1, n2)
        if edge is None:
            return float("inf")
        # Congestion adds a slowdown per AGV sharing the edge, so it
        # meaningfully affects routing instead of being a rounding error.
        return edge.base_cost * (1.0 + edge.congestion * self.congestion_factor)

    def set_congestion(self, n1: str, n2: str, level: int) -> None:
        edge = self.edges.get((n1, n2))
        if edge is None:
            return
        updated = Edge(
            n1=edge.n1,
            n2=edge.n2,
            base_cost=edge.base_cost,
            congestion=level,
            directed=edge.directed,
        )
        self.edges[(n1, n2)] = updated
        if not edge.directed:
            self.edges[(n2, n1)] = updated

    def _heuristic(self, a: str, b: str) -> float:
        na, nb = self.nodes[a], self.nodes[b]
        return math.sqrt((na.x - nb.x) ** 2 + (na.y - nb.y) ** 2)

    def remove_edge(self, n1: str, n2: str) -> None:
        """Close a road segment (what-if: lane blocked / charging bay unreachable).

        Removes the edge in both directions and from adjacency. Any planned path
        that used it must be replanned, so callers should clear paths/reservations.
        """
        e = self.edges.pop((n1, n2), None)
        if e is None:
            return
        if not e.directed:
            self.edges.pop((n2, n1), None)
        for a, b in ((n1, n2), (n2, n1)):
            adj = self.adjacency.get(a)
            if adj and b in adj:
                adj.remove(b)

    def reservation_penalty(
        self,
        reservation_table: Optional[dict],
        reserved_by: Optional[str],
        node: str,
        arrival_t: float,
        margin_s: float = RESERVATION_MARGIN_S,
    ) -> float:
        """Soft penalty if `node` is claimed by another AGV when we'd arrive."""
        if not reservation_table:
            return 0.0
        for t0, t1, owner in reservation_table.get(node, []):
            if owner == reserved_by:
                continue
            if arrival_t < t1 + margin_s and arrival_t + margin_s > t0:
                return RESERVATION_PENALTY
        return 0.0

    def astar(
        self,
        start: str,
        goal: str,
        reservation_table: Optional[dict] = None,
        reserved_by: Optional[str] = None,
        now: float = 0.0,
        px_speed: float = 6.0,
        animate: bool = True,
        speed: float = 1.0,
        reservation_margin_s: float = RESERVATION_MARGIN_S,
    ) -> SearchResult:
        steps: list[SearchStep] = []
        open_set: list[tuple[float, str]] = [(0.0, start)]
        came_from: dict[str, str] = {}
        g_score: dict[str, float] = {start: 0.0}
        arrival: dict[str, float] = {start: now}
        closed: set[str] = set()
        nodes_expanded = 0
        t0 = time.perf_counter()

        while open_set:
            _, current = heapq.heappop(open_set)
            if current in closed:
                continue

            nodes_expanded += 1
            ts = time.perf_counter()

            if current == goal:
                steps.append(SearchStep(node=current, phase="path", g_cost=g_score[current], f_cost=g_score[current], timestamp=ts))
                path = self._reconstruct(came_from, current)
                return SearchResult(
                    path=path,
                    cost=g_score[current],
                    nodes_expanded=nodes_expanded,
                    planning_time_ms=(ts - t0) * 1000,
                    steps=steps,
                    algorithm="A*",
                )

            closed.add(current)
            steps.append(SearchStep(node=current, phase="closed", g_cost=g_score[current], f_cost=g_score[current] + self._heuristic(current, goal), timestamp=ts))

            for neighbor in self.adjacency.get(current, []):
                if neighbor in closed:
                    continue
                edge = self.get_edge(current, neighbor)
                if edge is None:
                    continue
                arrive_t = arrival[current] + edge.base_cost / max(px_speed, 0.1)
                penalty = self.reservation_penalty(
                    reservation_table, reserved_by, neighbor, arrive_t, reservation_margin_s
                )
                tentative_g = g_score[current] + self.edge_cost(current, neighbor) + penalty
                if tentative_g < g_score.get(neighbor, float("inf")):
                    is_new = neighbor not in g_score
                    g_score[neighbor] = tentative_g
                    arrival[neighbor] = arrive_t
                    came_from[neighbor] = current
                    f = tentative_g + self._heuristic(neighbor, goal)
                    heapq.heappush(open_set, (f, neighbor))
                    if is_new:
                        steps.append(SearchStep(node=neighbor, phase="open", g_cost=tentative_g, f_cost=f, timestamp=ts))

        t1 = time.perf_counter()
        return SearchResult(
            path=[], cost=float("inf"), nodes_expanded=nodes_expanded,
            planning_time_ms=(t1 - t0) * 1000, steps=steps, algorithm="A*",
        )

    def dijkstra(
        self,
        start: str,
        goal: str,
        reservation_table: Optional[dict] = None,
        reserved_by: Optional[str] = None,
        now: float = 0.0,
        px_speed: float = 6.0,
        animate: bool = True,
        reservation_margin_s: float = RESERVATION_MARGIN_S,
    ) -> SearchResult:
        steps: list[SearchStep] = []
        open_set: list[tuple[float, str]] = [(0.0, start)]
        came_from: dict[str, str] = {}
        g_score: dict[str, float] = {start: 0.0}
        arrival: dict[str, float] = {start: now}
        closed: set[str] = set()
        nodes_expanded = 0
        t0 = time.perf_counter()

        while open_set:
            _, current = heapq.heappop(open_set)
            if current in closed:
                continue

            nodes_expanded += 1
            ts = time.perf_counter()

            if current == goal:
                steps.append(SearchStep(node=current, phase="path", g_cost=g_score[current], f_cost=g_score[current], timestamp=ts))
                path = self._reconstruct(came_from, current)
                return SearchResult(
                    path=path,
                    cost=g_score[current],
                    nodes_expanded=nodes_expanded,
                    planning_time_ms=(ts - t0) * 1000,
                    steps=steps,
                    algorithm="Dijkstra",
                )

            closed.add(current)
            steps.append(SearchStep(node=current, phase="closed", g_cost=g_score[current], f_cost=g_score[current], timestamp=ts))

            for neighbor in self.adjacency.get(current, []):
                if neighbor in closed:
                    continue
                edge = self.get_edge(current, neighbor)
                if edge is None:
                    continue
                arrive_t = arrival[current] + edge.base_cost / max(px_speed, 0.1)
                penalty = self.reservation_penalty(
                    reservation_table, reserved_by, neighbor, arrive_t, reservation_margin_s
                )
                tentative_g = g_score[current] + self.edge_cost(current, neighbor) + penalty
                if tentative_g < g_score.get(neighbor, float("inf")):
                    is_new = neighbor not in g_score
                    g_score[neighbor] = tentative_g
                    arrival[neighbor] = arrive_t
                    came_from[neighbor] = current
                    heapq.heappush(open_set, (tentative_g, neighbor))
                    if is_new:
                        steps.append(SearchStep(node=neighbor, phase="open", g_cost=tentative_g, f_cost=tentative_g, timestamp=ts))

        t1 = time.perf_counter()
        return SearchResult(
            path=[], cost=float("inf"), nodes_expanded=nodes_expanded,
            planning_time_ms=(t1 - t0) * 1000, steps=steps, algorithm="Dijkstra",
        )

    def _reconstruct(self, came_from: dict[str, str], current: str) -> list[str]:
        path = [current]
        while current in came_from:
            current = came_from[current]
            path.append(current)
        path.reverse()
        return path

    def to_dict(self) -> dict:
        seen: set[int] = set()
        edges = []
        for e in self.edges.values():
            if id(e) in seen:
                continue
            seen.add(id(e))
            edges.append({"n1": e.n1, "n2": e.n2, "cost": e.base_cost, "congestion": e.congestion, "directed": e.directed})
        return {
            "nodes": [
                {"id": n.id, "x": n.x, "y": n.y, "zone": n.zone, "type": n.node_type}
                for n in self.nodes.values()
            ],
            "edges": edges,
        }

    def _build_port(self) -> None:
        """Build a realistic container port layout."""
        # --- Quay Cranes (top, y ≈ 40) ---
        qc_y = 40
        for i, qx in enumerate([200, 500, 800]):
            self._add_node(Node(f"QC-{i+1}", qx, qc_y, zone="quay", node_type="crane"))

        # --- Main horizontal road (y = 120) ---
        road_y = 120
        road_xs = [50, 150, 250, 350, 450, 550, 650, 750, 850, 950]
        for i, rx in enumerate(road_xs):
            self._add_node(Node(f"M-{i}", rx, road_y, zone="main_road", node_type="waypoint"))

        # Connect main road horizontally (eastbound one-way circulation)
        for i in range(len(road_xs) - 1):
            self._add_edge(f"M-{i}", f"M-{i+1}", directed=True)

        # --- Counter-flow lane parallel to the main road (y = 80), westbound ---
        # Second one-way lane above M so eastbound AGVs can double back west
        # without circling the whole yard. Strictly one-way, so no head-ons.
        counter_main_y = 80
        for i, rx in enumerate(road_xs):
            self._add_node(Node(f"CM-{i}", rx, counter_main_y, zone="main_road", node_type="waypoint"))
        for i in range(len(road_xs) - 1):
            self._add_edge(f"CM-{i+1}", f"CM-{i}", directed=True)

        # Connect cranes down to main road
        crane_road_map = {"QC-1": "M-1", "QC-2": "M-4", "QC-3": "M-7"}
        for qc_id, m_id in crane_road_map.items():
            self._add_edge(qc_id, m_id)

        # --- Container Blocks (A–F) ---
        # Realistic terminal pattern: blocks are solid storage rows and roads never
        # cross them. Each block has ONE working face on the road that serves it —
        # the top row (A–C) is loaded from the main road above, the bottom row
        # (D–F) from the secondary road below. Entry nodes sit in the lane between
        # the road and the block face, so access edges stay clear of the yard.
        road_top_y = 120
        block_top_y = 165
        block_bottom_y = 415
        road2_y = 460

        top_blocks = {"Block A": 140, "Block B": 390, "Block C": 640}
        bottom_blocks = {"Block D": 140, "Block E": 390, "Block F": 640}
        entry_face_y = {
            "top": (road_top_y + block_top_y) // 2,     # 142: lane above the block
            "bottom": (block_bottom_y + road2_y) // 2,  # 437: lane below the block
        }

        for block_name, cx in top_blocks.items():
            prefix = block_name.split()[1].lower()
            entry_id = f"{prefix}-entry"
            self._add_node(Node(entry_id, cx, entry_face_y["top"], zone=block_name.lower(), node_type="block"))
            nearest_m = min(road_xs, key=lambda rx: abs(rx - cx))
            m_idx = road_xs.index(nearest_m)
            self._add_edge(entry_id, f"M-{m_idx}")

        for block_name, cx in bottom_blocks.items():
            prefix = block_name.split()[1].lower()
            entry_id = f"{prefix}-entry"
            self._add_node(Node(entry_id, cx, entry_face_y["bottom"], zone=block_name.lower(), node_type="block"))
            nearest_s = min(road_xs, key=lambda rx: abs(rx - cx))
            s_idx = road_xs.index(nearest_s)
            self._add_edge(entry_id, f"S-{s_idx}")

        # --- Second horizontal road (y = 460) ---
        road2_y = 460
        for i, rx in enumerate(road_xs):
            self._add_node(Node(f"S-{i}", rx, road2_y, zone="secondary_road", node_type="waypoint"))
        for i in range(len(road_xs) - 1):
            self._add_edge(f"S-{i+1}", f"S-{i}", directed=True)

        # --- Counter-flow lane parallel to the secondary road (y = 490), eastbound ---
        # Second one-way lane below S so westbound AGVs can double back east
        # (gate -> yard -> charge/block-F) without the long racetrack loop.
        counter_secondary_y = 490
        for i, rx in enumerate(road_xs):
            self._add_node(Node(f"CS-{i}", rx, counter_secondary_y, zone="secondary_road", node_type="waypoint"))
        for i in range(len(road_xs) - 1):
            self._add_edge(f"CS-{i}", f"CS-{i+1}", directed=True)

        # --- Vertical cross-aisles connecting the two spine roads ---
        # Counterclockwise circulation: east on M, drop to S via the x=550/950
        # ramps, west on S, climb back to M via the x=50/250 ramps. One-way
        # throughout so head-on conflicts are impossible by construction.
        vert_pairs = [("M-9", "S-9"), ("M-5", "S-5"), ("S-2", "M-2"), ("S-0", "M-0")]
        for n1, n2 in vert_pairs:
            self._add_edge(n1, n2, directed=True)

        # --- Counter-flow crossovers: switch between parallel lanes ---
        # Short undirected hops so AGVs can board/leave the counter lanes at the
        # QCs, blocks, yard, gate, and charge stations. Too short to head-on.
        top_crossovers = [("M-0", "CM-0"), ("M-1", "CM-1"), ("M-4", "CM-4"), ("M-7", "CM-7"), ("M-9", "CM-9")]
        bottom_crossovers = [("S-0", "CS-0"), ("S-1", "CS-1"), ("S-4", "CS-4"), ("S-6", "CS-6"), ("S-9", "CS-9")]
        for n1, n2 in top_crossovers + bottom_crossovers:
            self._add_edge(n1, n2)

        # --- Gate (bottom-left) ---
        self._add_node(Node("Gate", 50, 520, zone="gate", node_type="gate"))
        self._add_edge("Gate", "S-0")

        # --- Yard (bottom-center) ---
        self._add_node(Node("Yard", 450, 520, zone="yard", node_type="yard"))
        self._add_edge("Yard", "S-4")

        # --- Charging Bays (bottom, east + west) ---
        self._add_node(Node("Charge-1", 800, 520, zone="charging", node_type="charging"))
        self._add_node(Node("Charge-2", 880, 520, zone="charging", node_type="charging"))
        self._add_node(Node("Charge-3", 960, 520, zone="charging", node_type="charging"))
        self._add_node(Node("Charge-4", 150, 520, zone="charging", node_type="charging"))
        self._add_edge("Charge-1", "S-8")
        self._add_edge("Charge-2", "S-9")
        self._add_edge("Charge-3", "S-9")
        self._add_edge("Charge-4", "S-1")
        self._add_edge("Charge-1", "Charge-2")
        self._add_edge("Charge-2", "Charge-3")
