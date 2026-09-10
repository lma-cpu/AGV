:- use_module(library(json)).

:- dynamic agv/4.
:- dynamic task/4.
:- dynamic dist/3.
:- dynamic crosses/3.
:- dynamic battery_floor/1.
:- dynamic chosen/1.

:- dynamic congestion_penalty_per/1.

congestion_penalty_per(12).

eligible(Agv) :-
    agv(Agv, Battery, idle, _),
    battery_floor(Floor),
    Battery >= Floor,
    \+ chosen(Agv).

penalty(Agv, Task, P) :-
    (   crosses(Agv, Task, X), X > 0,
        congestion_penalty_per(K)
    ->  P is round(X * K)
    ;   P = 0
    ).

cost(Agv, Task, C) :-
    task(Task, Pickup, _, _),
    dist(Agv, Pickup, D),
    penalty(Agv, Task, P),
    C is round(D + P).

win_reason(Task, Best, only_candidate) :-
    cost(Best, Task, _),
    \+ ( eligible(A), A \== Best ),
    !.
win_reason(Task, Best, congestion_avoided) :-
    task(Task, Pickup, _, _),
    dist(Best, Pickup, DBest),
    eligible(A),
    A \== Best,
    dist(A, Pickup, DOther),
    DOther < DBest,
    \+ ( eligible(A2), A2 \== Best, cost(A2, Task, C), cost(Best, Task, CB), C =:= CB ),
    !.
win_reason(Task, Best, tie_break_battery) :-
    cost(Best, Task, CBest),
    eligible(A), A \== Best,
    cost(A, Task, COther),
    COther =:= CBest, !.
win_reason(_, _, nearest) :- !.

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
