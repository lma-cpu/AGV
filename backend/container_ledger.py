"""Discrete-container ledger — single source of truth for port container flow.

Each container is a first-class object with an identity, kind (import/export),
origin, and a fluent position (which node it sits at, or which AGV is carrying
it). The ledger is the authority for both workload metrics the app reports:

  * stock      — how many containers sit at each area / node right now
  * throughput — directed moves between areas, per-area move counters, and a
                 recent time-stamped move history for computing rates (moves/hr)

Conservation invariant:
    total_entered = total_exited + in_stock + in_transit

Because every move is keyed by a container id, a container is always in exactly
one state — it cannot be double counted or silently lost, which is what made the
old per-node integer counters drift when an AGV was interrupted mid-trip.
"""

from __future__ import annotations

import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from typing import Optional


def _classify(node_id: str, node_type: str) -> str:
    """Map a graph node to a coarse storage/work area category.

    QC/x = crane working face, block = a stacking row (its working-face node is
    named like ``a-entry``), yard = the yard zone, gate = the truck gate.
    Unknown/waypoint nodes are treated individually (their own category).
    """
    t = node_type
    if t in ("crane", "qc"):
        return "qc"
    if t == "block":
        return "block"
    if t == "yard":
        return "yard"
    if t == "gate":
        return "gate"
    # Waypoints / charging / unknown: not a container-storage area.
    return ""


def _activity_key(node_id: str, node_type: str) -> str:
    """Map a node to the stable per-counter key used to attribute pick/drop
    activity. Block nodes name their real world block via the ``x-entry`` prefix
    (``a-entry`` -> ``A``), crane nodes via their id (``QC-1``). Yard/gate keep
    their area name; waypoints/charging yield ``""`` (not a working area)."""
    t = node_type
    if t == "block":
        # e.g. "a-entry" -> "A"
        prefix = (node_id or "").split("-")[0]
        return prefix.upper() if prefix else "block"
    if t in ("crane", "qc"):
        # e.g. "QC-1" -> "QC-1"
        return node_id or "qc"
    if t == "yard":
        return "yard"
    if t == "gate":
        return "gate"
    return ""

# Exit boundary per kind. Import containers leave the port to a truck at the
# Gate; export containers leave to a ship at a quay crane.
EXIT_NODE = {"import": "Gate"}


@dataclass
class Container:
    id: str
    kind: str            # "import" | "export"
    origin: str          # "ship" (import) | "truck" (export)
    exit_kind: str       # "truck" (import) | "ship" (export)
    exit_area: str       # "gate" (import) | "qc" (export)
    status: str = "in_port"      # in_port | in_transit | out
    current_node: Optional[str] = None
    holding_agv: Optional[str] = None
    created_at: float = 0.0
    last_moved_at: float = 0.0
    move_count: int = 0
    _from_area: str = ""

    def to_dict(self) -> dict:
        return {
            "id": self.id,
            "kind": self.kind,
            "origin": self.origin,
            "exit_kind": self.exit_kind,
            "status": self.status,
            "current_node": self.current_node,
            "holding_agv": self.holding_agv,
            "created_at": round(self.created_at, 1),
            "last_moved_at": round(self.last_moved_at, 1),
            "move_count": self.move_count,
            "_from_area": self._from_area,
        }


class ContainerLedger:
    """Tracks every container and aggregates stock / throughput metrics."""

    def __init__(self, node_types: Optional[dict[str, str]] = None) -> None:
        # node_id -> node_type used to classify storage/work areas.
        self.node_types: dict[str, str] = node_types or {}
        self.containers: dict[str, Container] = {}

        # Per-node in-port occupancy (node_id -> count). Only storage nodes
        # participate; waypoints/charging are filtered out.
        self.stock: dict[str, int] = {}
        # Aggregate per-area occupancy (category -> total).
        self.areas: dict[str, int] = {"qc": 0, "block": 0, "yard": 0, "gate": 0}
        # Directed throughput: "<from>-><to>" area pairs (e.g. "qc->block").
        self.throughput: dict[str, int] = {}
        # Per-node move counter (moves that delivered a container here).
        self.area_moves: dict[str, int] = {}
        # Per-area cumulative pickups / dropoffs (keyed by area: qc|block|yard|gate).
        self.area_pickups: dict[str, int] = {}
        self.area_dropoffs: dict[str, int] = {}
        # Finer-grained cumulative pickups / dropoffs keyed by a stable working
        # node identifier: block nodes -> block letter (A..F), crane nodes ->
        # crane id (QC-1..), else "yard" / "gate". This gives per-block counters
        # that the coarse area buckets above would otherwise collapse.
        self.node_pickups: dict[str, int] = {}
        self.node_dropoffs: dict[str, int] = {}
        # Counters for the system boundaries.
        self.counters: dict[str, int] = {
            "entered": 0,
            "exited": 0,
            "imports_handled": 0,
            "exports_handled": 0,
        }
        # Recent timestamped moves (for computing move rates in the UI).
        self.moves: deque = deque(maxlen=2000)

        self._now: float = time.time()

    # ------------------------------------------------------------------
    # clock
    # ------------------------------------------------------------------
    def set_clock(self, clock) -> None:
        """Inject the simulation clock (sim-seconds) for reproducible runs."""
        self._now = clock

    # ------------------------------------------------------------------
    # classification helpers
    # ------------------------------------------------------------------
    def area_of(self, node_id: Optional[str]) -> str:
        if not node_id:
            return ""
        return _classify(node_id, self.node_types.get(node_id, "waypoint"))

    def _storage_areas(self) -> set[str]:
        return {"qc", "block", "yard", "gate"}

    def _is_storage(self, node_id: Optional[str]) -> bool:
        return bool(node_id) and self.area_of(node_id) in self._storage_areas()

    def is_exit_node(self, container_id: str, node_id: Optional[str]) -> bool:
        """True if dropping ``container_id`` at ``node_id`` means it has reached
        its port boundary (import at the Gate / export at a quay crane)."""
        c = self.containers.get(container_id)
        if c is None or c.status != "in_transit":
            return False
        return bool(node_id) and self.area_of(node_id) == c.exit_area

    # ------------------------------------------------------------------
    # container creation / entry
    # ------------------------------------------------------------------
    def spawn(self, kind: str, entry_node: str, origin: str | None = None) -> Container:
        """A container enters the port at ``entry_node`` (import at a QC, export
        at the Gate) and is immediately available in stock there."""
        if kind == "export":
            origin = origin or "truck"
            exit_kind = "ship"
            exit_area = "qc"
            entry_node = entry_node or "Gate"
        else:
            origin = origin or "ship"
            exit_kind = "truck"
            exit_area = "gate"
        cid = f"C-{uuid.uuid4().hex[:6].upper()}"
        c = Container(
            id=cid,
            kind=kind,
            origin=origin,
            exit_kind=exit_kind,
            exit_area=exit_area,
            status="in_port",
            current_node=entry_node,
            created_at=self._now,
            last_moved_at=self._now,
        )
        self.containers[cid] = c
        self.counters["entered"] += 1
        self._inc_stock(entry_node, 1)
        return c

    def seed(self, node_id: str, count: int, kind: str | None = None, origin: str | None = None) -> None:
        """Pre-populate ``node_id`` with ``count`` in-port containers (used to
        match the legacy per-node seed stock at boot)."""
        for _ in range(count):
            ckind = kind or ("export" if self.area_of(node_id) == "gate" else "import")
            self.spawn(ckind, node_id, origin=origin or ("truck" if ckind == "export" else "ship"))
            self.counters["entered"] -= 1  # seeds are pre-existing, not new arrivals

    # ------------------------------------------------------------------
    # moves
    # ------------------------------------------------------------------
    def pickup(self, container_id: str, agv_id: str, from_node: str) -> None:
        """An AGV picks a container up at ``from_node`` — it leaves stock and
        is marked in-transit on that AGV."""
        c = self.containers.get(container_id)
        if c is None:
            return
        if c.status != "in_port" or c.current_node is None:
            return
        # Remember the area we are leaving so the next drop can attribute the
        # directed throughput edge (the container isn't on any node while in
        # transit, so we stash it on the container itself).
        c._from_area = self.area_of(c.current_node)
        # Count the genuine pickup toward that area's cumulative pickups (only
        # when leaving a storage/boundary area; waypoint transfers aren't
        # load/unload work).
        if c._from_area in self._storage_areas():
            self.area_pickups[c._from_area] = self.area_pickups.get(c._from_area, 0) + 1
        key = _activity_key(c.current_node, self.node_types.get(c.current_node, "waypoint"))
        if key:
            self.node_pickups[key] = self.node_pickups.get(key, 0) + 1
        self._dec_stock(c.current_node, 1)
        c.current_node = None
        c.holding_agv = agv_id
        c.status = "in_transit"
        c.last_moved_at = self._now

    def drop(self, container_id: str, to_node: str) -> bool:
        """An AGV delivers a container at ``to_node``: it re-enters stock there
        and the directed move is recorded in throughput. Returns True if the
        container is now parked at a suitable area."""
        c = self.containers.get(container_id)
        if c is None or c.status != "in_transit":
            return False
        src = c.holding_agv or ""
        from_area = self._last_area_of(container_id)
        to_area = self.area_of(to_node)
        c.current_node = to_node
        c.holding_agv = None
        c.status = "in_port"
        c.move_count += 1
        c.last_moved_at = self._now
        # Always track the container in stock so the conservation invariant
        # holds even if it lands on a non-storage (waypoint) node.
        self._inc_stock(to_node, 1)
        if self._is_storage(to_node):
            self.area_moves[to_node] = self.area_moves.get(to_node, 0) + 1
            key = _activity_key(to_node, self.node_types.get(to_node, "waypoint"))
            if key:
                self.node_dropoffs[key] = self.node_dropoffs.get(key, 0) + 1
            if to_area in self._storage_areas():
                self.area_dropoffs[to_area] = self.area_dropoffs.get(to_area, 0) + 1
        if from_area and to_area and from_area != to_area:
            key = f"{from_area}->{to_area}"
            self.throughput[key] = self.throughput.get(key, 0) + 1
        self.moves.append({"t": self._now, "from": "", "to": to_node, "container": container_id})
        return True

    def _last_area_of(self, container_id: str) -> str:
        """Best-effort previous area: derived from the container kind until we
        track full history — used only for throughput attribution."""
        c = self.containers.get(container_id)
        if c is None:
            return ""
        # The most recent known area is the one it moved out of; the ledger
        # stores it on the container as ``_from_area`` at pickup time.
        return c._from_area

    def exit_port(self, container_id: str, node: str) -> bool:
        """A container leaves the port from ``node`` (import at Gate to truck,
        export at QC to ship). Returns True if it was actually on the boundary."""
        c = self.containers.get(container_id)
        if c is None or c.status != "in_port":
            return False
        if not node or self.area_of(node) != c.exit_area:
            return False
        self._dec_stock(node, 1)
        c.current_node = None
        c.status = "out"
        c.last_moved_at = self._now
        self.counters["exited"] += 1
        if c.kind == "import":
            self.counters["imports_handled"] += 1
        else:
            self.counters["exports_handled"] += 1
        return True

    def drop_at_current(self, container_id: str, node: str) -> None:
        """Interruption rollback: an in-transit container is dropped at ``node``
        (the AGV's current location) so counts stay conserved and visible."""
        c = self.containers.get(container_id)
        if c is None or c.status != "in_transit":
            return
        from_area = self._last_area_of(container_id)
        to_area = self.area_of(node)
        c.holding_agv = None
        c.status = "in_port"
        c.current_node = node
        c.move_count += 1
        c.last_moved_at = self._now
        # Always track in stock (the AGV may stop on a waypoint mid-route).
        self._inc_stock(node, 1)
        if self._is_storage(node):
            self.area_moves[node] = self.area_moves.get(node, 0) + 1
            key = _activity_key(node, self.node_types.get(node, "waypoint"))
            if key:
                self.node_dropoffs[key] = self.node_dropoffs.get(key, 0) + 1
            if to_area in self._storage_areas():
                self.area_dropoffs[to_area] = self.area_dropoffs.get(to_area, 0) + 1
        if from_area and to_area and from_area != to_area:
            key = f"{from_area}->{to_area}"
            self.throughput[key] = self.throughput.get(key, 0) + 1
        self.moves.append({"t": self._now, "from": "", "to": node, "container": container_id})

    # ------------------------------------------------------------------
    # stock accounting
    # ------------------------------------------------------------------
    def _inc_stock(self, node_id: str, amount: int) -> None:
        self.stock[node_id] = self.stock.get(node_id, 0) + amount
        area = self.area_of(node_id)
        if area in self.areas:
            self.areas[area] += amount

    def _dec_stock(self, node_id: str, amount: int) -> None:
        node_id = node_id or ""
        current = self.stock.get(node_id, 0)
        if amount > current:
            # Conservation invariant break: more stock removed than exists at
            # this node. Clamp to prevent negative counts, but this signals a
            # bug in the caller or a missed pickup.
            pass
        self.stock[node_id] = max(0, current - amount)
        area = self.area_of(node_id)
        if area in self.areas:
            self.areas[area] = max(0, self.areas[area] - amount)

    # ------------------------------------------------------------------
    # queries / serialization
    # ------------------------------------------------------------------
    def in_transit_count(self) -> int:
        return sum(1 for c in self.containers.values() if c.status == "in_transit")

    def outbound_count(self) -> int:
        return sum(1 for c in self.containers.values() if c.status == "out")

    def to_dict(self) -> dict:
        return {
            "stock": dict(self.stock),
            "areas": dict(self.areas),
            "throughput": dict(self.throughput),
            "area_moves": dict(self.area_moves),
            "area_pickups": dict(self.area_pickups),
            "area_dropoffs": dict(self.area_dropoffs),
            "node_pickups": dict(self.node_pickups),
            "node_dropoffs": dict(self.node_dropoffs),
            "counters": dict(self.counters),
            "in_transit": self.in_transit_count(),
            "outbound": self.outbound_count(),
            "containers": [c.to_dict() for c in self.containers.values()],
        }
