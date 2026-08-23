"""Rule-based anomaly detection for fleet monitoring."""

from __future__ import annotations

import time
from dataclasses import dataclass
from typing import Callable


@dataclass
class Anomaly:
    type: str
    message: str
    severity: str  # "info" | "warning" | "critical"
    agv_id: str | None = None
    detected_at: float = 0.0


class AnomalyDetector:
    def __init__(self, clock: Callable[[], float] = time.time) -> None:
        self.clock = clock
        self.last_positions: dict[str, tuple[float, float, float]] = {}  # agv_id -> (x, y, timestamp)
        self.low_battery_threshold: float = 25.0
        self.stuck_threshold_s: float = 10.0
        self.reroute_threshold: int = 3
        self.reroute_counts: dict[str, int] = {}
        # Each event must be counted once: the detector re-scans the same
        # rolling log window every few seconds, and its own anomalies contain
        # the word "rerout…" too (feedback loop without these guards).
        self._seen_event_ids: set[str] = set()
        self._thrash_last_fired: dict[str, float] = {}

    def check(self, agvs: list[dict], events: list[dict]) -> list[Anomaly]:
        anomalies: list[Anomaly] = []
        now = self.clock()

        for agv in agvs:
            agv_id = agv["id"]
            battery = agv["battery"]
            status = agv["status"]
            x, y = agv["x"], agv["y"]

            # Cranes never drain or get stuck on a route in the same sense as
            # AGVs; keep their rescue runs out of AGV anomaly KPIs.
            if agv.get("is_crane"):
                continue

            # Low battery
            if battery < self.low_battery_threshold and status != "charging":
                anomalies.append(Anomaly(
                    type="low_battery",
                    message=f"{agv_id} battery at {battery:.1f}% — below {self.low_battery_threshold}% threshold",
                    severity="warning" if battery > 15 else "critical",
                    agv_id=agv_id,
                    detected_at=now,
                ))

            # Stuck detection
            if status == "en_route":
                prev = self.last_positions.get(agv_id)
                if prev:
                    dx = abs(x - prev[0])
                    dy = abs(y - prev[1])
                    elapsed = now - prev[2]
                    if elapsed > self.stuck_threshold_s and dx < 1.0 and dy < 1.0:
                        anomalies.append(Anomaly(
                            type="stuck",
                            message=f"{agv_id} appears stuck — no movement for {elapsed:.0f}s while en route",
                            severity="warning",
                            agv_id=agv_id,
                            detected_at=now,
                        ))
                self.last_positions[agv_id] = (x, y, now)
            elif agv_id in self.last_positions:
                del self.last_positions[agv_id]

        # Check for reroute thrashing from events (deduped by event id)
        for event in events:
            ev_id = event.get("id", "")
            if not ev_id:
                continue
            if ev_id in self._seen_event_ids:
                continue
            self._seen_event_ids.add(ev_id)
            etype = str(event.get("type", ""))
            if etype.startswith("reroute_thrashing"):
                continue  # never let our own anomalies feed back into the count
            message = event.get("message", "").lower()
            if "reroute" in message or "conflict" in message:
                agv_id = event.get("agv_id", "")
                if agv_id:
                    self.reroute_counts[agv_id] = self.reroute_counts.get(agv_id, 0) + 1
                    # Re-fire at most once per minute per AGV instead of every scan
                    if (
                        self.reroute_counts[agv_id] >= self.reroute_threshold
                        and now - self._thrash_last_fired.get(agv_id, -1e9) >= 60.0
                    ):
                        self._thrash_last_fired[agv_id] = now
                        anomalies.append(Anomaly(
                            type="reroute_thrashing",
                            message=f"{agv_id} has been rerouted {self.reroute_counts[agv_id]} times — possible pathing issue",
                            severity="warning",
                            agv_id=agv_id,
                            detected_at=now,
                        ))
        if len(self._seen_event_ids) > 5000:
            self._seen_event_ids.clear()

        # Congestion check
        node_usage: dict[str, int] = {}
        for agv in agvs:
            if agv.get("is_crane"):
                continue
            if agv["status"] == "en_route" and agv.get("path"):
                for node in agv["path"][agv.get("path_index", 0):]:
                    node_usage[node] = node_usage.get(node, 0) + 1
        for node_id, count in node_usage.items():
            if count >= 3:
                anomalies.append(Anomaly(
                    type="congestion",
                    message=f"Node {node_id} has {count} AGVs queued — high congestion",
                    severity="info",
                    detected_at=now,
                ))

        return anomalies
