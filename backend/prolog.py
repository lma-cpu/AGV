"""Bridge between the live simulation and the SWI-Prolog dispatch KB.

The decision itself happens in Prolog (see prolog_kb/dispatch.pl): the
backend injects current fleet facts (AGV status/battery/node, pending tasks
with their age, distances, battery floor, congested "hot" nodes) and asks
SWI-Prolog to pick the best AGV per task via `best_agv/3`. The chosen AGV +
the grounded rule chain is returned so the app can explain every assignment —
and an eligibility trace (which AGVs were candidates for each task, and why
the rest were rejected) is emitted too. The KB also explains HOW the winner
won: nearest, tie broken by battery, congestion avoided, or sole candidate.

If `swipl` is not installed, dispatch() returns [] and callers degrade to
their Python fallback — the app must never crash because Prolog is missing.
"""

from __future__ import annotations

import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Optional

KB_PATH = Path(__file__).parent / "prolog_kb" / "dispatch.pl"
# Generous for a normal round (typically <200 ms) but bounded: dispatch() runs
# synchronously inside the 10 Hz simulation loop, so a hung swipl must not
# stall the whole app for long.
TIMEOUT_S = 2.5

# Compiled once, reused across dispatch rounds (~10 Hz).
_decide_re = re.compile(r"^decide\((.+),(.+)\)\.?$")
_reason_re = re.compile(r"^reason\((.+),(.+),(.+),(.+),(.+),(.+),(.+),(.+)\)\.?$")
_boost_re = re.compile(r"^boost\((.+),(.+),(.+)\)\.?$")
_candidate_re = re.compile(r"^candidate\((.+),(.+),(.+),(.+),(.+)\)\.?$")
_rejected_re = re.compile(r"^rejected\((.+),(.+),(.+),(.+),(.+),(.+)\)\.?$")

_available: Optional[bool] = None


def prolog_available() -> bool:
    global _available
    if _available is None:
        _available = shutil.which("swipl") is not None
    return _available


def _quote(atom: str) -> str:
    return "'" + atom.replace("\\", "\\\\").replace("'", "\\'").replace("%", "%%") + "'"


def _priority_int(priority) -> int:
    """Task priority -> integer rank for Prolog ordering (low < normal < high < emergency)."""
    value = str(getattr(priority, "value", priority)).lower()
    return {"low": 0, "normal": 1, "high": 2, "emergency": 3}.get(value, 1)


def _build_program(
    agvs: list,
    pending_tasks: list,
    graph,
    battery_threshold: float,
    sim_time: float = 0.0,
    hot_nodes: Optional[dict] = None,
) -> str:
    """Assemble the KB + runtime facts into a single loadable Prolog program.

    Objects are duck-typed (AGV/task objects from simulation.py, graph from
    graph.py) so this module never imports the simulation package. All
    non-crane AGVs are asserted with their real status so the KB (and the
    eligibility trace) can see why busy/low AGVs are skipped.

    sim_time enables wait-time priority escalation (task age is a fact);
    hot_nodes maps node id -> congestion level for the corridor penalty rules.
    """
    lines = [f"/* HarborFlow dispatch facts @ {time.time():.0f} */"]
    lines.append(f"battery_floor({battery_threshold:.1f}).")

    for agv in agvs:
        node = agv.current_node or ""
        status = getattr(agv.status, "value", agv.status)
        lines.append(
            f"agv({_quote(agv.id)}, {agv.battery:.2f}, {status}, {_quote(node)})."
        )

    # Congested areas: resolved coordinates for the corridor-overlap test.
    hot_xy: list[tuple[float, float, int]] = []
    for node_id, level in sorted((hot_nodes or {}).items()):
        n = graph.nodes.get(node_id)
        if n is not None and level > 0:
            hot_xy.append((n.x, n.y, int(level)))

    for task in pending_tasks:
        priority = _priority_int(task.priority)
        created = float(getattr(task, "created_at", 0.0) or 0.0)
        age = max(0.0, sim_time - created)
        lines.append(
            f"task({_quote(task.id)}, {_quote(task.pickup_node)}, "
            f"{_quote(task.dropoff_node)}, {priority}, {age:.1f})."
        )
        pickup = graph.nodes.get(task.pickup_node)
        if pickup is not None and agvs:
            for agv in agvs:
                dx = agv.x - pickup.x
                dy = agv.y - pickup.y
                d = (dx * dx + dy * dy) ** 0.5
                lines.append(
                    f"dist({_quote(agv.id)}, {_quote(task.pickup_node)}, {d:.3f})."
                )
                exposure = _corridor_exposure(
                    agv.x, agv.y, pickup.x, pickup.y, hot_xy
                )
                if exposure > 0:
                    lines.append(
                        f"crosses({_quote(agv.id)}, {_quote(task.id)}, {exposure:.2f})."
                    )

    return "\n".join(lines) + "\n"


# Corridor geometry knobs: a congested node only "blocks" an AGV when it sits
# (roughly) between that AGV and its pickup, within this perpendicular reach.
_CORRIDOR_REACH_M = 60.0


def _corridor_exposure(ax: float, ay: float, px: float, py: float, hot_xy: list) -> float:
    """How much congested area the straight AGV->pickup corridor crosses.

    For each congested node: project it onto the AGV->pickup segment; count
    it only when it lies BETWEEN them (endpoints excluded — congestion at the
    pickup itself hits every candidate equally and must not discriminate),
    fading linearly to zero at _CORRIDOR_REACH_M metres off-corridor.
    """
    dx, dy = px - ax, py - ay
    seg_len_sq = dx * dx + dy * dy
    if seg_len_sq == 0:
        return 0.0
    total = 0.0
    for hx, hy, level in hot_xy:
        t = ((hx - ax) * dx + (hy - ay) * dy) / seg_len_sq
        if t <= 0.02 or t >= 0.98:
            continue
        cx, cy = ax + t * dx, ay + t * dy
        off = ((hx - cx) ** 2 + (hy - cy) ** 2) ** 0.5
        if off < _CORRIDOR_REACH_M:
            total += level * (1.0 - off / _CORRIDOR_REACH_M)
    return total


# One round of decisions WITH an interleaved eligibility trace. For every
# pending task it emits why each AGV is/isn't eligible (candidate/5 or
# rejected/6), then the chosen AGV + rule chain (decide/2, reason/8, boost/3).
# Task ordering, cost, tie-breaks and escalation all live in the KB rules —
# this template only drives them and prints the trace.
_ROUND_PREDICATE = """

% --- eligibility trace + decisions for one round ---
dispatch_round :-
    findall(P-Task,
            ( task(Task, _, _, _, _), effective_priority(Task, P) ),
            TaskPairs),
    sort(TaskPairs, TaskAsc),
    reverse(TaskAsc, TaskDesc),
    forall(member(_-Task, TaskDesc),
        (   task(Task, Pickup, _, _, _),
            findall(Agv, agv(Agv, _, _, _), Agvs),
            forall(member(Agv, Agvs),
                (   agv(Agv, Battery, Status, _),
                    battery_floor(Floor),
                    dist(Agv, Pickup, Dist),
                    (   Status \\= idle
                    ->  format('rejected(~w,~w,~w,~w,~w,not_idle).~n',
                               [Task, Agv, Battery, Floor, Dist])
                    ;   Battery < Floor
                    ->  format('rejected(~w,~w,~w,~w,~w,below_floor).~n',
                               [Task, Agv, Battery, Floor, Dist])
                    ;   chosen(Agv)
                    ->  format('rejected(~w,~w,~w,~w,~w,already_chosen).~n',
                               [Task, Agv, Battery, Floor, Dist])
                    ;   format('candidate(~w,~w,~w,~w,~w).~n',
                               [Task, Agv, Battery, Status, Dist])
                    ))),
            (   best_agv(Task, Best, Why),
                effective_priority(Task, FPrio),
                task(Task, _, _, BPrio, _),
                agv(Best, Battery, idle, Node),
                cost(Best, Task, C),
                dist(Best, Pickup, Distance),
                assertz(chosen(Best)),
                format('decide(~w,~w).~n', [Task, Best]),
                format('reason(~w,~w,~w,~w,~w,~w,~w,~w).~n',
                       [Task, Best, Battery, Node, C, Pickup, FPrio, Why]),
                (   FPrio > BPrio
                ->  format('boost(~w,~w,~w).~n', [Task, BPrio, FPrio])
                ;   true
                )
            ;   format('decide(~w,none).~n', [Task])
            )
        )).
"""


def dispatch(
    agvs: list,
    pending_tasks: list,
    graph,
    battery_threshold: float,
    sim_time: float = 0.0,
    hot_nodes: Optional[dict] = None,
    source: str = "dispatch",
) -> dict:
    """One SWI-Prolog round: decide every pending task.

    Args:
        agvs: all non-crane AGVs (any status), so the KB can see why busy or
            low-battery AGVs are excluded.
        pending_tasks: tasks awaiting dispatch.
        sim_time: current sim clock — enables wait-time priority escalation.
        hot_nodes: node id -> congestion level; drives the KB's congestion
            penalty rule.
        source: who asked for this round ("dispatch" or "reassignment") —
            surfaced in the UI trace so recovery rounds are visible.

    Returns:
        {"ok": bool, "decisions": [...], "trace": {"candidates": [...],
         "rejected": [...]}, "elapsed_ms": float, "error": str|None}

    decisions entries:
        {"task_id", "agv_id", "battery", "node", "distance", "pickup",
         "priority" (effective), "base_priority" (when boosted),
         "effective_cost", "why", "source"}
    trace.candidates entries:
        {"task_id", "agv_id", "battery", "status", "distance"}
    trace.rejected entries:
        {"task_id", "agv_id", "battery", "floor", "distance", "reason"}
        reason in {"not_idle", "below_floor", "already_chosen"}
    `ok` is False (and decisions []) when swipl is unavailable or the query
    fails, so callers can fall back to a Python policy.
    """
    started = time.monotonic()
    result: dict = {
        "ok": False,
        "source": source,
        "decisions": [],
        "trace": {"candidates": [], "rejected": []},
        "elapsed_ms": 0.0,
        "error": None,
    }

    if not prolog_available():
        result["error"] = "swipl not found on PATH"
        return result

    try:
        program = (
            KB_PATH.read_text(encoding="utf-8")
            + _build_program(
                agvs, pending_tasks, graph, battery_threshold, sim_time, hot_nodes
            )
            + _ROUND_PREDICATE
        )
    except OSError as exc:
        result["error"] = f"could not read KB: {exc}"
        return result

    with tempfile.NamedTemporaryFile(
        mode="w", suffix=".pl", delete=False, encoding="utf-8"
    ) as f:
        f.write(program)
        tmp_path = Path(f.name)

    try:
        proc = subprocess.run(
            ["swipl", "-q", "-f", str(tmp_path), "-g", "dispatch_round, halt"],
            capture_output=True,
            text=True,
            timeout=TIMEOUT_S,
        )
    except (subprocess.TimeoutExpired, OSError) as exc:
        result["error"] = f"swipl run failed: {exc}"
        return result
    finally:
        tmp_path.unlink(missing_ok=True)

    result["elapsed_ms"] = round((time.monotonic() - started) * 1000, 1)

    if proc.returncode != 0:
        result["error"] = (
            f"swipl failed (rc={proc.returncode}): {proc.stderr.strip()[:200]}"
        )
        return result

    by_task: dict[str, dict] = {}

    for line in proc.stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        m = _decide_re.match(line)
        if m:
            task_id, agv_id = m.group(1), m.group(2)
            by_task[task_id] = {
                "task_id": task_id,
                "agv_id": None if agv_id == "none" else agv_id,
                "source": source,
            }
            continue
        m = _reason_re.match(line)
        if m:
            task_id = m.group(1)
            entry = by_task.setdefault(
                task_id,
                {"task_id": task_id, "agv_id": None, "source": source},
            )
            entry.update(
                {
                    "agv_id": m.group(2),
                    "battery": float(m.group(3)),
                    "node": m.group(4),
                    "effective_cost": int(m.group(5)),
                    "pickup": m.group(6),
                    "priority": int(m.group(7)),
                    "why": m.group(8),
                }
            )
            continue
        m = _boost_re.match(line)
        if m:
            entry = by_task.setdefault(
                m.group(1),
                {"task_id": m.group(1), "agv_id": None, "source": source},
            )
            entry["base_priority"] = int(m.group(2))
            continue
        m = _candidate_re.match(line)
        if m:
            result["trace"]["candidates"].append(
                {
                    "task_id": m.group(1),
                    "agv_id": m.group(2),
                    "battery": float(m.group(3)),
                    "status": m.group(4),
                    "distance": float(m.group(5)),
                }
            )
            continue
        m = _rejected_re.match(line)
        if m:
            result["trace"]["rejected"].append(
                {
                    "task_id": m.group(1),
                    "agv_id": m.group(2),
                    "battery": float(m.group(3)),
                    "floor": float(m.group(4)),
                    "distance": float(m.group(5)),
                    "reason": m.group(6),
                }
            )

    result["decisions"] = [
        d for d in by_task.values() if d.get("agv_id") is not None
    ]
    result["ok"] = True
    return result
