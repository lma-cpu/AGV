"""Lightweight per-node container inventory.

Tracks how many containers are sitting at each tracked node. The total is
conserved across the simulation: `take()` removes from a pile, `put()` returns
to a pile, and task completion is counted separately in `container_flow`.
"""

from __future__ import annotations

from typing import Dict

TRACKED_NODES = [
    "QC-1",
    "QC-2",
    "QC-3",
    "Gate",
    "a-entry",
    "b-entry",
    "c-entry",
    "d-entry",
    "e-entry",
    "f-entry",
    "Yard",
]

DEFAULT_COUNTS: Dict[str, int] = {
    "QC-1": 24,
    "QC-2": 24,
    "QC-3": 24,
    "Gate": 18,
    "a-entry": 10,
    "b-entry": 10,
    "c-entry": 10,
    "d-entry": 10,
    "e-entry": 10,
    "f-entry": 10,
    "Yard": 14,
}


class ContainerInventory:
    def __init__(self, seed: Dict[str, int] | None = None) -> None:
        self.counts: Dict[str, int] = dict(DEFAULT_COUNTS)
        if seed:
            for node, value in seed.items():
                if node in TRACKED_NODES and value >= 0:
                    self.counts[node] = value

    def take(self, node: str, amount: int = 1) -> int:
        if node not in self.counts:
            return 0
        available = self.counts[node]
        taken = min(available, amount)
        self.counts[node] = available - taken
        return taken

    def put(self, node: str, amount: int = 1) -> int:
        if node not in self.counts:
            return 0
        amount = max(0, amount)
        self.counts[node] += amount
        return amount

    def to_dict(self) -> Dict[str, int]:
        return dict(self.counts)
