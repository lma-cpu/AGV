"""Rule-based anomaly detection for fleet monitoring."""

from __future__ import annotations

import time
from collections import deque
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
        # Bounded deque prevents full-wipe windows; oldest IDs are evicted.
        self._seen_event_ids: deque[str] = deque(maxlen=5000)
        self._thrash_last_fired: dict[str, float] = {}
        self._last_reroute_seen: dict[str, float] = {}
        # Episode latches: these conditions persist for minutes, and without a
        # latch the 5s scan re-emitted identical alerts ~120× for one AGV —
        # flooding the event stream, the notification bell and full-run
        # reports with copies of the same fact.
        self._low_battery_latched: set[str] = set()
        self._stuck_latched: set[str] = set()
        self._congestion_last_fired: dict[str, float] = {}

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

            # Low battery — fire once per episode. The latch clears when the
            # AGV charges or recovers past the threshold (+5% hysteresis so a
            # vehicle hovering at the boundary doesn't flap alerts).
            if battery < self.low_battery_threshold and status != "charging":
                if agv_id not in self._low_battery_latched:
                    self._low_battery_latched.add(agv_id)
                    anomalies.append(Anomaly(
                        type="low_battery",
                        message=f"{agv_id} battery at {battery:.1f}% — below {self.low_battery_threshold}% threshold",
                        severity="warning" if battery > 15 else "critical",
                        agv_id=agv_id,
                        detected_at=now,
                    ))
            elif status == "charging" or battery >= self.low_battery_threshold + 5.0:
                self._low_battery_latched.discard(agv_id)

            # Stuck detection — fire once per stall; the latch releases as
            # soon as the AGV moves again.
            if status == "en_route":
                prev = self.last_positions.get(agv_id)
                if prev:
                    dx = abs(x - prev[0])
                    dy = abs(y - prev[1])
                    elapsed = now - prev[2]
                    if dx >= 1.0 or dy >= 1.0:
                        self._stuck_latched.discard(agv_id)
                    elif elapsed > self.stuck_threshold_s and agv_id not in self._stuck_latched:
                        self._stuck_latched.add(agv_id)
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
                self._stuck_latched.discard(agv_id)

        # Check for reroute thrashing from events (deduped by event id)
        for event in events:
            ev_id = event.get("id", "")
            if not ev_id:
                continue
            if ev_id in self._seen_event_ids:
                continue
            self._seen_event_ids.append(ev_id)
            etype = str(event.get("type", ""))
            if etype.startswith("reroute_thrashing"):
                continue  # never let our own anomalies feed back into the count
            message = event.get("message", "").lower()
            if "reroute" in message or "conflict" in message:
                agv_id = event.get("agv_id", "")
                if agv_id:
                    self._last_reroute_seen[agv_id] = now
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
            # Prune stale counts (no reroute event in 5 minutes) using the
            # last-seen timestamp, not the last-alert-fired time — otherwise
            # below-threshold counts are wiped every scan cycle.
            stale_agvs = [a for a in self.reroute_counts
                          if now - self._last_reroute_seen.get(a, -1e9) > 300]
            for a in stale_agvs:
                self.reroute_counts.pop(a, None)
                self._last_reroute_seen.pop(a, None)

        # Congestion check — count only the next node each en-route AGV is
        # heading into (the immediate bottleneck), not the entire remaining
        # path, so distant shared corridors don't cause false positives.
        node_usage: dict[str, int] = {}
        for agv in agvs:
            if agv.get("is_crane"):
                continue
            if agv["status"] == "en_route" and agv.get("path"):
                idx = agv.get("path_index", 0)
                if idx < len(agv["path"]):
                    node = agv["path"][max(0, idx)]
                    node_usage[node] = node_usage.get(node, 0) + 1
        for node_id, count in node_usage.items():
            # Same latch treatment: refire per node at most once a minute.
            if count >= 3 and now - self._congestion_last_fired.get(node_id, -1e9) >= 60.0:
                self._congestion_last_fired[node_id] = now
                anomalies.append(Anomaly(
                    type="congestion",
                    message=f"Node {node_id} has {count} AGVs queued — high congestion",
                    severity="info",
                    detected_at=now,
                ))

        return anomalies
