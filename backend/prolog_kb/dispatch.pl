% ---------------------------------------------------------------------------
% HarborFlow — Task-to-AGV dispatch knowledge base
%
% Facts are injected at runtime by backend/prolog.py from the live
% simulation state (and from the what-if planner when a scenario is run):
%
%   agv(Id, Battery, Status, Node)          all AGVs in the fleet
%   task(Id, Pickup, Dropoff, Prio, AgeSec) pending tasks awaiting dispatch
%   dist(AgvId, Node, Distance)             road-network metres AGV -> node
%                                           (congestion-aware path length;
%                                           straight-line estimate only for
%                                           non-idle AGVs, which cannot be
%                                           chosen anyway)
%   crosses(AgvId, TaskId, Exposure)        how much congested area the AGV's
%                                           straight corridor to the pickup
%                                           crosses (0 omitted)
%   battery_floor(N)                        dispatch safety floor (%)
%
% Decisions are computed HERE, in Prolog, so the "why" behind every
% assignment is a declarative rule chain the app can show verbatim:
%
%   eligibility  ->  effective cost (road metres + congestion penalty)
%                ->  tie-break by battery  ->  wait-time priority escalation
%
% dispatch_round/0 prints ONE json document between JSON_BEGIN/JSON_END
% markers: {"trace": [...], "decisions": [...]}. The Python side parses the
% payload structurally — no text scraping of individual records.
% ---------------------------------------------------------------------------

:- use_module(library(json)).

:- dynamic agv/4.
:- dynamic task/5.
:- dynamic dist/3.
:- dynamic crosses/3.
:- dynamic battery_floor/1.
:- dynamic chosen/1.

% ---- policy knobs ---------------------------------------------------------
% Defaults for standalone runs. At runtime the app retracts these and asserts
% tuned values (see prolog.py:_build_program), so they are declared dynamic.
:- dynamic wait_boost_after/1.
:- dynamic congestion_penalty_per/1.

% A task waiting this many sim-seconds escalates one priority rank PER
% INTERVAL elapsed (low -> normal -> high -> emergency, capped)...
wait_boost_after(45).
% ...and each unit of congested-area exposure adds this much virtual
% distance (metres) to an AGV's cost of serving that task.
congestion_penalty_per(12).

% An AGV is eligible when idle, above the safety battery floor, and not
% already handed a task in this round.
eligible(Agv) :-
    agv(Agv, Battery, idle, _),
    battery_floor(Floor),
    Battery >= Floor,
    \+ chosen(Agv).

% Starving tasks get louder: one rank per full wait interval, capped at
% emergency (3). Tuning the knob to 0 escalates one rank immediately.
effective_priority(Task, P) :-
    task(Task, _, _, P0, Age),
    wait_boost_after(T),
    (   T > 0
    ->  Steps is truncate(Age / T),
        P is min(3, P0 + Steps)
    ;   P is min(3, P0 + 1)
    ).

% Virtual extra metres when the AGV's corridor to the pickup crosses a
% congested area — an AGV-specific cost, so it can flip which AGV wins.
penalty(Agv, Task, P) :-
    (   crosses(Agv, Task, X), X > 0,
        congestion_penalty_per(K)
    ->  P is round(X * K)
    ;   P = 0
    ).

% Effective assignment cost: road-network metres + congestion exposure
% penalty, quantised to whole metres so "practically equal" distances become
% true ties that the battery tie-break below can resolve.
cost(Agv, Task, C) :-
    task(Task, Pickup, _, _, _),
    dist(Agv, Pickup, D),
    penalty(Agv, Task, P),
    C is round(D + P).

% How the winner won — surfaced verbatim into the UI trace.
win_reason(Task, Best, only_candidate) :-
    cost(Best, Task, _),
    \+ ( eligible(A), A \== Best ).
win_reason(Task, Best, congestion_avoided) :-
    task(Task, Pickup, _, _, _),
    dist(Best, Pickup, DBest),
    eligible(A), A \== Best,
    dist(A, Pickup, DOther),
    DOther < DBest, !.
win_reason(Task, Best, tie_break_battery) :-
    cost(Best, Task, CBest),
    eligible(A), A \== Best,
    cost(A, Task, COther),
    COther =:= CBest, !.
win_reason(_, _, nearest).

% best_agv(+Task, -Best, -Why): minimise effective cost; on ties prefer the
% higher battery (B = -battery makes the ascending sort pick the healthiest
% AGV); any remaining tie falls back to AGV id (term order).
best_agv(Task, Best, Why) :-
    findall(C-B-A,
            ( eligible(A),
              cost(A, Task, C),
              agv(A, Batt, _, _),
              B is round(-Batt)
            ),
            Triples),
    Triples \= [],
    sort(Triples, [C-_NB-Best|_]),
    win_reason(Task, Best, Why).

% --- one dispatch round ----------------------------------------------------
% Per task, in descending effective priority: first the eligibility trace
% rows (computed BEFORE deciding, so chosen/1 from earlier tasks in this
% round shows up as already_chased rejections), then the decision itself.

eligibility_rows(Task, Rows) :-
    task(Task, Pickup, _, _, _),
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

% The cut matters: chosen/1 is asserted inside, and an open choice-point
% would let backtracking re-run the whole decision with mutated state.
decision_row(Task, D) :-
    task(Task, Pickup, _, BPrio, _),
    (   best_agv(Task, Best, Why),
        effective_priority(Task, FPrio),
        agv(Best, Battery, idle, Node),
        cost(Best, Task, C),
        assertz(chosen(Best)),
        Base = _{'task_id': Task, 'agv_id': Best, battery: Battery,
                 node: Node, 'effective_cost': C, pickup: Pickup,
                 priority: FPrio, why: Why},
        (   FPrio > BPrio
        ->  D = Base.put('base_priority', BPrio)
        ;   D = Base
        )
    ;   D = _{'task_id': Task, 'agv_id': none}
    ),
    !.

% dispatch_round/0 — the single goal the app runs. Emits one JSON document
% (trace rows + decisions) between markers so partial stdout noise cannot
% corrupt parsing.
dispatch_round :-
    findall(P-T,
            ( task(T, _, _, _, _), effective_priority(T, P) ),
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
