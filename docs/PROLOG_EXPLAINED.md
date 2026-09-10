# Prolog Dispatch Knowledge Base — Line-by-Line Explanation

This document explains every line of `backend/prolog_kb/dispatch.pl`. This file is a
**Prolog program** (not Python) that runs the harbor's SWI-Prolog engine to decide which
AGV should serve which pending task. The Python side (`backend/prolog.py`) asserts facts
capturing the current simulation state, runs `dispatch_round/0`, then parses the single
JSON document emitted between the `JSON_BEGIN` / `JSON_END` markers.

Prolog "programming" is very different from imperative languages, so the explanation
uses several recurring concepts up front:

- **Fact / predicate**: a named relation. `agv/4` names the predicate `agv` with an
  **arity** of 4 (it takes 4 arguments). Arity is written `/N`.
- **Variable**: an identifier starting with a capital letter (`Agv`, `Battery`, `X`). A
  variable can be *unbound* (unknown) and gets *bound* (given a value) through
  **unification** — matching it against a value.
- **Atom**: a lowercase identifier or quoted string such as `idle`, `'agv_id'`, `none`.
- **Anonymous variable `_`**: matches anything and is never reused (each `_` is fresh).
- **Clause**: a rule `Head :- Body.` means *"Head is true if Body is true."* A plain
  `Head.` (no `:-`) is a fact.
- **Query**: the engine sets up *goals* and tries to prove them, backtracking on failure.
- **Cut `!`**: commits Prolog to the choices made so far, pruning backtracking.
- **`\+ Goal`**: "not provable" (negation as failure).
- **`->` / `;`**: soft-cut if-then-else. `(A -> B ; C)` means "if A then B **else** C".

---

## 1. Module import (line 1)

```prolog
:- use_module(library(json)).
```

- `:-` begins a **directive** — an instruction to the Prolog *loader*, not a query or a
  rule to prove.
- `use_module/1` loads an external Prolog library/module into the current database.
- `library(json)` is SWI-Prolog's JSON library, which provides predicates such as
  `json_write_dict/3` used near the end to serialize the results to JSON.
- Together: "before anything runs, make the JSON library available." This is required
  because the program's output is a JSON document parsed structurally by Python.

---

## 2. Dynamic predicate declarations (lines 3–8)

```prolog
:- dynamic agv/4.
:- dynamic task/4.
:- dynamic dist/3.
:- dynamic crosses/3.
:- dynamic battery_floor/1.
:- dynamic chosen/1.
```

- Each `:- dynamic Name/Arity.` declares the listed predicate as **dynamic**, meaning its
  clauses are *not* fixed in the source file — they can be added to and removed from the
  running program at runtime using `asserta/assertz/retract/retractall`.
- Why dynamic? The Python side `backend/prolog.py` **injects facts at runtime**: for every
  AGV it asserts an `agv(Id, Battery, Status, Node)` fact, for every pending task a
  `task(Id, Pickup, Dropoff, Prio)` fact, plus `dist/3`, `crosses/3`, and
  `battery_floor/1`. Those facts must be addable without recompiling the module.
- Individual predicates:
  - `agv/4` — one fact per AGV: `(Id, BatteryPercent, Status, CurrentNode)`.
  - `task/4` — one fact per pending task: `(Id, PickupNode, DropoffNode, Priority)`.
  - `dist/3` — road distance from an AGV to a node: `(AgvId, Node, Metres)`.
  - `crosses/3` — how much congested area an AGV's corridor to a pickup crosses:
    `(AgvId, TaskId, ExposureUnits)`.
  - `battery_floor/1` — the minimum battery percent a dispatchable AGV must have:
    `battery_floor(35)` for example.
  - `chosen/1` — bookkeeping: asserts `chosen(AgvId)` once an AGV is handed a task in the
    current round, so the same AGV is not assigned twice. Tracked as a dynamic fact
    because it is asserted during a run and retracted at the start of each new round.

---

## 3. Congestion penalty knob (lines 10 & 12)

```prolog
:- dynamic congestion_penalty_per/1.
```

- Declares `congestion_penalty_per/1` dynamic so the app can retract the default and
  assert a tuned value at runtime (the Python builder may override it).

```prolog
congestion_penalty_per(12).
```

- This is a **fact** (no body): the default value of the knob is 12.
- Semantics: every unit of congested-area exposure adds **12 virtual metres** to an AGV's
  assignment cost. It is a policy constant that lets the dispatcher favor AGVs whose
  corridor to the pickup crosses less congestion.

---

## 4. `eligible/1` — who can be dispatched (lines 14–18)

```prolog
eligible(Agv) :-
    agv(Agv, Battery, idle, _),
    battery_floor(Floor),
    Battery >= Floor,
    \+ chosen(Agv).
```

- Defines `eligible(Agv)`: true when an AGV *may* be considered for assignment this round.
- `agv(Agv, Battery, idle, _)` — unify with an AGV fact and bind `Agv` and `Battery`; the
  status argument must be exactly the atom `idle`, and the current node (`_`) is ignored.
- `battery_floor(Floor)` — bind `Floor` to the configured safety floor.
- `Battery >= Floor` — arithmetic comparison: the AGV's battery must be at least the
  floor.
- `\+ chosen(Agv)` — negation-as-failure: the AGV must *not* already be `chosen/1` this
  round (i.e. not already handed a task).
- Only AGVs passing **all four** conditions are eligible. This is the primary eligibility
  gate and is reused by the cost/trace/decision logic throughout the program.

---

## 5. `penalty/3` — cross-congestion penalty (lines 20–25)

```prolog
penalty(Agv, Task, P) :-
    (   crosses(Agv, Task, X), X > 0,
        congestion_penalty_per(K)
    ->  P is round(X * K)
    ;   P = 0
    ).
```

- Computes `P`, the extra virtual metres added to an AGV's cost for serving a task.
- `crosses(Agv, Task, X)` — look up how much congested area this AGV's corridor to the
  pickup crosses; `X` > 0 means it does cross some.
- `congestion_penalty_per(K)` — bind `K` to the per-unit penalty (default 12).
- The `( ... -> ... ; ... )` is a soft-cut **if-then-else**:
  - If the condition goals succeed (there is a positive exposure `X` and a knob `K`), the
    *then* branch runs: `P is round(X * K)`, i.e. `P` is bound to `X` times `K`, rounded to
    a whole number.
  - Otherwise (no crossing, or exposure ≤ 0), `P = 0` — no penalty.
- `round/1` quantizes the penalty to whole metres so "practically equal" costs can become
  genuine ties that the battery tie-break below can resolve.

---

## 6. `cost/3` — effective cost of serving a task (lines 27–31)

```prolog
cost(Agv, Task, C) :-
    task(Task, Pickup, _, _),
    dist(Agv, Pickup, D),
    penalty(Agv, Task, P),
    C is round(D + P).
```

- Defines `cost(Agv, Task, C)` — the effective cost for AGV `Agv` to serve `Task`.
- `task(Task, Pickup, _, _)` — read that task's **pickup** node (dropoff and priority are
  irrelevant here, hence `_`).
- `dist(Agv, Pickup, D)` — the road-network distance (congestion-aware path length) from
  this AGV to the pickup.
- `penalty(Agv, Task, P)` — the congestion penalty computed above.
- `C is round(D + P)` — bind `C` to the *sum* of distance plus penalty, rounded to whole
  metres. `is/2` evaluates an arithmetic expression.
- This is the single score used to compare AGVs: lower `C` is better.

---

## 7. `win_reason/3` — why the winner won (lines 33–51)

`win_reason(Task, Best, Why)` produces a human-readable *explanation* (`Why`) for why
`Best` beat the others on `Task`. The clauses are ordered most-specific to least-specific,
and each ends in a cut `!` so exactly **one** reason is reported (without the cut,
backtracking could fall through and mislabel a win with a weaker later reason).

### 7a. only_candidate (lines 33–36)

```prolog
win_reason(Task, Best, only_candidate) :-
    cost(Best, Task, _),
    \+ ( eligible(A), A \== Best ),
    !.
```

- `cost(Best, Task, _)` — just confirm `Best` has a cost for this task (i.e. it can reach
  the pickup); the value is discarded.
- `\+ ( eligible(A), A \== Best )` — it is **not** the case that there exists some eligible
  AGV `A` different from `Best`. That is, **no other eligible AGV exists**.
- If so, `Why = only_candidate` — Best won because it was the only eligible AGV.
- `!` commits to this reason.

### 7b. congestion_avoided (lines 37–45)

```prolog
win_reason(Task, Best, congestion_avoided) :-
    task(Task, Pickup, _, _),
    dist(Best, Pickup, DBest),
    eligible(A),
    A \== Best,
    dist(A, Pickup, DOther),
    DOther < DBest,
    \+ ( eligible(A2), A2 \== Best, cost(A2, Task, C), cost(Best, Task, CB), C =:= CB ),
    !.
```

- `task(Task, Pickup, _, _)` — get the pickup node.
- `dist(Best, Pickup, DBest)` — Best's distance to pickup.
- `eligible(A), A \== Best` — there is some *other* eligible AGV `A`.
- `dist(A, Pickup, DOther)` — that other AGV's distance to pickup.
- `DOther < DBest` — the other AGV is **physically closer** in road distance.
- The `\+ (...)` checks that no eligible other candidate with an **equal total cost** to
  Best exists — i.e. the tie is *not* broken by battery on equal cost.
- Conclusion: Best's distance is actually *worse*, yet it still won because its total
  (effective) cost is better — the only way that can be true is that Best avoided
  congestion that the closer AGV would have incurred. Hence `Why = congestion_avoided`.
- The cut `!` fixes this verdict.

### 7c. tie_break_battery (lines 46–50)

```prolog
win_reason(Task, Best, tie_break_battery) :-
    cost(Best, Task, CBest),
    eligible(A), A \== Best,
    cost(A, Task, COther),
    COther =:= CBest, !.
```

- `cost(Best, Task, CBest)` — Best's cost.
- `eligible(A), A \== Best` — another eligible AGV `A` exists.
- `cost(A, Task, COther)` — that AGV's cost.
- `COther =:= CBest` — the two costs are **arithmetically equal**.
- With equal effective cost, the dispatch selection (see `best_agv/3` below) fell back to
  preferring the higher battery, so the correct explanation is `Why = tie_break_battery`.
- `!` commits.

### 7d. nearest (line 51)

```prolog
win_reason(_, _, nearest) :- !.
```

- The catch-all (arguments ignored with `_`): if none of the more specific reasons
  matched, label the win `nearest` — Best simply had the lowest distance / best cost.
- `!` makes it deterministic; this clause always succeeds so `win_reason/3` is
  **total** (never fails for a valid Best).

---

## 8. `best_agv/3` — pick the best AGV for a task (lines 53–63)

```prolog
best_agv(Task, Best, Why) :-
    findall(C-B-A,
            ( eligible(A),
              cost(A, Task, C),
              agv(A, Batt, _, _),
              B is -Batt
            ),
            Triples),
    Triples \= [],
    sort(Triples, [C-_NB-Best|_]),
    win_reason(Task, Best, Why).
```

- `findall(C-B-A, Goal, Triples)` — collect, in order of solution, one term `C-B-A` for
  every successful execution of `Goal`, placing them in the list `Triples`.
  - `eligible(A)` — only eligible AGVs.
  - `cost(A, Task, C)` — their effective cost `C`.
  - `agv(A, Batt, _, _)` — their battery `Batt`.
  - `B is -Batt` — bind `B` to the **negated** battery. Negating is the trick that makes
    "prefer higher battery" compatible with *ascending* sort order later.
- `Triples \= []` — the list must be non-empty; if no AGV is eligible, `best_agv/3`
  fails (no solution) and the caller falls back to "no AGV assigned".
- `sort(Triples, Sorted)` — sorts terms in **ascending term order**. Because each triple is
  `C-B-A`, sorting orders primarily by `C` (cost, ascending → lowest cost first),
  secondarily by `B` (negated battery, ascending → most-negative first → **highest
  battery** first), and finally by `A` (AGV id, term order — a deterministic tie-break).
- `[C-_NB-Best|_]` — pattern-match the head of the sorted list: `Best` unifies with the
  winning AGV id; `_NB` discards the negated-battery component.
- `win_reason(Task, Best, Why)` — compute and bind the reason for the win.
- Note: full fractional battery precision is kept in `B` so near-equal batteries are still
  distinguishable (rounding to whole percent could collapse them into a spurious tie).

---

## 9. `eligibility_rows/2` — audit rows for one task (lines 65–85)

```prolog
eligibility_rows(Task, Rows) :-
    task(Task, Pickup, _, _),
    findall(Row,
            (   agv(Agv, Battery, Status, _),
                battery_floor(Floor),
                dist(Agv, Pickup, Dist),
                (   Status \= idle
                ->  Row = _{'task_id': Task, 'agv_id': Agv, battery: Battery,
                            floor: Floor, distance: Dist, reason: 'not_idle'}
                ;   Battery < Floor
                ->  Row = _{'task_id': Task, 'agv_id': Agv, battery: Battery,
                            floor: Floor, distance: Dist, reason: 'below_floor'}
                ;   chosen(Agv)
                ->  Row = _{'task_id': Task, 'agv_id': Agv, battery: Battery,
                            floor: Floor, distance: Dist, reason: 'already_chosen'}
                ;   Row = _{'task_id': Task, 'agv_id': Agv, battery: Battery,
                            status: Status, distance: Dist}
                )
            ),
            Rows),
    !.
```

- Purpose: produce one **trace row per AGV** explaining whether, and why, each AGV is (or
  is not) eligible for this task. These rows are shown verbatim in the UI as the "why"
  behind each decision.
- `task(Task, Pickup, _, _)` — the pickup node used to compute each AGV's distance.
- `findall(Row, Goal, Rows)` — gather one `Row` for each AGV.
  - `agv(Agv, Battery, Status, _)` — iterate all AGVs (any status).
  - `battery_floor(Floor)` — the floor.
  - `dist(Agv, Pickup, Dist)` — this AGV's distance to the pickup (needed for display even
    for rejected AGVs).
  - The nested if-then-else assigns the `reason`:
    - `Status \= idle` → `'not_idle'`: the AGV is busy (en route / charging / etc.), so it
      can't be dispatched.
    - else if `Battery < Floor` → `'below_floor'`: battery is too low.
    - else if `chosen(Agv)` → `'already_chosen'`: already assigned to another task earlier
      in this round. See the discussion in `dispatch_round` about tie order: because rows
      are generated *before* deciding, an AGV chosen by a higher-priority task in the same
      round shows up here as already-chosen for lower-priority tasks.
    - else → no `reason` key; the AGV is eligible and carries its `status` (always `idle`)
      and `distance`.
  - Each `Row` is a **dict** (`_{...}` SWI dict term) with keys `task_id`, `agv_id`,
    `battery`, `floor`, `distance`, plus either `reason` (rejections) or `status`
    (eligible candidates).
- `!` at the end commits to exactly one set of rows (prevents re-generation with mutated
  state on backtracking).

---

## 10. `decision_row/2` — decide and record for one task (lines 87–98)

```prolog
decision_row(Task, D) :-
    task(Task, Pickup, _, Priority),
    (   best_agv(Task, Best, Why),
        agv(Best, Battery, idle, Node),
        cost(Best, Task, C),
        assertz(chosen(Best)),
        D = _{'task_id': Task, 'agv_id': Best, battery: Battery,
              node: Node, 'effective_cost': C, pickup: Pickup,
              priority: Priority, why: Why}
    ;   D = _{'task_id': Task, 'agv_id': none}
    ),
    !.
```

- Purpose: decide the AGV for one task and build the JSON decision dict `D`.
- `task(Task, Pickup, _, Priority)` — read pickup and priority for the output dict.
- The if-then-else's *then* branch (an AGV is found):
  - `best_agv(Task, Best, Why)` — choose the best AGV and its reason.
  - `agv(Best, Battery, idle, Node)` — get Best's battery and current node (Best is
    guaranteed idle by `eligible/1`).
  - `cost(Best, Task, C)` — its effective cost.
  - `assertz(chosen(Best))` — **side effect**: record that this AGV has now been assigned,
    appending at the end of the fact list (`assertz`). This prevents Best from being
    assigned again to any lower-priority task in the same round.
  - `D = _{}` — assemble the decision dict: task_id, agv_id, battery, node, effective_cost,
    pickup, priority, why.
- The *else* branch (no eligible AGV):
  - `D = _{'task_id': Task, 'agv_id': none}` — a decision dict with `agv_id: none`,
    meaning "unassigned this round."
- `!` — the final cut is critical: `chosen(Best)` is asserted *inside* this clause, and an
  open choice-point would let backtracking re-execute the whole decision with already-
  mutated `chosen/1` state, corrupting the round. The cut seals the result.

---

## 11. `dispatch_round/0` — the single entry point (lines 100–119)

```prolog
dispatch_round :-
    retractall(chosen(_)),
    findall(P-T,
            ( task(T, _, _, P) ),
            Pairs),
    sort(Pairs, TaskAsc),
    reverse(TaskAsc, TaskDesc),
    findall(row(T, Rows, D),
            ( member(_-T, TaskDesc),
              eligibility_rows(T, Rows),
              decision_row(T, D)
            ),
            Bagged),
    maplist(arg(2), Bagged, RowLists),
    append(RowLists, TraceRows),
    maplist(arg(3), Bagged, Decisions),
    format("JSON_BEGIN~n"),
    json_write_dict(current_output, _{'trace': TraceRows, 'decisions': Decisions}, []),
    nl,
    format("JSON_END~n").
```

This is the **one goal the Python app runs**. It performs one full dispatch round and
prints one JSON document.

- `retractall(chosen(_))` — **clear all `chosen/1` facts** left over from a previous round.
  Each `dispatch_round` lazily re-asserts its own `task/`/`agv/` facts, so a stale
  `chosen/1` from an earlier call would otherwise block perfectly good AGVs for the whole
  next round.
- `findall(P-T, ( task(T, _, _, P) ), Pairs)` — collect one `P-T` term per pending task `T`
  with its priority `P`. (Priority is first so sorting works correctly.)
- `sort(Pairs, TaskAsc)` — sort ascending by priority `P` then task id `T`.
- `reverse(TaskAsc, TaskDesc)` — **reverse to descending priority**, so higher-priority
  tasks are dispatched first. This ordering matters: the first AGV chosen for a
  high-priority task gets `chosen/1` asserted, so lower-priority tasks then see it as
  already-chosen.
- `findall(row(T, Rows, D), Goal, Bagged)` — for each task (via `member(_-T, TaskDesc)`,
  iterating in descending priority order):
  - `eligibility_rows(T, Rows)` — generate the audit rows **before** deciding (so the
    already_chosen state reflects tasks decided earlier this round, and this task's own
    decision hasn't yet been made).
  - `decision_row(T, D)` — decide the AGV (and assert `chosen/1` for the winner or record
    `agv_id: none`).
  - Collect each as the term `row(T, Rows, D)` into `Bagged`.
- `maplist(arg(2), Bagged, RowLists)` — extract the **second** argument (`Rows`) of every
  `row/3` term into the list `RowLists`. Prolog structure accessor `arg(2, Term, Value)`.
- `append(RowLists, TraceRows)` — flatten the list-of-lists into a single `TraceRows` list.
- `maplist(arg(3), Bagged, Decisions)` — extract the **third** argument (`D`) of each
  `row/3` into `Decisions` (one decision dict per task).
- `format("JSON_BEGIN~n")` — print the literal string `JSON_BEGIN` plus a newline (`~n`).
  These markers delimit the document so Python can reliably find it even if unrelated
  stdout noise appears.
- `json_write_dict(current_output, _{'trace': TraceRows, 'decisions': Decisions}, [])` —
  serialize a dict with keys `trace` and `decisions` to JSON on `current_output`. The
  options list `[]` keeps default formatting. This is the structural payload Python
  parses — no text scraping.
- `nl` — print a newline (so `JSON_END` begins on its own line).
- `format("JSON_END~n")` — print the closing marker `JSON_END` plus a newline.

---

## Appendix: the injected fact schema (input facts from Python)

For reference, here are the facts Python asserts that this program consumes. They all use
the predicates declared `dynamic` at the top of the file:

| Predicate | Meaning | Example |
|-----------|---------|---------|
| `agv/4` | `agv(Id, Battery, Status, Node)` — one per AGV | `agv('A1', 82.4, idle, 'M-0')` |
| `task/4` | `task(Id, Pickup, Dropoff, Priority)` — one per pending task | `task('T-0001', 'QC-1', 'a-entry', 1)` |
| `dist/3` | `dist(AgvId, Node, Metres)` — road distance, congestion-aware | `dist('A1', 'QC-1', 340)` |
| `crosses/3` | `crosses(AgvId, TaskId, Exposure)` — congestion exposure | `crosses('A1', 'T-0001', 5)` |
| `battery_floor/1` | `battery_floor(N)` — minimum battery % to dispatch | `battery_floor(35)` |
| `congestion_penalty_per/1` | per-exposure-unit penalty in metres | `congestion_penalty_per(12)` |

The output is a single JSON object:

```json
{
  "trace": [
    {"task_id": "T-0002", "agv_id": "A1", "battery": 82.4, "floor": 35, "distance": 340, "reason": "not_idle"},
    {"task_id": "T-0002", "agv_id": "A2", "battery": 95.0, "floor": 35, "status": "idle", "distance": 210}
  ],
  "decisions": [
    {"task_id": "T-0002", "agv_id": "A2", "battery": 95.0, "node": "M-1",
     "effective_cost": 210, "pickup": "QC-1", "priority": 1, "why": "nearest"}
  ]
}
```
