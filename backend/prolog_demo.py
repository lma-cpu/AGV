"""HarborFlow — a walkthrough of the Prolog dispatcher, for humans.

Run:  python backend/prolog_demo.py

Shows, end to end, how the project uses Prolog at runtime:
  1. the knowledge base (the *rules* that decide "which AGV takes this task"),
  2. the live facts the simulation injects each dispatch round,
  3. the exact program sent to SWI-Prolog and the one `swipl` call,
  4. Prolog's own reasoning trace (candidates, rejections, why),
  5. the parsed result, identical to what /api/prolog/status returns,
  6. the same path running against a real Simulation instance.

Nothing here is mocked: it uses the real backend/prolog_kb/dispatch.pl and the
real swipl binary on $PATH.
"""

from __future__ import annotations

import subprocess
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from backend.prolog import dispatch, KB_PATH
from backend.simulation import Simulation, SimConfig
from backend.agv import AGVStatus

FLOOR = 35.0


def line(char: str = "-", width: int = 76) -> str:
    return char * width


def place_agv(sim: Simulation, agv_id: str, node: str, battery: float) -> None:
    """Pin an AGV to a node and give it a battery (for a readable demo)."""
    agv = sim.fleet.get_agv(agv_id)
    n = sim.graph.nodes[node]
    agv.current_node = node
    agv.x, agv.y = n.x, n.y
    agv.battery = battery
    agv.status = AGVStatus.IDLE


def build_program(sim: Simulation) -> str:
    """KB + facts + a demo-only trace predicate, as a single .pl program."""
    kb = KB_PATH.read_text(encoding="utf-8")

    agvs = [a for a in sim.fleet.get_all_agvs() if not a.is_crane]
    tasks = sim.task_mgr.pending_tasks()

    parts = [kb, "\n% --- runtime facts injected by the simulation ---\n"]
    parts.append(f"battery_floor({FLOOR}).")

    def q(atom: str) -> str:
        return "'" + atom + "'"

    for a in agvs:
        parts.append(f"agv({q(a.id)}, {a.battery:.1f}, {a.status.value}, {q(a.current_node or '')}).")

    for t in tasks:
        parts.append(f"task({q(t.id)}, {q(t.pickup_node)}, {q(t.dropoff_node)}, 1, 0.0).")

    for a in agvs:
        for t in tasks:
            pickup = sim.graph.nodes[t.pickup_node]
            dx, dy = a.x - pickup.x, a.y - pickup.y
            d = (dx * dx + dy * dy) ** 0.5
            parts.append(f"dist({q(a.id)}, {q(t.pickup_node)}, {d:.1f}).")

    parts.append(
        """
% --- demo-only trace: who is in the running for each task? ---
% (run BEFORE run/0 so nothing is chosen yet)
trace_ :-
    findall(Task, task(Task, _, _, _, _), Tasks),
    forall(member(Task, Tasks),
        (   task(Task, Pickup, _, _, _),
            findall(Agv, agv(Agv, _, _, _), Agvs),
            forall(member(Agv, Agvs),
                (   agv(Agv, Battery, _, _),
                    battery_floor(Floor),
                    dist(Agv, Pickup, Dist),
                    (   Battery < Floor
                    ->  format('rejected(~w,~w,~w,~w,~w).~n', [Task, Agv, Battery, Floor, Dist])
                    ;   format('candidate(~w,~w,~w,~w).~n', [Task, Agv, Battery, Dist])
                    ))))).
% --- demo-only: eligible/1 for each AGV AFTER run/0 asserted chosen/1 ---
% proves an AGV can't be handed two tasks in the same round
eligcheck :-
    findall(Agv, agv(Agv, _, _, _), Agvs),
    forall(member(Agv, Agvs),
        (   (   eligible(Agv)
            ->  format('eligible_now(~w,true).~n', [Agv])
            ;   format('eligible_now(~w,false).~n', [Agv])
            )
        )).
"""
    )
    return "\n".join(parts)


def parse_stdout(text: str) -> dict:
    import re

    decide_re = re.compile(r"^decide\((.+?),(.+)\)\.?$")
    reason_re = re.compile(r"^reason\((.+?),(.+?),(.+?),(.+?),(.+?),(.+?),(.+?),(.+?)\)\.?$")
    boost_re = re.compile(r"^boost\((.+?),(.+?),(.+?)\)\.?$")
    cand_re = re.compile(r"^candidate\((.+?),(.+?),(.+?),(.+?)\)\.?$")
    rej_re = re.compile(r"^rejected\((.+?),(.+?),(.+?),(.+?),(.+?)\)\.?$")
    recheck_re = re.compile(r"^eligible_now\((.+?),(.+?)\)\.?$")

    out: dict[str, list] = {"decide": [], "reason": [], "boost": [], "candidate": [],
                            "rejected": [], "recheck": []}
    for line_s in text.splitlines():
        line_s = line_s.strip()
        m = decide_re.match(line_s)
        if m:
            out["decide"].append(m.groups())
            continue
        m = reason_re.match(line_s)
        if m:
            out["reason"].append(m.groups())
            continue
        m = boost_re.match(line_s)
        if m:
            out["boost"].append(m.groups())
            continue
        m = cand_re.match(line_s)
        if m:
            out["candidate"].append(m.groups())
            continue
        m = rej_re.match(line_s)
        if m:
            out["rejected"].append(m.groups())
            continue
        m = recheck_re.match(line_s)
        if m:
            out["recheck"].append(m.groups())
    return out


def main() -> None:
    w = 76
    print(line("=", w))
    print(" HarborFlow — how the Prolog dispatcher actually works")
    print(" (this is the real knowledge base, the real facts, the real swipl)")
    print(line("=", w))

    # --- 1. the knowledge base ---------------------------------------------
    print("\n[1] THE KNOWLEDGE BASE  backend/prolog_kb/dispatch.pl")
    print("    Every dispatch round answers: 'which AGV carries this task?'")
    print("    In Prolog that is a RULE (what makes an AGV eligible), not a loop:")
    print()
    for src in KB_PATH.read_text(encoding="utf-8").splitlines():
        if src.strip() and not src.strip().startswith("%"):
            print(f"        {src}")
    print("    An AGV is eligible when it is IDLE, battery >= floor, and not")
    print("    already given a job this round; best_agv minimises EFFECTIVE")
    print("    cost (metres + congestion penalty), ties -> healthier battery.")

    # --- 2. build a live simulation and pin facts ---------------------------
    sim = Simulation(
        SimConfig(seed=1, fleet_size=3, task_mode="list",
                  task_list=[["QC-1", "Yard"], ["QC-2", "Yard"]])
    )
    place_agv(sim, "AGV-01", "M-1", 87.0)   # closest to BOTH QC-1 and QC-2
    place_agv(sim, "AGV-02", "M-9", 51.0)   # far from both pickups
    place_agv(sim, "AGV-03", "M-7", 12.0)   # close to QC-2, but battery < floor
    sim.start()

    print(f"\n[2] FACTS THE SIMULATION INJECTS THIS ROUND  (battery floor = {FLOOR})")
    agvs = [a for a in sim.fleet.get_all_agvs() if not a.is_crane]
    tasks = sim.task_mgr.pending_tasks()
    for a in agvs:
        flag = "  <-- below floor: cannot be chosen" if a.battery < FLOOR else ""
        print(f"        agv({a.id}, {a.battery:.0f}, {a.status.value}, {a.current_node}).{flag}")
    for t in tasks:
        print(f"        task({t.id}, {t.pickup_node} -> {t.dropoff_node}, priority 1).")
    print("    plus dist(AGV, Pickup, meters) for every AGV x task pair.")

    # --- 3. the one swipl call ----------------------------------------------
    program = build_program(sim)
    with tempfile.NamedTemporaryFile(mode="w", suffix=".pl", delete=False, encoding="utf-8") as f:
        f.write(program)
        tmp = Path(f.name)
    try:
        proc = subprocess.run(
            ["swipl", "-q", "-f", str(tmp), "-g", "trace_, run, eligcheck, halt"],
            capture_output=True, text=True, timeout=10.0,
        )
    finally:
        tmp.unlink(missing_ok=True)

    print(f"\n[3] ONE CALL TO SWI-PROLOG")
    print(f"        swipl -q -f <temp.pl> -g \"trace_, run, eligcheck, halt\"")
    print(f"    <temp.pl> = the rules in [1] + the facts in [2] + demo queries.")

    # --- 4. Prolog's own reasoning ------------------------------------------
    parsed = parse_stdout(proc.stdout)

    closest_by_task: dict[str, tuple] = {}
    for t, a, bat, dist_ in parsed["candidate"]:
        cur = closest_by_task.get(t)
        if cur is None or float(dist_) < float(cur[2]):
            closest_by_task[t] = (a, bat, dist_)

    print(f"\n[4] WHAT PROLOG REASONED  (its literal output)")
    print("\n    Step 1 - who is in the running? (trace_ before any decision)")
    for t, a, bat, dist_ in parsed["candidate"]:
        print(f"        {t}  {a}  battery {bat}  distance {dist_}m  -> eligible")
    for t, a, bat, floor, dist_ in parsed["rejected"]:
        print(f"        {t}  {a}  battery {bat}  distance {dist_}m  -> rejected: below {floor} floor")

    print("\n    Step 2 - the decisions (run/0: cheapest effective cost per task)")
    for task_id, agv_id in parsed["decide"]:
        closest = closest_by_task.get(task_id)
        if closest and closest[0] != agv_id:
            a, bat, dist_ = closest
            print(f"        decide({task_id}, {agv_id}).  <- closest was {a} at {dist_}m,"
                  f" but already taken: chosen/1")
        else:
            print(f"        decide({task_id}, {agv_id}).  <- lowest-cost eligible AGV wins")
    for t, a, bat, node, cost_, pickup, prio, why in parsed["reason"]:
        print(f"        reason({t}, {a}, battery={bat}, node={node}, "
              f"cost={cost_}m, pickup={pickup}, priority={prio}, why={why}).")
    for t, base, boosted in parsed["boost"]:
        print(f"        boost({t}, {base} -> {boosted}).  <- waited too long, escalated")

    print("\n    Step 3 - after the round: is anything still eligible? (eligcheck)")
    for a, val in parsed["recheck"]:
        if val == "true":
            print(f"        eligible_now({a}, true)   -> still available")
        else:
            flag = "chosen/1 asserted this round" if a in [d[1] for d in parsed["decide"]] else "battery below floor"
            print(f"        eligible_now({a}, false)  -> blocked: {flag}")

    # --- 5. parsed back into Python ------------------------------------------
    print(f"\n[5] PARSED BACK INTO PYTHON  (what /api/prolog/status returns)")
    by_task: dict[str, dict] = {}
    for task_id, agv_id in parsed["decide"]:
        by_task[task_id] = {"task_id": task_id, "agv_id": None if agv_id == "none" else agv_id}
    for t, a, bat, node, cost_, pickup, prio, why in parsed["reason"]:
        e = by_task.setdefault(t, {"task_id": t, "agv_id": None})
        e.update({"agv_id": a, "battery": float(bat), "node": node,
                  "effective_cost": int(cost_), "pickup": pickup,
                  "priority": int(prio), "why": why})
    for e in by_task.values():
        print(f"        {e}")

    # --- 6. the real integration path -----------------------------------------
    print(f"\n[6] SAME PATH, VIA THE APP  backend.prolog.dispatch()")
    res = dispatch(agvs, tasks, sim.graph, FLOOR)
    print(f"        ok={res['ok']}  elapsed_ms={res['elapsed_ms']}")
    for d in res["decisions"]:
        print(f"        {d}")
    print(f"    (stored on simulation._prolog_last -> GET /api/prolog/status)")

    # --- 7. declarative vs imperative ----------------------------------------
    print(f"\n[7] WHY THIS IS 'LOGIC PROGRAMMING'")
    print("    Imperative (Python 'nearest' policy):")
    print("        for task in pending:")
    print("            best = min((a for a in idle if a.battery >= floor),")
    print("                       key=lambda a: dist(a, task.pickup))")
    print("        # the WHY of each choice lives nowhere in the output")
    print("    Declarative (this knowledge base):")
    print("        eligible(Agv) :- agv(Agv,B,idle,_), battery_floor(F), B >= F,")
    print("                          \\+ chosen(Agv).")
    print("        # describe WHAT you want; Prolog searches, and the same rules")
    print("        # double as the explanation for every assignment.")
    print(line("=", w))


if __name__ == "__main__":
    main()
