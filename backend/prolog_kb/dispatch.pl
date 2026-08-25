% ---------------------------------------------------------------------------
% HarborFlow — Task-to-AGV dispatch knowledge base
%
% Facts are injected at runtime by backend/prolog.py from the live
% simulation state (and from the what-if planner when a scenario is run):
%
%   agv(Id, Battery, Status, Node)          all AGVs in the fleet
%   task(Id, Pickup, Dropoff, Prio, AgeSec) pending tasks awaiting dispatch
%   dist(AgvId, Node, Distance)             Euclidean distance AGV -> node
%   crosses(AgvId, TaskId, Exposure)        how much congested area the AGV's
%                                           straight corridor to the pickup
%                                           crosses (0 omitted)
%   battery_floor(N)                        dispatch safety floor (%)
%
% Decisions are computed HERE, in Prolog, so the "why" behind every
% assignment is a declarative rule chain the app can show verbatim:
%
%   eligibility  ->  effective cost (metres + congestion penalty)
%                ->  tie-break by battery  ->  wait-time priority escalation
% ---------------------------------------------------------------------------

:- dynamic agv/4.
:- dynamic task/5.
:- dynamic dist/3.
:- dynamic crosses/3.
:- dynamic battery_floor/1.
:- dynamic chosen/1.

% ---- policy knobs ---------------------------------------------------------
% A task waiting this many sim-seconds escalates one priority rank...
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

% Starving tasks get bumped: low -> normal -> high -> emergency (capped 3).
effective_priority(Task, P) :-
    task(Task, _, _, P0, Age),
    wait_boost_after(T),
    (   Age >= T
    ->  P is min(3, P0 + 1)
    ;   P = P0
    ).

% Virtual extra metres when the AGV's corridor to the pickup crosses a
% congested area — an AGV-specific cost, so it can flip which AGV wins.
penalty(Agv, Task, P) :-
    (   crosses(Agv, Task, X), X > 0,
        congestion_penalty_per(K)
    ->  P is round(X * K)
    ;   P = 0
    ).

% Effective assignment cost: real metres + congestion exposure penalty,
% quantised to whole metres so "practically equal" distances become true
% ties that the battery tie-break below can resolve.
cost(Agv, Task, C) :-
    task(Task, Pickup, _, _, _),
    dist(Agv, Pickup, D),
    penalty(Agv, Task, P),
    C is round(D + P).

% How the winner won — emitted verbatim into the UI trace.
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

% run/0 — decide every pending task WITHOUT the eligibility trace (this is
% what backend/prolog_demo.py drives). Tasks run in descending *effective*
% priority (after wait-boost); ties keep creation order (term order).
% chosen/1 is asserted so an AGV never gets two tasks in one round.
run :-
    findall(P-Task,
            ( task(Task, _, _, _, _), effective_priority(Task, P) ),
            Pairs),
    sort(Pairs, Asc),
    reverse(Asc, Desc),
    forall(member(_-Task, Desc),
        (   (   best_agv(Task, Best, Why),
                effective_priority(Task, FPrio),
                task(Task, Pickup, _, BPrio, _),
                agv(Best, Battery, idle, Node),
                cost(Best, Task, C),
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
