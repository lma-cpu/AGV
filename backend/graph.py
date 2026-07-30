"""Port graph: nodes, edges, A*, Dijkstra, and visualization data."""

from __future__ import annotations

import heapq
import math
import time
from dataclasses import dataclass, field
from typing import Optional


@dataclass(frozen=True)
class Node:
    id: str
    x: float
    y: float
    zone: str = ""
    node_type: str = "waypoint"  # waypoint | crane | block | gate | warehouse | charging


@dataclass(frozen=True)
class Edge:
    n1: str
    n2: str
    base_cost: float = 1.0
    congestion: int = 0

    @property
    def key(self) -> tuple[str, str]:
        return (self.n1, self.n2) if self.n1 <= self.n2 else (self.n2, self.n1)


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
        self._build_port()

    def _add_node(self, node: Node) -> None:
        self.nodes[node.id] = node
        self.adjacency.setdefault(node.id, [])

    def _add_edge(self, n1: str, n2: str, base_cost: float = 1.0) -> None:
        key = (n1, n2) if n1 <= n2 else (n2, n1)
        edge = Edge(n1=n1, n2=n2, base_cost=base_cost)
        self.edges[key] = edge
        self.adjacency.setdefault(n1, [])
        self.adjacency.setdefault(n2, [])
        if n2 not in self.adjacency[n1]:
            self.adjacency[n1].append(n2)
        if n1 not in self.adjacency[n2]:
            self.adjacency[n2].append(n1)

    def get_edge(self, n1: str, n2: str) -> Optional[Edge]:
        key = (n1, n2) if n1 <= n2 else (n2, n1)
        return self.edges.get(key)

    def edge_cost(self, n1: str, n2: str) -> float:
        edge = self.get_edge(n1, n2)
        if edge is None:
            return float("inf")
        congestion_penalty = edge.congestion * 0.5
        return edge.base_cost + congestion_penalty

    def set_congestion(self, n1: str, n2: str, level: int) -> None:
        key = (n1, n2) if n1 <= n2 else (n2, n1)
        if key in self.edges:
            self.edges[key] = Edge(
                n1=self.edges[key].n1,
                n2=self.edges[key].n2,
                base_cost=self.edges[key].base_cost,
                congestion=level,
            )

    def _heuristic(self, a: str, b: str) -> float:
        na, nb = self.nodes[a], self.nodes[b]
        return math.sqrt((na.x - nb.x) ** 2 + (na.y - nb.y) ** 2)

    def astar(
        self,
        start: str,
        goal: str,
        reservation_table: Optional[dict] = None,
        animate: bool = True,
        speed: float = 1.0,
    ) -> SearchResult:
        steps: list[SearchStep] = []
        open_set: list[tuple[float, str]] = [(0.0, start)]
        came_from: dict[str, str] = {}
        g_score: dict[str, float] = {start: 0.0}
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
                tentative_g = g_score[current] + self.edge_cost(current, neighbor)
                if tentative_g < g_score.get(neighbor, float("inf")):
                    g_score[neighbor] = tentative_g
                    came_from[neighbor] = current
                    f = tentative_g + self._heuristic(neighbor, goal)
                    heapq.heappush(open_set, (f, neighbor))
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
        animate: bool = True,
    ) -> SearchResult:
        steps: list[SearchStep] = []
        open_set: list[tuple[float, str]] = [(0.0, start)]
        came_from: dict[str, str] = {}
        g_score: dict[str, float] = {start: 0.0}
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
                tentative_g = g_score[current] + self.edge_cost(current, neighbor)
                if tentative_g < g_score.get(neighbor, float("inf")):
                    g_score[neighbor] = tentative_g
                    came_from[neighbor] = current
                    heapq.heappush(open_set, (tentative_g, neighbor))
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
        return {
            "nodes": [
                {"id": n.id, "x": n.x, "y": n.y, "zone": n.zone, "type": n.node_type}
                for n in self.nodes.values()
            ],
            "edges": [
                {"n1": e.n1, "n2": e.n2, "cost": e.base_cost, "congestion": e.congestion}
                for e in self.edges.values()
            ],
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

        # Connect main road horizontally
        for i in range(len(road_xs) - 1):
            self._add_edge(f"M-{i}", f"M-{i+1}", base_cost=1.0)

        # Connect cranes down to main road
        crane_road_map = {"QC-1": "M-1", "QC-2": "M-4", "QC-3": "M-7"}
        for qc_id, m_id in crane_road_map.items():
            self._add_edge(qc_id, m_id, base_cost=1.2)

        # --- Container Blocks (A–F) ---
        blocks = {
            "Block A": {"x_start": 100, "y_start": 180, "rows": 3, "cols": 3},
            "Block B": {"x_start": 350, "y_start": 180, "rows": 3, "cols": 3},
            "Block C": {"x_start": 600, "y_start": 180, "rows": 3, "cols": 3},
            "Block D": {"x_start": 100, "y_start": 320, "rows": 3, "cols": 3},
            "Block E": {"x_start": 350, "y_start": 320, "rows": 3, "cols": 3},
            "Block F": {"x_start": 600, "y_start": 320, "rows": 3, "cols": 3},
        }

        block_entry_nodes: dict[str, str] = {}

        for block_name, cfg in blocks.items():
            prefix = block_name.split()[1].lower()
            entry_id = f"{prefix}-entry"
            entry_x = cfg["x_start"] + (cfg["cols"] * 30) / 2
            entry_y = cfg["y_start"] - 20
            self._add_node(Node(entry_id, entry_x, entry_y, zone=block_name.lower(), node_type="block"))
            block_entry_nodes[block_name] = entry_id

            # Connect entry to nearest main road node
            nearest_m = min(road_xs, key=lambda rx: abs(rx - entry_x))
            m_idx = road_xs.index(nearest_m)
            self._add_edge(entry_id, f"M-{m_idx}", base_cost=1.0)

            # Internal grid nodes
            for r in range(cfg["rows"]):
                for c in range(cfg["cols"]):
                    nid = f"{prefix}-{r}{c}"
                    nx = cfg["x_start"] + c * 30
                    ny = cfg["y_start"] + r * 30
                    self._add_node(Node(nid, nx, ny, zone=block_name.lower(), node_type="block"))
                    # Connect to entry
                    self._add_edge(nid, entry_id, base_cost=0.5)

            # Connect adjacent grid nodes
            for r in range(cfg["rows"]):
                for c in range(cfg["cols"]):
                    nid = f"{prefix}-{r}{c}"
                    if c + 1 < cfg["cols"]:
                        self._add_edge(nid, f"{prefix}-{r}{c+1}", base_cost=0.5)
                    if r + 1 < cfg["rows"]:
                        self._add_edge(nid, f"{prefix}-{r+1}{c}", base_cost=0.5)

        # --- Second horizontal road (y = 460) ---
        road2_y = 460
        for i, rx in enumerate(road_xs):
            self._add_node(Node(f"S-{i}", rx, road2_y, zone="secondary_road", node_type="waypoint"))
        for i in range(len(road_xs) - 1):
            self._add_edge(f"S-{i}", f"S-{i+1}", base_cost=1.0)

        # Connect blocks to secondary road
        block_s_map = {"Block D": "S-1", "Block E": "S-4", "Block F": "S-7"}
        for blk, s_id in block_s_map.items():
            self._add_edge(block_entry_nodes[blk], s_id, base_cost=1.0)

        # --- Vertical connectors between main and secondary roads ---
        vert_pairs = [("M-0", "S-0"), ("M-3", "S-3"), ("M-5", "S-5"), ("M-9", "S-9")]
        for m_id, s_id in vert_pairs:
            self._add_edge(m_id, s_id, base_cost=2.0)

        # --- Gate (bottom-left) ---
        self._add_node(Node("Gate", 50, 520, zone="gate", node_type="gate"))
        self._add_edge("Gate", "S-0", base_cost=1.5)

        # --- Warehouse (bottom-center) ---
        self._add_node(Node("Warehouse", 450, 520, zone="warehouse", node_type="warehouse"))
        self._add_edge("Warehouse", "S-4", base_cost=1.0)

        # --- Charging Bays (bottom-right) ---
        self._add_node(Node("Charge-1", 800, 520, zone="charging", node_type="charging"))
        self._add_node(Node("Charge-2", 880, 520, zone="charging", node_type="charging"))
        self._add_node(Node("Charge-3", 960, 520, zone="charging", node_type="charging"))
        self._add_edge("Charge-1", "S-8", base_cost=1.0)
        self._add_edge("Charge-2", "S-9", base_cost=1.0)
        self._add_edge("Charge-3", "S-9", base_cost=1.2)
        self._add_edge("Charge-1", "Charge-2", base_cost=0.5)
        self._add_edge("Charge-2", "Charge-3", base_cost=0.5)
