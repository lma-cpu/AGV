"""Bridge between the live simulation and the SWI-Prolog dispatch KB.

The decision itself happens in Prolog (see prolog_kb/dispatch.pl): the
backend injects current fleet facts (AGV status/battery/node, pending tasks,
distances, battery floor) and asks SWI-Prolog to pick the best AGV per task
via `best_agv/2`. The chosen AGV + the grounded rule chain is returned so the
app can explain every assignment — and an eligibility trace (which AGVs were
candidates for each task, and why the rest were rejected) is emitted too.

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

_available: Optional[bool] = None


def prolog_available() -> bool:
    global _available
    if _available is None:
        _available = shutil.which("swipl") is not None
    return _available


def _quote(atom: str) -> str:
    return "'" + atom.replace("\\", "\\\\").replace("'", "\\'") + "'"


def _priority_int(priority) -> int:
    """Task priority -> integer rank for Prolog ordering (low < normal < high < emergency)."""
    value = str(getattr(priority, "value", priority)).lower()
    return {"low": 0, "normal": 1, "high": 2, "emergency": 3}.get(value, 1)


def _build_program(
    agvs: list,
    pending_tasks: list,
    graph,
    battery_threshold: float,
) -> str:
    """Assemble the KB + runtime facts into a single loadable Prolog program.

    Objects are duck-typed (AGV/task objects from simulation.py, graph from
    graph.py) so this module never imports the simulation package. All
    non-crane AGVs are asserted with their real status so the KB (and the
    eligibility trace) can see why busy/low AGVs are skipped.
    """
    lines = [f"/* HarborFlow dispatch facts @ {time.time():.0f} */"]
    lines.append(f"battery_floor({battery_threshold:.1f}).")

    for agv in agvs:
        node = agv.current_node or ""
        status = getattr(agv.status, "value", agv.status)
        lines.append(
            f"agv({_quote(agv.id)}, {agv.battery:.2f}, {status}, {_quote(node)})."
        )

    for task in pending_tasks:
        priority = _priority_int(task.priority)
        lines.append(
            f"task({_quote(task.id)}, {_quote(task.pickup_node)}, "
            f"{_quote(task.dropoff_node)}, {priority})."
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

    return "\n".join(lines) + "\n"


# One round of decisions WITH an interleaved eligibility trace. For every
# pending task it emits why each AGV is/isn't eligible (candidate/5 or
# rejected/6), then the chosen AGV + rule chain (decide/2, reason/7) exactly
# as run/0 in the KB does — but the trace shows the reasoning at the moment
# of each decision, so already_chosen is visible for later tasks.
_ROUND_PREDICATE = """

% --- eligibility trace + decisions for one round ---
dispatch_round :-
    findall(P-Task, task(Task, _, _, _), TaskPairs),
    sort(TaskPairs, TaskAsc),
    reverse(TaskAsc, TaskDesc),
    forall(member(_-Task, TaskDesc),
        (   task(Task, Pickup, _, _),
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
            (   best_agv(Task, Best)
            ->  task(Task, Pickup, _, Priority),
                agv(Best, Battery, idle, Node),
                dist(Best, Pickup, Distance),
                assertz(chosen(Best)),
                format('decide(~w,~w).~n', [Task, Best]),
                format('reason(~w,~w,~w,~w,~w,~w,~w).~n',
                       [Task, Best, Battery, Node, Distance, Pickup, Priority])
            ;   format('decide(~w,none).~n', [Task])
            )
        )).
"""


def dispatch(
    agvs: list,
    pending_tasks: list,
    graph,
    battery_threshold: float,
) -> dict:
    """One SWI-Prolog round: decide every pending task.

    Args:
        agvs: all non-crane AGVs (any status), so the KB can see why busy or
            low-battery AGVs are excluded.
        pending_tasks: tasks awaiting dispatch.

    Returns:
        {"ok": bool, "decisions": [...], "trace": {"candidates": [...],
         "rejected": [...]}, "elapsed_ms": float, "error": str|None}

    decisions entries:
        {"task_id", "agv_id", "battery", "node", "distance",
         "pickup", "priority"}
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
            + _build_program(agvs, pending_tasks, graph, battery_threshold)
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

    decide_re = re.compile(r"^decide\((.+),(.+)\)\.?$")
    reason_re = re.compile(
        r"^reason\((.+),(.+),(.+),(.+),(.+),(.+),(.+)\)\.?$"
    )
    candidate_re = re.compile(
        r"^candidate\((.+),(.+),(.+),(.+),(.+)\)\.?$"
    )
    rejected_re = re.compile(
        r"^rejected\((.+),(.+),(.+),(.+),(.+),(.+)\)\.?$"
    )
    by_task: dict[str, dict] = {}

    for line in proc.stdout.splitlines():
        line = line.strip()
        if not line:
            continue
        m = decide_re.match(line)
        if m:
            task_id, agv_id = m.group(1), m.group(2)
            by_task[task_id] = {
                "task_id": task_id,
                "agv_id": None if agv_id == "none" else agv_id,
            }
            continue
        m = reason_re.match(line)
        if m:
            task_id = m.group(1)
            entry = by_task.setdefault(
                task_id,
                {"task_id": task_id, "agv_id": None},
            )
            entry.update(
                {
                    "agv_id": m.group(2),
                    "battery": float(m.group(3)),
                    "node": m.group(4),
                    "distance": float(m.group(5)),
                    "pickup": m.group(6),
                    "priority": int(m.group(7)),
                }
            )
            continue
        m = candidate_re.match(line)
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
        m = rejected_re.match(line)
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
