"""SWI-Prolog knowledge base integration via pyswip."""

from __future__ import annotations

import os
from typing import Optional

try:
    from pyswip import Prolog
    HAS_PROLOG = True
except ImportError:
    HAS_PROLOG = False


class PrologKB:
    def __init__(self) -> None:
        self.prolog: Optional[Prolog] = None
        if HAS_PROLOG:
            try:
                self.prolog = Prolog()
                self._load_rules()
            except Exception:
                self.prolog = None

    def _load_rules(self) -> None:
        if self.prolog is None:
            return
        rules_path = os.path.join(os.path.dirname(__file__), "prolog", "rules.pl")
        if os.path.exists(rules_path):
            self.prolog.consult(rules_path)

    def sync_agv_fact(self, agv_id: str, battery: float, status: str, zone: str) -> None:
        if self.prolog is None:
            return
        safe_id = agv_id.replace("-", "_")
        try:
            list(self.prolog.query(f"retractall(agv({safe_id}, _, _, _))"))
            self.prolog.assertz(f"agv({safe_id}, battery({battery:.0f}), status({status}), zone({zone}))")
        except Exception:
            pass

    def sync_task_fact(self, task_id: str, pickup: str, dropoff: str, priority: str) -> None:
        if self.prolog is None:
            return
        safe_id = task_id.replace("-", "_")
        try:
            list(self.prolog.query(f"retractall(task({safe_id}, _, _, _))"))
            self.prolog.assertz(f"task({safe_id}, pickup({pickup}), dropoff({dropoff}), priority({priority}))")
        except Exception:
            pass

    def check_eligibility(self, agv_id: str, task_id: str) -> bool:
        if self.prolog is None:
            return True
        safe_agv = agv_id.replace("-", "_")
        safe_task = task_id.replace("-", "_")
        try:
            results = list(self.prolog.query(f"eligible({safe_agv}, {safe_task})"))
            return len(results) > 0
        except Exception:
            return True

    def get_priority_ranking(self, agv_ids: list[str]) -> list[str]:
        if self.prolog is None or len(agv_ids) < 2:
            return agv_ids
        try:
            safe_ids = [a.replace("-", "_") for a in agv_ids]
            pairs = [(safe_ids[i], safe_ids[j]) for i in range(len(safe_ids)) for j in range(i + 1, len(safe_ids))]
            results = {}
            for a1, a2 in pairs:
                q1 = list(self.prolog.query(f"yields_to({a1}, {a2})"))
                if q1:
                    results[a2] = results.get(a2, 0) + 1
                q2 = list(self.prolog.query(f"yields_to({a2}, {a1})"))
                if q2:
                    results[a1] = results.get(a1, 0) + 1
            ranked = sorted(safe_ids, key=lambda x: results.get(x, 0), reverse=True)
            return [a.replace("_", "-") for a in ranked]
        except Exception:
            return agv_ids

    def check_zone_access(self, agv_id: str, zone: str) -> bool:
        if self.prolog is None:
            return True
        safe_agv = agv_id.replace("-", "_")
        try:
            results = list(self.prolog.query(f"zone_accessible({safe_agv}, {zone})"))
            return len(results) > 0
        except Exception:
            return True

    def get_charging_bay(self, agv_id: str) -> str:
        if self.prolog is None:
            return "Charge-1"
        safe_agv = agv_id.replace("-", "_")
        try:
            results = list(self.prolog.query(f"assigned_charging_bay({safe_agv}, Bay)"))
            if results:
                return results[0]["Bay"].replace("_", "-")
        except Exception:
            pass
        return "Charge-1"

    def explain_decision(self, agv_id: str, context: str = "eligibility") -> str:
        if self.prolog is None:
            return "Prolog KB not available — rules engine offline."
        safe_agv = agv_id.replace("-", "_")
        try:
            agv_facts = list(self.prolog.query(f"agv({safe_agv}, battery(B), status(S), zone(Z))"))
            battery = agv_facts[0]["B"] if agv_facts else "?"
            status = agv_facts[0]["S"] if agv_facts else "?"
            zone = agv_facts[0]["Z"] if agv_facts else "?"

            if context == "eligibility":
                results = list(self.prolog.query(f"eligible({safe_agv}, Task)"))
                task_str = ""
                if results:
                    task_val = results[0]["Task"]
                    if isinstance(task_val, str) and "_" in task_val:
                        task_str = task_val.replace("_", "-")
                    if task_str:
                        return f"AGV {agv_id} is eligible for {task_str}:\n• Battery ({battery}%) above 25% ✓\n• Status: {status} ✓\n• Zone: {zone} ✓\n• No active reservation conflicts ✓"
                reasons = []
                if isinstance(battery, int) and battery <= 25:
                    reasons.append(f"battery ({battery}%) below 25% threshold")
                if isinstance(status, str) and status != "idle":
                    reasons.append(f"status is '{status}', requires 'idle'")
                if not reasons:
                    reasons.append("all AGVs currently assigned to other tasks")
                return f"AGV {agv_id} is not eligible for new tasks: {', '.join(reasons)}"
            elif context == "priority":
                task_info = list(self.prolog.query(f"task(Task, _, _, priority(P)), task(Task, pickup(PU), dropoff(DO), _), ({safe_agv} = Task)"))
                return f"AGV {agv_id} priority (level {context if context else 'normal'}) is determined by current task urgency and zone clearance rules. Zone: {zone}."
            elif context == "charging":
                bay = self.get_charging_bay(agv_id)
                return f"AGV {agv_id} assigned to {bay} based on:\n• Battery: {battery}%\n• Zone proximity: {zone}\n• Charging bay queue lengths"
        except Exception:
            pass
        return f"Unable to query Prolog for {agv_id} — check KB state."
