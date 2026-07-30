% HarborFlow Prolog Knowledge Base
% Rules for task eligibility, conflict priority, charging policy, zone access

:- dynamic agv/4.
:- dynamic task/4.
:- dynamic edge_congestion/3.
:- dynamic reserved/2.
:- discontiguous yields_to/2.
:- discontiguous zone_accessible/2.

% --- Task Eligibility ---
eligible(AGV, Task) :-
    agv(AGV, battery(B), status(idle), _),
    B > 25,
    task(Task, _, _, _),
    \+ reserved(AGV, _).

eligible(AGV, Task) :-
    agv(AGV, battery(B), status(idle), _),
    B > 10,
    task(Task, _, _, priority(emergency)),
    \+ reserved(AGV, _).

% --- Conflict Priority ---
yields_to(AGV1, AGV2) :-
    agv(AGV1, _, _, _),
    agv(AGV2, _, _, _),
    priority(AGV2, P2),
    priority(AGV1, P1),
    P2 > P1.

yields_to(AGV1, AGV2) :-
    agv(AGV2, _, _, _),
    agv(AGV1, _, _, _),
    task(Task2, _, _, priority(emergency)),
    task(Task1, _, _, priority(_)),
    Task1 \= Task2.

% Gate lanes have right-of-way
yields_to(AGV1, AGV2) :-
    agv(AGV1, _, _, zone(gate)),
    agv(AGV2, _, _, _),
    AGV1 \= AGV2.

% --- Charging Policy ---
must_charge(AGV) :-
    agv(AGV, battery(B), status(S), _),
    B < 20,
    S \= charging,
    S \= maintenance.

assigned_charging_bay(AGV, Charge) :-
    agv(AGV, _, _, zone(Zone)),
    nearest_charging_bay(Zone, Charge).

nearest_charging_bay(_, 'Charge_1').
nearest_charging_bay(_, 'Charge_2').
nearest_charging_bay(_, 'Charge_3').

% --- Zone Access Rules ---
zone_accessible(AGV, Zone) :-
    agv(AGV, _, status(S), _),
    S \= maintenance,
    zone_open(Zone).

zone_accessible(AGV, quay) :-
    agv(AGV, battery(B), _, _),
    B > 15.

zone_open(_) :- \+ zone_closed(_).
zone_closed('block_maintenance').

% --- Helpers ---
agv_count(Count) :-
    findall(X, agv(X, _, _, _), AGVs),
    length(AGVs, Count).

task_count(Count) :-
    findall(X, task(X, _, _, _), Tasks),
    length(Tasks, Count).

idle_agv(AGV) :-
    agv(AGV, _, status(idle), _).
