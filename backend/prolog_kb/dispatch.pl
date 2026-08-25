% ---------------------------------------------------------------------------
% HarborFlow — Task-to-AGV dispatch knowledge base
%
% Facts are injected at runtime by backend/prolog.py from the live
% simulation state (and from the what-if planner when a scenario is run):
%
%   agv(Id, Battery, Status, Node)     all AGVs in the fleet
%   task(Id, Pickup, Dropoff, Priority) pending tasks awaiting dispatch
%   dist(AgvId, Node, Distance)         Euclidean distance AGV -> node
%   battery_floor(N)                    dispatch safety floor (%)
%
% The dispatch decision is computed here, in Prolog, so the "why" behind
% every assignment is a declarative rule chain that the app can show.
% ---------------------------------------------------------------------------

:- dynamic agv/4.
:- dynamic task/4.
:- dynamic dist/3.
:- dynamic battery_floor/1.
:- dynamic chosen/1.

% An AGV is eligible when it is idle and above the safety battery floor.
eligible(Agv) :-
    agv(Agv, Battery, idle, _),
    battery_floor(Floor),
    Battery >= Floor,
    \+ chosen(Agv).

% best_agv(+Task, -Best): the eligible idle AGV closest to the task's pickup.
best_agv(Task, Best) :-
    task(Task, Pickup, _, _),
    findall(Dist-Agv, (eligible(Agv), dist(Agv, Pickup, Dist)), Pairs),
    Pairs \= [],
    sort(Pairs, Ordered),
    Ordered = [_ - Best | _].

% run/0 — decide every pending task, emitting one decide/2 and one reason/7
% fact per task (skip when no AGV is eligible). Tasks are dispatched in
% descending priority (emergency > high > normal > low); ties broken by
% creation order (Prolog term order). chosen/1 is asserted so an AGV is
% never handed two tasks in the same round.
run :-
    findall(P-Task, task(Task, _, _, P), Pairs),
    sort(Pairs, Asc),
    reverse(Asc, Desc),
    forall(member(_-Task, Desc),
        (   (   best_agv(Task, Best),
                task(Task, Pickup, _, Priority),
                agv(Best, Battery, idle, Node),
                dist(Best, Pickup, Distance),
                assertz(chosen(Best)),
                format('decide(~w,~w).~n', [Task, Best]),
                format('reason(~w,~w,~w,~w,~w,~w,~w).~n',
                       [Task, Best, Battery, Node, Distance, Pickup, Priority])
            ;   format('decide(~w,none).~n', [Task])
            )
        )).
