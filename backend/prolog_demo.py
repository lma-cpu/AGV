"""HarborFlow — a walkthrough of the Prolog dispatcher, for humans.

Run:  python backend/prolog_demo.py

Shows, end to end, how the project uses Prolog at runtime:
  1. the knowledge base (the *rules* that decide "which AGV takes this task"),
  2. the live facts the simulation injects each dispatch round,
  3. the one `swipl` call that the app itself makes,
  4. Prolog's decision + eligibility trace, parsed back into Python.

Nothing here is mocked: it uses the real backend/prolog_kb/dispatch.pl and
the real swipl binary on $PATH, through the same dispatch() entry point the
server uses.
"""

from __future__ import annotations

import sys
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
    print("    cost (road metres + congestion penalty), ties -> healthier battery.")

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
        print(f"        task({t.id}, {t.pickup_node} -> {t.dropoff_node}, priority {t.priority.value}).")
    print("    plus dist(AGV, Pickup, road_metres) for every AGV x pickup pair.")

    # --- 3. the one swipl call (the SAME entry point the server uses) -------
    res = dispatch(
        agvs,
        tasks,
        sim.graph,
        FLOOR,
        sim_time=sim.sim_time,
        hot_nodes=sim._hot_nodes(),
        distances=sim._dispatch_distances(agvs, tasks),
    )

    print(f"\n[3] ONE CALL TO SWI-PROLOG via backend.prolog.dispatch()")
    print(f"        ok={res['ok']}  elapsed_ms={res['elapsed_ms']}")
    if not res["ok"]:
        print(f"        error: {res['error']}")

    # --- 4. what Prolog reasoned --------------------------------------------
    print("\n[4] THE ELIGIBILITY TRACE  (why each AGV was in or out, per task)")
    by_task_rows: dict[str, list] = {}
    for row in res["trace"]["candidates"] + res["trace"]["rejected"]:
        by_task_rows.setdefault(row["task_id"], []).append(row)
    for task_id, rows in by_task_rows.items():
        print(f"    {task_id}")
        for r in sorted(rows, key=lambda r: r["distance"]):
            if "reason" in r:
                print(f"        {r['agv_id']:8} battery {r['battery']:5.1f}  "
                      f"{r['distance']:8.1f}m  REJECTED: {r['reason']}")
            else:
                print(f"        {r['agv_id']:8} battery {r['battery']:5.1f}  "
                      f"{r['distance']:8.1f}m  candidate ({r['status']})")

    print("\n[5] DECISIONS  (parsed back into Python — what /api/prolog/status returns)")
    for d in res["decisions"]:
        boosted = f"  base_priority {d['base_priority']} escalated" if "base_priority" in d else ""
        print(f"        {d['task_id']} -> {d['agv_id']}  cost {d['effective_cost']}m  "
              f"why={d['why']}{boosted}")

    print("\n[6] WHY THIS IS 'LOGIC PROGRAMMING'")
    print("    Imperative (Python 'nearest' policy):")
    print("        best = min((a for a in idle if a.battery >= floor),")
    print("                   key=lambda a: dist(a, task.pickup))")
    print("        # the WHY of each choice lives nowhere in the output")
    print("    Declarative (this knowledge base):")
    print("        eligible(Agv) :- agv(Agv,B,idle,_), battery_floor(F), B >= F,")
    print("                          \\+ chosen(Agv).")
    print("        # describe WHAT you want; Prolog searches, and the same rules")
    print("        # double as the explanation for every assignment.")
    print(line("=", w))


if __name__ == "__main__":
    main()
