# Prolog Bridge (`prolog.py`) — Line-by-Line Explanation

This document explains **every line** of `backend/prolog.py` — the Python bridge that
connects the live simulation to the SWI-Prolog dispatch knowledge base. Its companion
document, `docs/PROLOG_EXPLAINED.md`, already walks through every line of the knowledge
base itself (`backend/prolog_kb/dispatch.pl`); read that first if you have not, because
the two files are designed as a pair:

| Layer | File | Role |
|---|---|---|
| Knowledge base (rules) | `backend/prolog_kb/dispatch.pl` | Decides *which AGV takes which task* — an actual Prolog program |
| Bridge (this file) | `backend/prolog.py` | Feeds live facts to Prolog, runs `swipl`, parses the JSON result |
| Caller | `backend/simulation.py` | Decides when to dispatch, handles fallback and history |
| Demo | `backend/prolog_demo.py` | Prints a human-readable end-to-end walkthrough |

**One-round flow at a glance:**

```
simulation.tick()
 └─ _assign_via_prolog()            (simulation.py)
     └─ dispatch()                  (this file)
         ├─ read dispatch.pl        (the rules)
         ├─ _build_program()        (the live facts)
         ├─ write temp .pl file
         ├─ swipl -q -f tmp -g "dispatch_round, halt"
         ├─ regex-extract JSON document between JSON_BEGIN / JSON_END
         ├─ json.loads()
         └─ re-shape into decisions + trace, return dict
```

The whole module imports **nothing from the simulation package** — the `dispatch()`
caller passes in plain objects (AGVs, tasks, graph) that the bridge touches via duck
typing (`getattr`/`.x`/`.y`). That is a deliberate design boundary: the bridge knows
only "how to talk to Prolog", never "what the simulation is".

---

## Table of Contents

1. [[#1. Module docstring — the contract|Module docstring — the contract]]
2. [[#2. Imports & module constants|Imports & module constants]]
3. [[#3. `prolog_available` — cached capability probe|`prolog_available` — cached capability probe]]
4. [[#4. `_quote` — safe Prolog atom quoting|`_quote` — safe Prolog atom quoting]]
5. [[#5. `_priority_int` — priority enum to rank|`_priority_int` — priority enum to rank]]
6. [[#6. `_build_program` — assembling the runtime facts|`_build_program` — assembling the runtime facts]]
7. [[#7. `_corridor_exposure` — the congestion geometry|`_corridor_exposure` — the congestion geometry]]
8. [[#8. `dispatch` — the public entry point|`dispatch` — the public entry point]]
9. [[#9. Data contract & error strategy|Data contract & error strategy]]
10. [[#10. Lifecycle & performance notes|Lifecycle & performance notes]]

---

## 1. Module docstring — the contract (lines 1–16)

```python
"""Bridge between the live simulation and the SWI-Prolog dispatch KB.

The decision itself happens in Prolog (see prolog_kb/dispatch.pl): the
backend injects current fleet facts (AGV status/battery/node, pending tasks,
road-network distances to each pickup, congested "hot"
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
```

- The docstring states the **division of labour**: all decision *logic* lives in Prolog;
  this module only does three mechanical jobs — *inject facts*, *run swipl*, *parse the
  produced JSON*.
- It names the exact rule that gets executed: `dispatch_round/0` (see
  PROLOG_EXPLAINED.md §11).
- It names the output format: **one JSON document between `JSON_BEGIN` and `JSON_END`
  markers**, containing `decisions` (who was assigned) and a `trace` (why everyone was in
  or out). This is what the frontend "Prolog Inspector" renders.
- The final paragraph is a **non-negotiable availability contract**: `ok=False` must be a
  *normal* return value, never an exception. The caller (`simulation.py`) treats a
  non-`ok` round as "fall back to the Python nearest policy" — the app degrades
  gracefully instead of crashing when Prolog is missing.

---

## 2. Imports & module constants (lines 18–36)

```python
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
```

- `from __future__ import annotations` — makes all annotations lazy strings, so the
  code can reference types without importing them (here everything is duck-typed anyway).
- **`import re`** — the regex engine used later to slice the JSON payload out of Prolog's
  stdout.
- **`import shutil`** — `shutil.which()` is the cross-platform "is this executable on
  PATH?" probe.
- **`import subprocess`** — creates the OS-level `swipl` process. This is the only
  place the system actually "talks" to Prolog.
- **`import tempfile`** — allocates the throwaway `.pl` file that holds the joined
  knowledge base + injected facts.
- **`import time`** — `time.monotonic()` for elapsed-time measurement (monotonic = immune
  to clock adjustments, correct for durations), and `time.time()` for the round-stamp in
  the generated comment.
- `from pathlib import Path` — modern path handling; `Path(__file__).parent` resolves the
  *docs-adjacent* `prolog_kb/dispatch.pl` relative to this file's own location, so the
  module works no matter the current working directory.
- **`KB_PATH`** — the on-disk location of the knowledge base. `Path(__file__).parent`
  is the `backend/` directory, so this is `backend/prolog_kb/dispatch.pl`.
- **`TIMEOUT_S = 1.5`** — the hard ceiling for one `swipl` invocation. Note the comment:
  a normal round is well under **200 ms** — the 1.5 s cap is purely a safety valve so a
  wedged Prolog process cannot freeze the 10 Hz assignment loop; on timeout the caller's
  Python fallback takes over.
- **`_JSON_RE`** — a compiled regular expression that captures the JSON object `( \{.*\} )`
  sitting between `JSON_BEGIN` and `JSON_END`, allowing surrounding whitespace (`\s*`).
  `re.DOTALL` makes `.*` also match newlines — the JSON document spans multiple lines.
  (The `.*` is greedy, matching up to the *last* `JSON_END`, which is fine since the KB
  prints exactly one document.)
- **`_available: Optional[bool] = None`** — a module-level memo cache for the
  "is swipl installed?" answer (`None` = unknown yet). Avoids re-probing the PATH every
  single dispatch round.

---

## 3. `prolog_available` — cached capability probe (lines 39–43)

```python
def prolog_available() -> bool:
    global _available
    if _available is None:
        _available = shutil.which("swipl") is not None
    return _available
```

- Looks up the `swipl` executable once (`shutil.which("swipl")`), caches the boolean in
  the module global `_available`, and returns it.
- Later calls skip the PATH search entirely — at 10 Hz assignment rounds this matters.
- **Design note:** the result is cached forever (even if swipl is later installed). This
  is intentional and simple: capability is decided at startup. The frontend exposes the
  same answer via `GET /api/prolog/status`.

---

## 4. `_quote` — safe Prolog atom quoting (lines 46–47)

```python
def _quote(atom: str) -> str:
    return "'" + atom.replace("\\", "\\\\").replace("'", "\\'") + "'"
```

- Every string that gets injected into a fact (an AGV id like `AGV-04`, a node like
  `QC-1`) must become a *valid Prolog atom*. Prolog atoms are written as quoted strings:
  `'AGV-04'`.
- **Escaping:** a `\` becomes `\\` and a `'` becomes `\'` *inside* the atom, so an id
  containing either character cannot break out of the quotes and cannot break the Prolog
  program. (IDs in this codebase never contain these characters, but the guard keeps the
  bridge safe against future inputs — akin to SQL injection prevention, this is
  "term injection" prevention.)
- The result is guaranteed to bracket the string in single quotes even if the original
  value looks like a number or a built-in keyword.

---

## 5. `_priority_int` — priority enum to rank (lines 50–53)

```python
def _priority_int(priority) -> int:
    """Task priority -> integer rank for Prolog ordering (low < normal < high < emergency)."""
    value = str(getattr(priority, "value", priority)).lower()
    return {"low": 0, "normal": 1, "high": 2, "emergency": 3}.get(value, 1)
```

- Task priority arrives from `tasks.py` as a string *or* an enum (duck-typed, no import).
  `getattr(priority, "value", priority)` unwraps the enum to its `.value` string; wrap
  in `str(...).lower()` to normalise either input form.
- Maps to an **integer rank**: `low=0, normal=1, high=2, emergency=3`.
- **Why integers?** In `dispatch.pl`, `dispatch_round/0` sorts tasks *descending* by
  this first element of `P-T` pairs, so higher-priority tasks are decided first (see
  PROLOG_EXPLAINED.md §11). Prolog `sort/2` compares terms; plain numbers sort
  predictably.
- **Fallback `, 1`** — an unrecognised value silently becomes `normal`. Safe default (the
  KB still makes coherent decisions) rather than raising.

---

## 6. `_build_program` — assembling the runtime facts (lines 56–137)

```python
def _build_program(
    agvs: list,
    pending_tasks: list,
    graph,
    battery_threshold: float,
    hot_nodes: Optional[dict] = None,
    congestion_penalty_per_m: Optional[float] = None,
    distances: Optional[dict] = None,
) -> str:
```

- Signature takes **objects, not imports**: `agvs` (AGV objects, any status), `pending_tasks`
  (Task objects), `graph` (the `PortGraph`), plus optional tuning inputs. Its one job is
  to return the *facts-only* tail of the Prolog program that will be appended to the KB.
- The knowledge base already declares every fact predicate it consumes as `dynamic`
  (see PROLOG_EXPLAINED.md §2), so appending facts is always legal.

### 6a. The header + battery floor (lines 79–80)

```python
    lines = [f"/* HarborFlow dispatch facts @ {time.time():.0f} */"]
    lines.append(f"battery_floor({battery_threshold:.1f}).")
```

- A Prolog `/* ... */` **comment** stamps the wall-clock time the facts were generated —
  purely diagnostic, so a saved trace can be dated.
- `battery_floor(<threshold>).` asserts the *safety floor*: an AGV must have at least
  this battery % to be eligible. It comes from `SimConfig.battery_threshold` (default
  35.0) and is consumed by `eligible/1` in the KB.

### 6b. Tuned knob override (lines 83–87)

```python
    if congestion_penalty_per_m is not None:
        lines.append(
            f":- retractall(congestion_penalty_per(_)), "
            f"asserta(congestion_penalty_per({float(congestion_penalty_per_m):.1f}))."
        )
```

- The tuning knob `congestion_penalty_per/1` has a static default (12) inside
  `dispatch.pl` (see PROLOG_EXPLAINED.md §3).
- When the operator has changed it at runtime (via `PUT /api/prolog/tuning`), the bridge
  injects a **directive** that first `retractall`-removes the static/previous value, then
  `asserta`-adds the tuned one **before any query runs**. This is how a KB constant becomes
  runtime-tunable without editing/deploying Prolog code.

### 6c. AGV facts — every vehicle, every status (lines 89–94)

```python
    for agv in agvs:
        node = agv.current_node or ""
        status = getattr(agv.status, "value", agv.status)
        lines.append(
            f"agv({_quote(agv.id)}, {agv.battery:.2f}, {status}, {_quote(node)})."
        )
```

- Emits one `agv(Id, Battery, Status, Node)` fact per AGV — **including busy, low,
  charging and disabled ones**, because the eligibility *trace* must be able to show
  *why* those were skipped (`not_idle`, `below_floor`, `already_chosen` — see
  PROLOG_EXPLAINED.md §9).
- `getattr(agv.status, "value", agv.status)` unwraps the `AGVStatus` enum to its string
  (`idle`, `en_route`, ...) just like `_priority_int` does for task priority.
- Battery is emitted at **2 decimal places** (`:.2f`) so near-equal batteries stay
  distinguishable in the KB's "prefer higher battery" tie-break (`best_agv/3` negates
  battery internally; see PROLOG_EXPLAINED.md §8).

### 6d. Resolving "hot" congested nodes to coordinates (lines 96–101)

```python
    hot_xy: list[tuple[float, float, int]] = []
    for node_id, level in sorted((hot_nodes or {}).items()):
        n = graph.nodes.get(node_id)
        if n is not None and level > 0:
            hot_xy.append((n.x, n.y, int(level)))
```

- `hot_nodes` maps `node_id -> congestion level`. It is produced by
  `Simulation._hot_nodes()` in `simulation.py`, which sums each incident edge's congestion
  per node (deduplicating the mirrored two-way-edge pairs by object identity).
- The bridge resolves each hot node's **x,y coordinates** and keeps only `level > 0`.
  Coordinates are what the corridor test below needs; congestion "levels" are carried
  along as integer weights. `sorted(...)` keeps output deterministic.

### 6e. Per-task facts: task, dist, crosses (lines 106–136)

```python
    task_lines: list[str] = []
    dist_lines: list[str] = []
    cross_lines: list[str] = []
    for task in pending_tasks:
        priority = _priority_int(task.priority)
        task_lines.append(
            f"task({_quote(task.id)}, {_quote(task.pickup_node)}, "
            f"{_quote(task.dropoff_node)}, {priority})."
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
```

- Facts are grouped **per predicate** (`task`, then `dist`, then `crosses`) and only then
  concatenated. The comment at lines 103–105 explains why: SWI-Prolog emits a
  "**clauses not together**" warning (and may act unexpectedly) when clauses of one
  predicate are interleaved with another.
- **`task(Id, Pickup, Dropoff, Priority)`** — arity 4, matching the KB's
  `:- dynamic task/4.` (the in-source comment on line 103 says `task/5`; that is a stale
  typo — the generated fact and the KB declaration are both arity 4). The dropoff node is
  included even though `eligible/1`/`cost/3` only read the pickup and priority — it rides
  along so the *decisions* output is complete.
- **`dist(AgvId, PickupNode, Metres)`** — one per AGV × pickup pair.
  - The straight-line Euclidean distance `(dx*dx + dy*dy) ** 0.5` is computed first as a
    cheap default.
  - Then `(distances or {}).get((agv.id, task.pickup_node), d)` **overrides** it with the
    caller-supplied *real road-network* distance when available (see the `distances`
    parameter).
  - **Why the override?** In a strictly one-way yard, crow-flies "nearest" is frequently
    *not* nearest by road. `Simulation._dispatch_distances()` runs the configured router
    (A* or Dijkstra) from each idle AGV's node to each pickup, memoising per node-pair —
    and emits a large sentinel for unreachable pairs so they *sort last* yet stay finite
    and visible in the trace.
  - **Why the fallback?** Non-idle AGVs cannot be chosen anyway, but they must still have
    a `dist` fact so the eligibility trace can display a meaningful `distance` for their
    `not_idle` rejection row.
- **`crosses(AgvId, TaskId, Exposure)`** — only asserted when the corridor test finds
  `exposure > 0` (line 131). The KB's `penalty/3` treats a *missing* `crosses` fact as
  zero exposure (`P = 0`), so emitting nothing is exactly equivalent to "no penalty" —
  and keeps the program smaller by omitting millions of zero rows.
- The whole method returns the joined fact text (plus trailing newline). When stacked on
  top of `KB_PATH.read_text(...)` in `dispatch()`, the result is a **self-contained Prolog
  program**: rule module + overrides + facts + the `dispatch_round.` query (added on the
  command line, see §8).

---

## 7. `_corridor_exposure` — the congestion geometry (lines 140–166)

```python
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
```

- `_CORRIDOR_REACH_M = 60.0` — the perpendicular reach of the "corridor" band around the
  straight AGV→pickup line. A congested node more than 60 m *off* the line does not
  penalise this AGV.
- **Purpose:** compute a scalar `Exposure` for the KB's congestion penalty: "how much of
  the congestion the AGV will drive *through* on the way to the pickup". This becomes the
  `crosses/3` fact, which `penalty/3` multiplies by `congestion_penalty_per` to make
  `write` the AGV's `effective_cost` (see PROLOG_EXPLAINED.md §5–§6).
- **Projection math** (line 159): for each hot node `(hx, hy, level)`, the scalar
  `t = ((hx-ax)*dx + (hy-ay)*dy) / seg_len_sq` is the fraction along the AGV→pickup
  segment where that node's perpendicular foot lands:
  - `t = 0` ⇒ the node sits beside the AGV; `t = 1` ⇒ beside the pickup.
  - `t <= 0.02 or t >= 0.98` → **skip** (lines 160–161). This excludes the endpoints, by
    design: congestion *at the pickup itself* hits every candidate equally, so it must
    not discriminate — otherwise the dispatcher would penalise AGVs for a busy pickup
    that no AGV can avoid.
  - Otherwise the foot point `(cx, cy)` is computed (line 162) and `off` is the node's
    perpendicular distance off the segment (line 163).
- **Linear fade** (lines 164–165): a node within reach contributes
  `level * (1.0 - off / _CORRIDOR_REACH_M)` — full weight right on the line, falling to
  zero at 60 m off it. So congestion the AGV drives directly through counts most.
- Zero segment length (AGV literally on the pickup) short-circuits to `0.0` (line 155–156)
  — nothing to compute.

---

## 8. `dispatch` — the public entry point (lines 169–294)

```python
def dispatch(
    agvs: list,
    pending_tasks: list,
    graph,
    battery_threshold: float,
    hot_nodes: Optional[dict] = None,
    source: str = "dispatch",
    congestion_penalty_per_m: Optional[float] = None,
    distances: Optional[dict] = None,
) -> dict:
```

- This is the *only* function the rest of the system calls (via
  `from .prolog import dispatch as prolog_dispatch` in `simulation.py`). One call =
  one full **dispatch round** for *all* pending tasks (batched, so one swipl process
  serves the whole tick).
- Parameters:
  - `agvs` — the **entire** non-crane fleet (any status), so traces can show rejections.
  - `pending_tasks` — tasks awaiting assignment this round.
  - `graph` — the `PortGraph` (used to resolve node coordinates).
  - `battery_threshold` — becomes the KB's `battery_floor/1`.
  - `hot_nodes` — node→level congestion map (from `Simulation._hot_nodes()`).
  - `source` — `"dispatch"` (normal tick) or `"reassignment"` (low-battery recovery
    round); surfaced in the UI so recovery decisions are visually distinct.
  - `congestion_penalty_per_m` — tuned knob, or `None` to keep the KB default.
  - `distances` — real road distances, or `None` to use straight-line everywhere.
- **Returns** the result dict (detailed in §9).

### 8a. Result scaffold + availability gate (lines 210–223)

```python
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
```

- `time.monotonic()` starts the elapsed clock (monotonic ⇒ immune to system clock jumps).
- The result dict is **pre-filled for failure**: `ok=False`, empty `decisions`/`trace`,
  numeric `elapsed_ms` guaranteed, `error=None`. Callers can rely on the *shape* of the
  return value in every code path.
- If swipl is missing, the gate returns immediately with a human-readable `error`. No
  exception, no partial state.

### 8b. Assemble the full program (lines 225–240)

```python
    try:
        program = (
            KB_PATH.read_text(encoding="utf-8")
            + _build_program(
                agvs,
                pending_tasks,
                graph,
                battery_threshold,
                hot_nodes,
                congestion_penalty_per_m,
                distances,
            )
        )
    except OSError as exc:
        result["error"] = f"could not read KB: {exc}"
        return result
```

- `program` = **KB file contents** (the rules) `+` **generated facts** (from `_build_program`).
- Reading the KB is wrapped in `try/except OSError` — a missing/unreadable
  `dispatch.pl` must fail *softly* (into the fallback), not crash the tick.
- Ordering matters and is safe: rules first, then facts; the KB's `dynamic` declarations
  (see PROLOG_EXPLAINED.md §2) legalise the appended facts; the knob-override directive
  sits between them.

### 8c. Write the throwaway temp file (lines 242–246)

```python
    with tempfile.NamedTemporaryFile(
        mode="w", suffix=".pl", delete=False, encoding="utf-8"
    ) as f:
        f.write(program)
        tmp_path = Path(f.name)
```

- `swipl` loads programs from a file path, so the assembled program is written to a
  temporary `.pl` file. `mode="w"` + `encoding="utf-8"` (Prolog input may contain
  non-ASCII in labels; UTF-8 is explicit to make the encoding contract stable).
- `delete=False` — the file must survive until `swipl` runs; cleanup is done manually in
  the `finally` block below. (On Windows especially, `NamedTemporaryFile` with
  `delete=False` avoids file-lock conflicts.)

### 8d. The one `swipl` call (lines 248–259)

```python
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
```

- Arguments decoded:
  - `swipl` — the Prolog executable (found via PATH).
  - `-q` — **quiet** mode; suppress the welcome banner so stdout is pure program output.
  - `-f <file>` — start from this **file** (the `-` variant would mean inspect-and-stop;
    `-f` loads and continues).
  - `-g "dispatch_round, halt"` — the **goal**: run `dispatch_round` (the whole round,
    emitting the JSON), then `halt` (exit cleanly). Chaining with `,` means "run the
    round, and only if it succeeds, halt with exit 0".
- `capture_output=True` + `text=True` — stdout/stderr are captured as text (non-piped/inherit),
  so `proc.stdout` holds the JSON document.
- `timeout=TIMEOUT_S` — a wedged swipl is killed after 1.5 s and raises
  `subprocess.TimeoutExpired`, which lands in the `except` → soft failure.
- **`finally: tmp_path.unlink(missing_ok=True)`** — the temp file is deleted in *every*
  exit path (success, timeout, OSError). `missing_ok=True` swallows "already deleted" —
  this is the resource-hygiene counterpart to the `delete=False` earlier.
- **Design note (performance):** each round cold-starts a full Prolog process (typically
  <200 ms), which is why everything is **batched into one query per tick** instead of one
  query per task, and why 10 Hz is sustainable.

### 8e. Elapsed time + return-code check (lines 261–267)

```python
    result["elapsed_ms"] = round((time.monotonic() - started) * 1000, 1)

    if proc.returncode != 0:
        result["error"] = (
            f"swipl failed (rc={proc.returncode}): {proc.stderr.strip()[:200]}"
        )
        return result
```

- `elapsed_ms` is recorded *after* the process exits, so it reflects the true wall time of
  the round (including swipl startup).
- **Non-zero exit code** → the round failed inside Prolog. The error string captures the
  *first 200 characters* of stderr (`[:200]`) — enough to diagnose (a syntax error in a
  fact, a missing predicate, a directive failure) without flooding the UI with a
  multi-KB stack trace.

### 8f. Extract + parse the JSON document (lines 269–279)

```python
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
```

- `_JSON_RE.search` finds the `JSON_BEGIN {...} JSON_END` block in stdout (any pre/post
  chatter — e.g. Prolog warnings — is ignored). If absent, the round fails with a
  diagnostic.
- `json.loads(m.group(1))` parses just the captured object. Because the KB emits **bare
  JSON via `json_write_dict/3`** (see PROLOG_EXPLAINED.md §10–§11), Python's parser and
  Prolog's serializer agree on the structure — no fragile text scraping. A malformed
  document is caught by `except json.JSONDecodeError`.

### 8g. Re-shape decisions (lines 281–286)

```python
    for row in doc.get("decisions", []):
        if row.get("agv_id") in (None, "none"):
            continue
        entry = {"task_id": row["task_id"], "agv_id": row["agv_id"], "source": source}
        entry.update({k: v for k, v in row.items() if k not in ("task_id", "agv_id")})
        result["decisions"].append(entry)
```

- Prolog emits an *unassigned* task as a decision dict with `"agv_id": "none"` (see
  PROLOG_EXPLAINED.md §10). Those rows are **skipped** — a "no AGV this round" task is a
  normal capacity condition, not something to dispatch.
- Each surviving row is rebuilt as: `task_id`, `agv_id`, `source` (the caller-supplied
  kind), **plus all remaining row fields** (`battery`, `node`, `effective_cost`, `pickup`,
  `priority`, `why`). This waiter-style spread (`entry.update({k: v for k, v in row.items()
  if ...})`) forwards every future-proof field the KB might add without code changes.
- `source` is attached here so recovery (`reassignment`) rounds are distinguishable in the
  history and the UI.

### 8h. Re-shape the eligibility trace (lines 288–290)

```python
    for row in doc.get("trace", []):
        key = "rejected" if "reason" in row else "candidates"
        result["trace"][key].append(row)
```

- The KB emits one **audit row per AGV per task** (see PROLOG_EXPLAINED.md §9). Rows
  carry either a `reason` key (`not_idle`, `below_floor`, `already_chosen`) or, for
  eligible AGVs, a `status` key (idle).
- The bridge simply buckets by *presence of `reason`*: **`reason` ⇒ rejected**, otherwise
  ⇒ candidate. The frontend Prolog Inspector renders these two buckets as "why was each
  AGV in / out".

### 8i. Success path (lines 292–294)

```python
    result["ok"] = True
    result["outcome"] = "dispatched"
    return result
```

- Flips `ok` to `True`, sets `outcome = "dispatched"`, and returns. The caller
  (`Simulation._assign_via_prolog`) then iterates `result["decisions"]` and calls
  `assign_task_to_agv(task_id, agv_id, "prolog")` for each — with the reasoning chain
  already stored on `Simulation._prolog_last` for `/api/prolog/status`.

---

## 9. Data contract & error strategy

### Return shape (guaranteed in every path)

```json
{
  "ok": false,
  "outcome": "error",
  "source": "dispatch",
  "decisions": [],
  "trace": { "candidates": [], "rejected": [] },
  "elapsed_ms": 0.0,
  "error": "swipl found on PATH or not ... | swipl failed (rc=...) | ..."
}
```

On success `ok=true`, `outcome="dispatched"`, `decisions` non-empty when tasks were
assignable, and `trace` populated.

### Decision entries

```json
{
  "task_id": "T-0001",
  "agv_id": "AGV-04",
  "source": "dispatch",
  "battery": 82.4,
  "node": "M-1",
  "effective_cost": 205.0,
  "pickup": "QC-1",
  "priority": 1,
  "why": "nearest"
}
```

(battery / node / effective_cost / pickup / priority / why come straight from the Prolog
JSON; `source` is added by the bridge.)

### Trace entries

- **candidate:** `{"task_id", "agv_id", "battery", "status": "idle", "distance"}`
- **rejected:** `{"task_id", "agv_id", "battery", "floor", "distance", "reason"}` where
  `reason ∈ {not_idle, below_floor, already_chosen}`

### Failure philosophy

Every failure — swipl missing, KB unreadable, temp file error, timeout, non-zero exit,
missing JSON block, unparseable JSON — returns the same *shaped* result with `ok=false`
and a human-readable `error`. **The bridge never raises.** That is what lets
`simulation.py` degrade to the Python "nearest" policy and emit at most one
`prolog_unavailable` warning per minute (see `Simulation._record_prolog_round`).

---

## 10. Lifecycle & performance notes

- **Batched by design:** all pending tasks are decided in *one* swipl invocation per tick.
  A per-task process would cost seconds per second at 10 Hz; batching keeps a round under
  ~200 ms typical.
- **Deterministic output:** `Sort` in the KB + `sorted(hot_nodes)` here + a fixed
  `random` seed in the simulation mean the same inputs produce the same assignments — a
  requirement for reproducible what-if experiments (see the scenario planner).
- **Degradation is silent-by-default:** when Prolog is unavailable, the system still
  works (nearest policy) and only warns once per minute; the frontend shows
  `available: false` on `GET /api/prolog/status`.
- **Runtime tuning without redeploys:** `congestion_penalty_per` is rewritten into the
  injected facts each round, so `PUT /api/prolog/tuning` takes effect on the *next*
  dispatch — no Prolog knowledge base edit needed.
- **Observability:** each round is appended to `Simulation.prolog_history`
  (`deque(maxlen=30)`) and served by `GET /api/prolog/history`, with the latest round on
  `GET /api/prolog/status` — the exact same dict `dispatch()` returns.

---

*Companion doc: `docs/PROLOG_EXPLAINED.md` (knowledge base line-by-line).*
*HarborFlow v0.1.0*