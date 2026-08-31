"""Bridge between the live simulation and the SWI-Prolog dispatch KB.

The decision itself happens in Prolog (see prolog_kb/dispatch.pl): the
backend injects current fleet facts (AGV status/battery/node, pending tasks
with their age, road-network distances to each pickup, congested "hot"
nodes) and asks SWI-Prolog to run `dispatch_round/0`. The KB prints one JSON
document (trace rows + decisions) between JSON_BEGIN/JSON_END markers; this
module parses it structurally. Every decision carries the grounded rule
chain ("why": nearest, tie_break_battery, congestion_avoided or
only_candidate) plus an eligibility trace (candidates and per-AGV
rejections) for the UI.

If `swipl` is not installed (or times out), dispatch() returns ok=False and
callers degrade to their Python fallback — the app must never crash because
Prolog is missing.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from typing import Optional

KB_PATH = Path(__file__).parent / "prolog_kb" / "dispatch.pl"
# A normal round is well under 200 ms; the cap only exists so a wedged swipl
# cannot stall the assignment loop for long — callers fall back cleanly.
TIMEOUT_S = 1.5

_JSON_RE = re.compile(r"JSON_BEGIN\s*(\{.*\})\s*JSON_END", re.DOTALL)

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
    sim_time: float = 0.0,
    hot_nodes: Optional[dict] = None,
    wait_boost_after_s: Optional[float] = None,
    congestion_penalty_per_m: Optional[float] = None,
    distances: Optional[dict] = None,
) -> str:
    """Assemble the runtime FACTS into a single loadable Prolog program.

    All decision logic lives in prolog_kb/dispatch.pl — this appends only
    facts (and knob overrides). Objects are duck-typed (AGV/task objects from
    simulation.py, graph from graph.py) so this module never imports the
    simulation package. All non-crane AGVs are asserted with their real
    status so the KB's eligibility trace can show why busy/low AGVs are
    skipped.

    sim_time enables wait-time priority escalation (task age is a fact);
    hot_nodes maps node id -> congestion level for the corridor penalty rule;
    distances maps (agv_id, pickup_node) -> road-network metres for idle AGVs
    (missing pairs fall back to a straight-line estimate); the two tuning
    values retract the KB's default knobs and assert the tuned ones.
    """
    lines = [f"/* HarborFlow dispatch facts @ {time.time():.0f} */"]
    lines.append(f"battery_floor({battery_threshold:.1f}).")

    # Tuned KB knobs override the static defaults in dispatch.pl.
    if wait_boost_after_s is not None:
        lines.append(
            f":- retractall(wait_boost_after(_)), "
            f"asserta(wait_boost_after({float(wait_boost_after_s):.1f}))."
        )
    if congestion_penalty_per_m is not None:
        lines.append(
            f":- retractall(congestion_penalty_per(_)), "
            f"asserta(congestion_penalty_per({float(congestion_penalty_per_m):.1f}))."
        )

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

    # Group facts per predicate (task/5, then dist/3, then crosses/3) so the
    # generated program has no interleaved clause groups — SWI warns about
    # "clauses not together" otherwise.
    task_lines: list[str] = []
    dist_lines: list[str] = []
    cross_lines: list[str] = []
    for task in pending_tasks:
        priority = _priority_int(task.priority)
        created = float(getattr(task, "created_at", 0.0) or 0.0)
        age = max(0.0, sim_time - created)
        task_lines.append(
            f"task({_quote(task.id)}, {_quote(task.pickup_node)}, "
            f"{_quote(task.dropoff_node)}, {priority}, {age:.1f})."
        )
        pickup = graph.nodes.get(task.pickup_node)
        if pickup is None or not agvs:
            continue
        for agv in agvs:
            dx = agv.x - pickup.x
            dy = agv.y - pickup.y
            d = (dx * dx + dy * dy) ** 0.5
            # Prefer the caller-provided real road distance; the
            # straight-line value is the fallback (non-idle AGVs).
            d = float((distances or {}).get((agv.id, task.pickup_node), d))
            dist_lines.append(
                f"dist({_quote(agv.id)}, {_quote(task.pickup_node)}, {d:.3f})."
            )
            exposure = _corridor_exposure(
                agv.x, agv.y, pickup.x, pickup.y, hot_xy
            )
            if exposure > 0:
                cross_lines.append(
                    f"crosses({_quote(agv.id)}, {_quote(task.id)}, {exposure:.2f})."
                )

    lines.extend(task_lines + dist_lines + cross_lines)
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


def dispatch(
    agvs: list,
    pending_tasks: list,
    graph,
    battery_threshold: float,
    sim_time: float = 0.0,
    hot_nodes: Optional[dict] = None,
    source: str = "dispatch",
    wait_boost_after_s: Optional[float] = None,
    congestion_penalty_per_m: Optional[float] = None,
    distances: Optional[dict] = None,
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
        wait_boost_after_s / congestion_penalty_per_m: tuned KB knob values;
            None leaves the dispatch.pl defaults in place.
        distances: optional {(agv_id, pickup_node): metres} of real
            road-network path lengths (see Simulation._dispatch_distances);
            missing pairs degrade to straight-line estimates.

    Returns:
        {"ok": bool, "decisions": [...], "trace": {"candidates": [...],
         "rejected": [...]}, "elapsed_ms": float, "error": str|None}

    decisions entries:
        {"task_id", "agv_id", "source", "battery", "node", "distance"?,
         "effective_cost", "pickup", "priority" (effective),
         "base_priority" (when boosted), "why"}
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
        "outcome": "error",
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
                agvs,
                pending_tasks,
                graph,
                battery_threshold,
                sim_time,
                hot_nodes,
                wait_boost_after_s,
                congestion_penalty_per_m,
                distances,
            )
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

    m = _JSON_RE.search(proc.stdout)
    if m is None:
        result["error"] = (
            f"swipl produced no decision payload: {proc.stderr.strip()[:200]}"
        )
        return result
    try:
        doc = json.loads(m.group(1))
    except json.JSONDecodeError as exc:
        result["error"] = f"unparsable swipl payload: {exc}"
        return result

    for row in doc.get("decisions", []):
        if row.get("agv_id") in (None, "none"):
            continue
        entry = {"task_id": row["task_id"], "agv_id": row["agv_id"], "source": source}
        entry.update({k: v for k, v in row.items() if k not in ("task_id", "agv_id")})
        result["decisions"].append(entry)

    for row in doc.get("trace", []):
        key = "rejected" if "reason" in row else "candidates"
        result["trace"][key].append(row)

    result["ok"] = True
    result["outcome"] = "dispatched"
    return result
