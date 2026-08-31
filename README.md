# HarborFlow — AGV Fleet Management System

A full-stack simulation and operations dashboard for an Automated Guided Vehicle (AGV) fleet at a container port. HarborFlow combines a deterministic port simulation engine (FastAPI + Python), a live 2D/3D visualization (React + Three.js), an interactive routing lab (A\* vs Dijkstra), a what-if scenario planner with replay, and an AI overseer assistant.

---

## Table of Contents

1. [Overview](#overview)
2. [Quick Start](#quick-start)
   - [Configuration (env)](#configuration-env)
   - [Requirements](#requirements)
   - [Deploy on Railway](#deploy-on-railway)
3. [Architecture](#architecture)
4. [The Port Model](#the-port-model)
5. [Backend Modules](#backend-modules)
   - [graph.py — PortGraph & pathfinding](#graphpy)
   - [agv.py — AGV model & FleetManager](#agvpy)
   - [tasks.py — Task management](#taskspy)
   - [alerts.py — Anomaly detection](#alertspy)
    - [simulation.py — Simulation engine](#simulationpy)
    - [prolog.py — SWI-Prolog dispatch bridge](#prologpy)
   - [scenarios.py — What-if planner](#scenariospy)
   - [ai_assistant.py — AI overseer](#ai_assistantpy)
   - [auth.py — Optional authentication](#authpy)
   - [main.py — FastAPI app & endpoints](#mainpy)
6. [REST API Reference](#rest-api-reference)
7. [WebSocket Protocol](#websocket-protocol)
8. [Frontend](#frontend)
   - [State, hooks & helpers](#state-hooks-helpers)
   - [Views](#views)
   - [3D scenes](#3d-scenes)
   - [Styling](#styling)
9. [Data & Persistence](#data--persistence)
10. [Known Notes & Leftovers](#known-notes--leftovers)

---

## Overview

HarborFlow models a container terminal: quay cranes on the water side, storage blocks, a gate, a yard, and a fleet of AGVs moving container tasks between pickup and dropoff nodes on a one-way road network. It is driven by a continuous simulation loop that broadcasts live state over a WebSocket to every connected client.

Key capabilities:

- **Live fleet simulation** — AGVs move node-to-node with space-time reservations, congestion-aware routing, low-battery charging trips, and crane-based rescue of disabled vehicles.
- **Prolog dispatch** — an optional assignment policy that decides which AGV takes each task inside SWI-Prolog (a `dispatch.pl` knowledge base), with a `/api/prolog/status` endpoint that explains the rule chain behind every assignment.
- **Pathfinding lab** — the Operations view lets you pick a start/goal and animates A\* vs Dijkstra step by step with congestion overlay.
- **What-if planner** — create parameterized scenarios, run them headlessly (seeded + deterministic), sweep a parameter, compare scenarios side by side, export CSV, and replay recorded runs.
- **AI assistant** — chat overlay. Planner-style questions ("simulate 6 more AGVs", "sweep fleet sizes 6, 8, 10") are executed against the what-if planner via LLM tool-calling (regex fallback), and the assistant is grounded in live state through read-only tools (KPIs, fleet status, anomalies, event search); everything else goes to an LLM provider (OpenRouter, or any OpenAI-compatible local server).
- **Auth** — optional single-admin authentication gating all `/api` routes and the WebSocket handshake.
- **Analytics & reports** — KPIs (throughput, latency, utilization, downtime, cost), battery/charging reports and task-fulfillment reports with CSV export.

---

## Quick Start

### 1. Backend

```bash
cd backend
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 8000 --reload
```

API docs: <http://localhost:8000/docs>

### 2. Frontend

```bash
cd frontend
npm install
npm run dev
```

Frontend: <http://localhost:5173>

### 3. All-in-one script

```bash
./start.sh
```

`start.sh` launches the backend (`uvicorn` with `--reload`) and the frontend dev server, then traps `SIGINT`/`SIGTERM` to tear both down.

### Configuration (env)

| Variable | Default | Purpose |
|---|---|---|
| `AUTH_REQUIRED` | `false` | when `true`/`1`/`on`, all `/api` routes + `/ws` require a token |
| `AUTH_ADMIN_USER` | `admin` | admin username |
| `AUTH_ADMIN_PASSWORD` | `harborflow` | admin password (PBKDF2-checked) |
| `AUTH_SECRET` | `harborflow-dev-secret-change-me` | HMAC signing secret for session tokens |
| `AI_API_KEY` | — | key for the AI provider (takes precedence) |
| `GROQ_API_KEY` | — | free tier, no card; implies Groq endpoint + `openai/gpt-oss-120b` |
| `GEMINI_API_KEY` | — | free tier, no card; implies Gemini OpenAI-compat endpoint + `gemini-2.5-flash` |
| `OPENROUTER_API_KEY` | — | free `:free` models, no card; implies OpenRouter endpoint + `deepseek/deepseek-chat` |
| `OPENAI_API_KEY` | — | paid fallback; implies OpenAI endpoint + `gpt-4o-mini` |
| `AI_BASE_URL` | inferred from key | any OpenAI-compatible endpoint (e.g. `http://localhost:1234/v1`) |
| `AI_MODEL` | provider-appropriate | model name to use |

The AI assistant supports any OpenAI-compatible provider. Endpoint and model are inferred from whichever key is set — `GROQ_API_KEY` → `https://api.groq.com/openai/v1` + `openai/gpt-oss-120b`; `GEMINI_API_KEY` → `https://generativelanguage.googleapis.com/v1beta/openai` + `gemini-2.5-flash`; `OPENROUTER_API_KEY` → `https://openrouter.ai/api/v1` + `deepseek/deepseek-chat`; `OPENAI_API_KEY` → `https://api.openai.com/v1` + `gpt-4o-mini` — and can be overridden explicitly with `AI_BASE_URL` / `AI_MODEL` (e.g. a local LM Studio on `localhost:1234` or Ollama on `localhost:11434`, which need no key). Key precedence is `AI_API_KEY` → `GROQ_API_KEY` → `GEMINI_API_KEY` → `OPENROUTER_API_KEY` → `OPENAI_API_KEY` — free tiers (Groq, Gemini, OpenRouter's `:free` models need no credit card) outrank the paid OpenAI fallback; set `AI_API_KEY` (or unset the others) to force a specific provider. Unfilled `REPLACE_WITH_YOUR_…` placeholder values count as unset, so several option stubs can coexist in `.env`. The provider name shown in the UI comes from the endpoint host.

### Requirements

- Python 3.12+ (FastAPI, uvicorn, websockets, pydantic 2, httpx, python-dotenv)
- Node 20+ (React 19, Vite 8, TypeScript, three, framer-motion, zustand, tailwindcss 4)

### Deploy on Railway

The repo ships a single-service container (`Dockerfile` + `railway.json`): the backend builds the React app, then serves it statically from the same FastAPI process — so `/api`, `/ws`, and the UI all live behind one Railway domain, with no CORS/proxy wiring. The image installs **SWI-Prolog**, so the Prolog dispatch policy (the default) and the Tasks-page reasoning card work in production.

1. Push this repo to GitHub.
2. In Railway, **New Project → Deploy from GitHub repo** → select this repo.
3. Railway auto-detects the `Dockerfile`. No build/start command edits are needed — the start command reads Railway's `$PORT` (falls back to `8000`).
4. (Optional, recommended for any public URL) add env vars on the service:
   - `AUTH_REQUIRED=true`, plus `AUTH_ADMIN_PASSWORD` and `AUTH_SECRET` (see Configuration above).
   - Any AI provider key (`GROQ_API_KEY` / `GEMINI_API_KEY` / `OPENROUTER_API_KEY` are free, no card; `OPENAI_API_KEY` is the paid fallback) if you want the AI assistant.
5. Railway generates a URL like `https://<service>.up.railway.app`. Open it — the login page (if auth is on) and live 3D port view load from the same origin as the API.

Notes:
- The container builds the frontend on every deploy; for faster iteration point the service's source directory at the repo root (default) so Railway caches `npm ci` / `pip install` layers.
- `backend/scenario_data/` and `rag_data/` are regenerated at runtime, so they're gitignored and not needed in the image.
- Local-only files (`start.sh`, `tunnel.sh`, screenshots) are excluded from the build context via `.dockerignore`.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│  Browser (React 19 + Three.js)                                      │
│  TopNav → views (Dashboard, Fleet, Tasks, Operations, Analytics,   │
│             Reports, Simulation, Settings)  +  AIChat overlay       │
│  stores/useStore (zustand)  ←  hooks/useWebSocket  ←  /ws          │
└───────────────▲──────────────────────────────────────▲─────────────┘
                │ REST bootstrap / mutations            │ live push
┌───────────────┴──────────────────────────────────────┴─────────────┐
│  FastAPI backend  (backend/main.py)                                 │
│  ┌─ simulation_loop: sim.tick(0.1·speed) → broadcast(state_update) │
│  │      every tick, plus initial_state on connect                  │
│  ├─ Simulation (simulation.py) — one live instance                  │
│  │    ├─ PortGraph (graph.py) — road network + A*/Dijkstra          │
│  │    ├─ FleetManager (agv.py) — AGVs, movement, charging, rescue   │
│  │    ├─ TaskManager (tasks.py) — pending/active/completed          │
│  │    └─ AnomalyDetector (alerts.py) — rule-based anomalies         │
│  ├─ ScenarioPlanner (scenarios.py) → ScenarioStore (SQLite)        │
│  │     + recordings/ (.json.gz) — isolated seeded runs, replay     │
│  └─ AIAssistant (ai_assistant.py) — plan-intent rules or LLM        │
└─────────────────────────────────────────────────────────────────────┘
```

**One engine, two modes.** The `Simulation` class is the single engine. The live app owns exactly one instance (`simulation` in `main.py`) that feeds every view. The what-if planner spins up many short-lived isolated instances, each fully deterministic given a `seed`: all timestamps flow through an injected sim clock and randomness through a seeded RNG. `/api/sim/configure` rebuilds the live instance from a `ScenarioSpec`, so applying a scenario reconfigures the whole app.

**The loop.** `simulation_loop()` calls `simulation.tick(dt=0.1 * simulation_speed)` ten times per real second and broadcasts a `state_update` message to all connected WebSockets after each tick. Any single bad tick is caught, logged as a `simulation_error` event, and the loop continues.

---

## The Port Model

The graph is built in `PortGraph._build_port()` (backend/graph.py). All coordinates are in a 1050×560 canvas space shared by the 2D map and (via `toWorld(x, y) → {x, y, z}`) the 3D scenes.

- **Quay cranes** — `QC-1/2/3` at y=40, `node_type="crane"`, connected down to `M-1/M-4/M-7`. These are the container pickup points.
- **Main road** — `M-0…M-9` along y=120, **eastbound one-way**. Plus a parallel **westbound counter lane** `CM-0…CM-9` at y=80 with short crossovers at `M/CM-0,1,4,7,9`.
- **Container blocks** — Blocks A/B/C are loaded from the main road above (entry nodes `a-entry`, `b-entry`, `c-entry` at y=142); Blocks D/E/F from the secondary road below (`d-entry`, `e-entry`, `f-entry` at y=437).
- **Secondary road** — `S-0…S-9` at y=460, **westbound one-way**, with an **eastbound counter lane** `CS-0…CS-9` at y=490 (crossovers at `S/CS-0,1,4,6,9`).
- **Vertical ramps** (directed, counter-clockwise circulation): `M-9→S-9`, `M-5→S-5`, `S-2→M-2`, `S-0→M-0`.
- **Gate** — `Gate` at (50, 520), `node_type="gate"`, linked to `S-0`.
- **Yard** — `Yard` at (450, 520), `node_type="yard"`, linked to `S-4`.
- **Charging bays** — `Charge-1/2/3` (800/880/960, 520) linked to `S-8/S-9/S-9`, `Charge-4` (150, 520) linked to `S-1`; plus `Charge-1↔Charge-2↔Charge-3` connections.

All lanes are strictly one-way to make head-on conflicts impossible by construction. Edge costs default to Euclidean distance; congestion multiplies base cost by `(1 + congestion * 0.15)` per AGV sharing the edge.

---

## Backend Modules

### `graph.py` — PortGraph & pathfinding

Data model and routing core. Pure stdlib (`heapq`), no dependencies.

| Type/constant | Purpose |
|---|---|
| `Node` (frozen dataclass) | `id`, `x`, `y`, `zone`, `node_type` (`waypoint`/`crane`/`block`/`gate`/`yard`/`charging`) |
| `Edge` (frozen dataclass) | `n1`, `n2`, `base_cost`, `congestion`, `directed` (true = one-way `n1 → n2`) |
| `SearchStep` | one recorded search event for animation: `node`, `phase` (`open`/`closed`/`current`/`path`), `g_cost`, `f_cost`, `timestamp` |
| `SearchResult` | `path`, `cost`, `nodes_expanded`, `planning_time_ms`, `steps`, `algorithm` |
| `RESERVATION_PENALTY` | 10000.0 — soft penalty applied when a node is claimed by another AGV near our arrival |
| `RESERVATION_MARGIN_S` | 6.0 — a node reserved by someone else within 6s of our arrival triggers the penalty |

**Methods (PortGraph):**

- `_add_node(node)` / `_add_edge(n1, n2, base_cost?, directed?)` — populate `nodes`, `edges` (bidirectional edges are stored under both `(n1,n2)` and `(n2,n1)` pointing at the same object) and `adjacency`.
- `get_edge(n1, n2)` / `edge_cost(n1, n2)` — `edge_cost` applies the congestion multiplier.
- `set_congestion(n1, n2, level)` — write a new `Edge` with the congestion count (mirrors both directions for bidirectional edges).
- `remove_edge(n1, n2)` — close a road (what-if "lane blocked"); removes both directions + adjacency entries. Callers must clear paths/reservations afterwards.
- `reservation_penalty(table, reserved_by, node, arrival_t, margin_s)` — returns `RESERVATION_PENALTY` if any other AGV's reservation window `[t0, t1]` overlaps `[arrival - margin, arrival + margin]`; large but soft, so a path always exists.
- `astar(start, goal, …)` — A\* with Euclidean heuristic (`_heuristic`). Records every `open`/`closed` expansion and the final `path` step for animation.
- `dijkstra(start, goal, …)` — same signature, priority queue keyed on `g` only.
- `_reconstruct(came_from, current)` — walk back through the predecessor map.
- `to_dict()` — `{nodes: [{id,x,y,zone,type}], edges: [{n1,n2,cost,congestion,directed}]}` deduplicated by edge object identity, sent over the wire and consumed by both maps.
- `_build_port()` — constructs the full port layout described above.

Both searches share identical arguments: `reservation_table`, `reserved_by` (the planner's own id is exempt), `now` (sim clock), `px_speed` (for predicted arrival times), and `reservation_margin_s`. Arrival time per node is `prev_arrival + base_cost / px_speed`.

### `agv.py` — AGV model & FleetManager

The AGV dataclass plus the fleet brain.

- `AGVStatus` enum: `idle`, `en_route`, `charging`, `disabled`, `maintenance`.
- `AGV` dataclass: `id`, `x`, `y`, `battery` (0–100), `speed`, `status`, `current_node`, `destination`, `current_task_id`, `path`, `path_index`, `priority`, `charge_target`, `is_crane`, `tow_target_id`, `towing_agv_id`, `_stalled_since` (private bookkeeping for queueing/grace logic).
  - `charging_state()` → `"charging"` (status CHARGING), `"routing_to_station"` (has a `charge_target`), else `"not_charging"`.
  - `to_dict()` — the wire format consumed by the UI (`x/y/battery` rounded, plus `battery_level`, `towing`, `is_charging`, `charging_state`, `charging_station_destination`, `path`, `path_index`, …).

**FleetManager** owns the AGVs, the reservation table, and all movement.

- Construction knobs: `agv_count`, `crane_count`, `battery_threshold` (= `charge_return_threshold`), `charge_rate`, `battery_drain_rate`, `agv_speed`, `search_algorithm`, `enabled_charging_stations`, `reservation_margin_s`.
- `_init_fleet()` — AGVs `AGV-01…` spawned at `M-0/M-2/M-5/M-9/S-0/S-4/S-7/S-9` (cycling) with battery `85 + (i*2) % 15`; cranes `CRANE-1…` at `M-4/S-6`, battery 100, speed 2.5, `is_crane=True`.
- `pixels_per_sec = 3.0` (movement speed scale), `non_moving_grace = 4.0` (cranes drive around a stalled non-target vehicle after this long).
- `reservation_table`: `node_id → [(start_t, end_t, agv_id)]` in sim seconds.
- `total_energy_drain` — cumulative battery % drained across the fleet, feeds the energy-cost KPI.

Key methods:

- `idle_agvs()` — idle, above charge threshold, non-crane.
- `update_congestion()` — counts how many AGV paths share each edge (from `path_index` onward) and pushes counts into the graph.
- `_search(...)` — runs the configured algorithm against the live graph with reservations.
- `_snap_to_current_node(agv)` — aligns live `x,y` to `current_node` when a path is replaced mid-edge (avoids off-road cuts on charge reroutes/manual replans).
- `plan_path(agv_id, start, end)` — congestion-update + `_search`.
- `assign_task(agv_id, task_id, pickup, dropoff)` — rejects cranes, maintenance/disabled, or battery ≤ threshold; plans current→pickup and pickup→dropoff, concatenates (dropping the duplicated pickup node), flips the AGV `EN_ROUTE`, sets task/path/destination, snaps, and reserves the path. Returns a combined `SearchResult`.
- `charging_stations()` / `occupied_charging_stations()` / `free_charging_stations()` — station management; occupied = being charged at, routed to, or towed toward.
- `_path_distance(path)` / `_battery_needed_for_path(agv, path)` — distance (Euclidean node sum) and the battery required to traverse it plus a 1.5% reserve.
- `route_to_charge(agv_id, station_id?)` — considers free stations reachable within remaining battery; picks the lowest-cost; snaps, sets path/destination/`charge_target`, reserves. Returns the best `SearchResult` or `None`.
- `replan(agv_id)` — re-search from current node to existing destination (used by the manual replan button and low-battery logic).
- `_reserve_path(agv_id, path)` / `_clear_reservations(agv_id)` — time-slot booking per node from `sim_time` using edge length / speed; the final node is held to infinity.
- `_occupied_nodes(except_id, exclude?, for_crane?)` — nodes held by blocking vehicles. Only `EN_ROUTE`/`DISABLED` vehicles block; idle/charging vehicles are parked off-route in spurs. A mover excludes itself; cranes additionally exclude their tow target, and only treat a non-target as a barrier while it's moving or stalled < `non_moving_grace` (so a stranded AGV can't permanently block a rescue).
- `_advance_crane(crane, dt)` — one step along a crane path; True on final node.
- `_tick_crane(crane, dt)` — the crane state machine. Cranes never drain; they auto-dispatch to the closest *reachable-by-path* disabled AGV (not just geometric closest — one-way roads matter), drive to it, hook it (`rescue_hooked`), tow it (`towing_agv_id` set; the towed AGV rides along), then drop it off at the nearest free charging station as `CHARGING` (`rescue_complete`). Emits `rescue_waiting` when no station is free and `rescue_failed` if no tow path exists.
- `tick(dt)` — the per-tick fleet update. For each non-crane AGV:
  1. **Battery 0 while en route** → `DISABLED`, task paused (`task_paused_low_battery`), `battery_depleted` critical event, reservations cleared; awaits crane rescue.
  2. **Low battery mid-task** (`≤ charge_return_threshold`, no `charge_target`): if it can still reach the dropoff, it finishes the task (avoids bouncing); otherwise it pauses the task, clears the path, and `route_to_charge` — or goes `DISABLED` with a critical event if no station is reachable.
  3. Drain battery (`battery_drain_rate * dt`), accumulate `total_energy_drain`.
  4. Movement: step toward the next node; if the next node is occupied, hold in place (queueing, sets `_stalled_since`). Reaching the final node → `CHARGING` (if `charge_target`) or task-complete → `IDLE`.
  5. `CHARGING` → gain `charge_rate * dt`, return to `IDLE` at 100%.
  6. `IDLE` + battery below threshold → auto `route_to_charge` (event `alert`) or `DISABLED`.

### `tasks.py` — Task management

- `TaskStatus`: `pending` / `active` / `completed`.
- `TaskPriority`: `low` / `normal` / `high` / `emergency`.
- `Task` dataclass: `id` (auto `T-0001`-style from a counter), `pickup_node`, `dropoff_node`, `status`, `priority`, `assigned_agv`, `created_at`, `completed_at`, and `to_dict()`.
- `TaskManager(clock=time.time)` — the injected `clock` makes task timestamps sim-seconds in deterministic runs.
  - `create_task(pickup, dropoff, priority)` → `T-0001`…
  - `assign_task(task_id, agv_id)` — only pending→active, records the AGV.
  - `requeue_task(task_id)` — active/pending back to pending, unassign (used on low-battery reassignment and failed path planning).
  - `complete_task(task_id)` — active→completed, stamps `completed_at`.
  - `pending_tasks()` / `active_tasks()` / `completed_tasks()` / `get_task()` / `all_tasks()` / `to_dict()` (grouped `{pending, active, completed}`).

### `alerts.py` — Anomaly detection

Rule-based `AnomalyDetector(clock=time.time)`. `Anomaly` = `{type, message, severity (info|warning|critical), agv_id, detected_at}`.

`check(agvs, events) → [Anomaly]` skips cranes entirely (they don't drain or get stuck the same way) and raises:

- **low_battery** — battery < `low_battery_threshold` (default 25%) and not charging; warning above 15%, critical below.
- **stuck** — `en_route` with < 1px movement over `stuck_threshold_s` (default 10s), tracked via `last_positions`.
- **reroute_thrashing** — `reroute_threshold` (3) events mentioning "reroute"/"conflict" for one AGV → possible pathing issue.
- **congestion** — any node with ≥ 3 AGVs queued (info).

Thresholds are configurable at runtime via `PUT /api/settings`.

### `simulation.py` — Simulation engine

`Simulation(config?)` owns one full fleet state: graph, `FleetManager`, `TaskManager`, `AnomalyDetector`, and an event log — plus all the orchestration.

**`SimConfig`** (engine-only knobs; KPI/runner concerns live in the scenario spec):

| Field | Default | Meaning |
|---|---|---|
| `fleet_size` / `crane_count` | 8 / 2 | fleet composition |
| `battery_threshold` / `charge_rate` / `battery_drain_rate` | 35.0 / 8.0 / 0.25 | charging behavior |
| `agv_speed` / `search_algorithm` | 2.0 / `astar` | movement + `astar`\|`dijkstra` |
| `enabled_charging_stations` | `None` (all) | allowed station set |
| `reservation_margin_s` / `congestion_sensitivity` | 6.0 / 0.15 | routing params |
| `closed_edges` | `[]` | roads to close at build time |
| `assignment_policy` | `first_idle` | `first_idle`\|`nearest`\|`highest_battery`\|`round_robin`\|`prolog` |
| `task_mode` / `task_list` / `task_arrival_rate` / `task_count` | `arrival` / `[]` / 1.0 / 0 (unlimited) | `none`\|`list`\|`arrival` — `arrival` generates tasks on demand while AGVs are idle (see `_maybe_generate_tasks`); `task_count` caps total tasks (`0` = unlimited for the live app; scenario specs always pass a finite cap) |
| `stall_detect_s` | 300.0 | stall termination window (planner) |
| `seed` | `None` | seeded RNG for determinism |
| `agv_cost_per_hour` / `energy_cost_per_battery_pct` | 25.0 / 0.05 | cost KPIs |
| `kpi_sample_interval_s` | 5.0 | rolling sample cadence |

Constants: `PICKUP_NODES = ["QC-1","QC-2","QC-3","Gate"]`, `DROPOFF_NODES = ["a-entry","e-entry","f-entry","Yard"]`.

**Simulation methods:**

- `__init__` — builds graph (applies `closed_edges`), fleet, task manager and anomaly detector sharing the sim clock (`self._clock = lambda: self.fleet.sim_time`). Pre-creates list tasks. Seed → `random.Random(seed)`.
- `_create_tasks(pairs)` — bulk create + log.
 - `_maybe_generate_tasks()` — demand-driven generation: while idle AGVs outnumber pending tasks, creates enough new tasks (distinct pickup/dropoff from the node constants) so no idle AGV waits for work; capped by `task_count` when it is > 0 so what-if runs stay finite (the live app leaves it unlimited).
- `log_event(type, message, severity, agv_id)` — appends `{id (uuid8), type, message, severity, agv_id, timestamp}`; ring-buffer capped at 500.
- `assign_task_to_agv(task_id, agv_id, source)` — assigns via `TaskManager`, plans via `fleet.assign_task`, requeues if no path; returns task + path + cost + planning stats; logs `task_assigned`.
- `_ordered_idle_agvs(pickup_node)` — policy-aware ordering (`nearest` sorts by squared distance, `highest_battery` by battery desc, others keep insertion order).
- `auto_assign_pending_tasks()` — walks pending tasks, tries idle AGVs in policy order (round-robin rotates a `_rr_index`), assigning the first that finds a path. With `assignment_policy="prolog"` it instead dispatches the whole batch through `_assign_via_prolog` (one batched SWI-Prolog query per round).
- `_assign_via_prolog(pending_tasks)` — consults the Prolog dispatch KB (see [prolog.py](#prologpy)); records decisions + the rule chain on `self._prolog_last`; degrades to the `nearest` policy (with a `prolog_unavailable` event) if `swipl` is missing.
- `handle_low_battery_reassignment(task_id, low_battery_agv_id)` — requeues the paused task and tries to reassign it to another idle AGV (`task_reassigned`) or logs `task_reassignment_pending`.
- `seed_initial_tasks()` — zips PICKUP↔DROPOFF into the first 4 tasks and auto-assigns.
- `start()` — idempotent seed per task mode (list → create+assign; arrival → wait for first tick; none → `seed_initial_tasks`). Called on boot and after every scenario reconfigure.
- `_sample_kpi()` / `kpis()` — the live-KPI language shared with the planner. Samples every 5 sim-seconds: counts, `avg_battery`, per-node `max_queue` (capped at 7200 samples). `kpis()` returns: `tasks_created/completed`, `completion_rate`, `moves_per_hour`, `avg/p50/p95_task_latency_s`, `utilization_pct` (en-route fraction), `charging_pct`, `downtime_pct`, `disabled_count`, `rescue_count`, `avg_rescue_recovery_s`, `charging_sessions`, `avg_queue_depth`, `fleet_cost = agv_hours × agv_cost_per_hour`, `energy_cost = total_energy_drain × energy_cost_per_battery_pct`, `cost_per_move`.
- `tick(dt=0.1)` — the heartbeat:
  1. `fleet.tick(dt)` → events are logged; KPI accumulators updated (`battery_depleted`/`agv_disabled` → `_disabled_count` + `_depleted_at`; `rescue_complete` → `_rescue_recoveries`; arrival-at-charger → `_charging_sessions`); `task_paused_low_battery` triggers `handle_low_battery_reassignment`.
  2. Every 20 ticks (2 sim-sec): complete ACTIVE tasks whose AGV is idle without a path, then `auto_assign_pending_tasks()`.
  3. Every 50 ticks (5 sim-sec): run `AnomalyDetector.check` over the fleet + recent events and log anomalies.
  4. Task arrival generation + KPI sampling on cadence.
- `get_fleet_state()` — `{agvs, active_tasks, pending_tasks, recent_events}` (what the AI and broadcasts use).
- `counters()` — `{pending, active, completed, created, en_route}`.
- `sim_time` property → `fleet.sim_time`.

### `prolog.py` — SWI-Prolog dispatch bridge

Optional assignment engine. When `assignment_policy="prolog"`, task→AGV decisions are computed inside SWI-Prolog against a declarative knowledge base (`backend/prolog_kb/dispatch.pl`) instead of imperative Python.

- `prolog_available()` — caches whether `swipl` is on `$PATH`.
- `dispatch(agvs, pending_tasks, graph, battery_threshold, …)` — assembles one Prolog program per round: the KB plus runtime facts (per-AGV `agv/4` id/battery/status/node, per-task `task/5` id/pickup/dropoff/priority/age with `dist/3` road-network distances — real congestion-aware path lengths for idle AGVs via `Simulation._dispatch_distances`, straight-line estimates otherwise — and `crosses/3` corridor-exposure facts), then runs a single `dispatch_round/0` goal that prints one JSON document: an interleaved eligibility trace per task (`candidate` rows plus `rejected` rows with reason `not_idle`, `below_floor`, or `already_chosen`) followed by decisions with their rule chain (`why`: `nearest`, `tie_break_battery`, `congestion_avoided`, or `only_candidate`). Returns `{ok, decisions: [{task_id, agv_id, battery, node, effective_cost, pickup, priority, why}], trace: {candidates, rejected}, elapsed_ms, error}`. The KB picks the cheapest *eligible* AGV (idle, above the battery floor, no double-booking).
- No `swipl`? The engine logs a `prolog_unavailable` event and falls back to the `nearest` policy — the app never crashes without Prolog.

The rule chain and eligibility trace behind the most recent round are exposed via `GET /api/prolog/status` (`simulation._prolog_last`) and rendered live on the Tasks page ("Prolog Dispatch Trace" card) whenever `assignment_policy="prolog"`.

For a narrated, self-contained walkthrough of the whole mechanism (rules → facts → one `swipl` call → Prolog's own reasoning → parsed result), run `python backend/prolog_demo.py`.

### `scenarios.py` — What-if planner

A scenario is a fully-parameterized, headless simulation run. Runs are isolated, deterministic `Simulation` instances; repetitions across `seeds` capture variance; the aggregated result feeds the comparison UI and the AI assistant. `ENGINE_VERSION = "1.0.0"`.

**`ScenarioSpec`** (pydantic, `extra="forbid"` — all fields are plan knobs):

| Field | Default | Bounds |
|---|---|---|
| `name` | `Untitled scenario` | — |
| `fleet_size` | 8 | 1–40 |
| `crane_count` | 2 | 0–8 |
| `battery_threshold` | 35.0 | 0–100 |
| `charge_rate` | 8.0 | 0.1–50 |
| `battery_drain_rate` | 0.25 | 0.01–5.0 |
| `agv_speed` | 2.0 | 0.5–8.0 |
| `algorithm` | `astar` | `astar`\|`dijkstra` |
| `assignment_policy` | `first_idle` | `first_idle`\|`nearest`\|`highest_battery`\|`round_robin`\|`prolog` |
| `congestion_sensitivity` | 0.15 | 0–1 |
| `reservation_margin_s` | 6.0 | 0–60 |
| `charging_stations` | `["Charge-1"…"Charge-4"]` | valid station ids |
| `closed_edges` | `[]` | `[[n1,n2], …]` |
| `task_mode` | `arrival` | `list`\|`arrival` — `arrival` auto-generates tasks while AGVs are idle |
| `task_list` | `[]` | `[[pickup,dropoff], …]` |
| `task_arrival_rate` | 1.0 | accepted for spec compatibility (generation is demand-driven) |
| `task_count` | 12 | 1–500 (total task cap) |
| `seeds` | 1 | 1–10 |
| `sim_time_cap` | 7200.0 | 60–86400 |
| `warmup_s` | 60.0 | ≥0 (KPI warmup window) |
| `stall_detect_s` | 300.0 | ≥10 |
| `timeline_step_s` | 30.0 | 5–600 |
| `record_interval_s` | 0.5 | 0.1–10 |
| `agv_cost_per_hour` / `energy_cost_per_battery_pct` | 25.0 / 0.05 | ≥0 |

Validation & mapping:

- `validate_spec(spec) → [errors]` — task-mode requirements, charging stations exist & are `charging`-type, `closed_edges` exist in the graph, `task_list` nodes exist.
- `spec_to_config(spec) → SimConfig` — shared by the runner and `/api/sim/configure`, so a scenario applied live runs on exactly the planner's knobs (enabled stations, closed edges, policies, `kpi_sample_interval_s=5`).
- `_to_pairs(spec, key)` — converts `list[list[str]]` fields to `list[tuple]`.

Runner:

- `RunResult` dataclass — `seed`, `termination_reason`, `sim_seconds`, `wall_time_ms`, `kpis`, `timeline`, `events`, `frames?`, `graph?`.
- `_sample(sim, t)` — timeline point (counts, `avg_battery`, `max_queue`).
- `_percentile(sorted_vals, p)` — nearest-rank percentile.
- `_compute_kpis(sim, spec, timeline)` — like `Simulation.kpis()` but warmup-adjusted: `moves_per_hour` and costs only count tasks completed at/after `warmup_s`; `sim_hours = (sim_time − warmup)/3600`.
- `run_single(spec, seed, dt=0.1, record, record_interval_s)` — runs one seeded instance to termination. Sampling on `timeline_step_s`; recording snapshots of AGV fleet on `record_interval_s`, deduplicated by `_frame_signature` (id/x/y/status/battery/path_index/current_node/towing) and capped at `_MAX_RECORD_FRAMES = 120_000`. Termination: `time_cap` at `sim_time_cap`; `all_completed` when created==completed and nothing pending/active; `stalled` when pending remains, nothing active/en-route, and `t − last_completion ≥ stall_detect_s`.
- `run_spec(spec, record=False, record_interval_s=None)` — validates, runs `seeds` repetitions (records only on the last seed), aggregates via `_aggregate`, and if recording stores a thin replay (see below). Returns the full result dict: `{name, spec, runs[], aggregated, timeline, events, engine_version, recording?}`.
- `_aggregate(runs)` — per-KPI `{mean, p95, min, max, std}`; timeline averaged across runs at the minimum common length.
- `summarize_result(result)` — terse plain-text summary used by the AI assistant.

Replay recording (thin, gzip'd, LRU):

- In-memory LRU `OrderedDict` capped at `_MAX_RECORDINGS = 12`, backed by gzip files in `backend/scenario_data/recordings/` (disk cap `_RECORDING_FILE_CAP = 300` files). Writing is best-effort (errors ignored; in-memory copy still serves reads).
- `_store_recording(rid, payload)` / `get_recording(rid)` / `prune_recording(rid)` manage both layers.
- A recording is `{recording_id, name, interval_s, sim_seconds, graph, frames}` where frames are `{t, fleet}` snapshots — exactly the wire format the 2D/3D maps consume live, so the frontend can replay them by pushing frames through the same store fields (`replayFleet`, `replayGraph`).

Persistence — `ScenarioStore` (stdlib `sqlite3`, `check_same_thread=False`):

- Tables: `scenarios(id, name, spec_json, created_at)` and `results(id, scenario_id, result_json, created_at)`.
- `create_scenario` (uuid8 id) / `list_scenarios` (with latest result per scenario) / `get_spec` / `delete_scenario` (cascades results) / `save_result` / `get_latest_result`.

Facade — `ScenarioPlanner(store, live_sim=None)`:

- `create` / `list` / `delete` (also prunes the recording for the deleted latest result) / `get_result`.
- `run_scenario(sid)` — runs a stored spec with `record=True`, saves, returns result.
- `run_spec(spec)` — direct run (AI assistant path).
- `compare(ids)` — re-runs each stored scenario fresh and returns comparison rows.
- `sweep(base, param, values)` — validates the param is a `ScenarioSpec` field, mutates one field per value, names each run `"{name} · {param}={value}"`, returns `{rows}`.
- `baseline_spec()` — derives a spec from the **live** simulation (fleet size, crane count, thresholds, algorithm, stations) so AI what-if questions start from reality.

### `ai_assistant.py` — AI overseer

Three layers, from most to least capable, falling through on any failure:

1. **LLM tool-calling (primary when a provider is configured)** — `chat()` first runs `_chat_with_tools`: the model gets OpenAI-style `tools` and can call any of:
   - `get_kpis` — live KPI dict (throughput, latency, utilization, downtime, cost).
   - `get_fleet_status` — per-status counts, avg/low battery, free charging stations, task counts.
   - `get_anomalies` — recent warning/critical events.
   - `search_events(query)` — substring search over the event log.
   - `get_scenario_result(scenario_id)` — latest stored what-if result.
   - `run_what_if` — executes against the what-if planner (**never the LLM**). Accepts absolute `overrides` of any `ScenarioSpec` field, relative `deltas` from the live baseline (compound edits like "double the fleet and lower the charge threshold" work), and/or a `sweep` of one parameter across values. Answers are constrained to fast runs (`seeds` ≤ 3, `sim_time_cap` ≤ 7200).
   Tool calls are executed in parallel per round (up to 3 rounds), results fed back as `role:"tool"` messages, and the model composes a terse plain-text answer. `_extract_tool_calls` normalizes OpenAI- and Anthropic-style call shapes. If the provider rejects the request (no tool support, non-200), the path returns `None` and the caller falls through.
2. **Regex planner intent (offline fallback)** — `parse_plan_intent(message)` → `{kind: "spec"|"sweep", overrides|param|values}` or `None`, triggered by ~30 `PLAN_KEYWORDS` ("what if", "simulate", "sweep", "add ", "dijkstra", "round robin", "battery threshold", "close ", …). Recognized patterns:
   - Fleet size: `add 3 more AGVs` → `fleet_size_delta`; `use 8 AGVs` → `fleet_size`; `add AGVs` alone → a fleet-size sweep.
   - Battery threshold: `battery below 40` / `40% battery`.
   - Charging stations by number: `charge 2`/`Charge-2`; `remove/disable all charging` → `charging_stations: []`; remove/keep specific ones.
   - Closed roads: `close the lane between M-0 and S-1` → `closed_edges: [["M-0","S-1"]]`.
   - Algorithm, assignment policy, charge rate, task arrival rate.
   - Sweep with values: `sweep fleet sizes 6, 8, 10` → `{kind:"sweep", param:"fleet_size", values:[6,8,10]}`.
   - `_run_plan_intent(intent, message)` starts from `planner.baseline_spec()`, applies deltas/removals/keeps, caps `sim_time_cap` at 7200 and `seeds` at 1, then `run_spec` → `summarize_result`, or `sweep` → `_summarize_sweep` (per-row: termination, sim seconds, moves/hr, completion, latency, utilization, downtime, cost-per-move).
3. **Plain LLM chat** — builds a compact fleet-context block (`_build_fleet_context`) from the live fleet state, a terse system prompt ("plain text only, no markdown/bullets/emoji, 1–2 sentences"), last 10 history turns, `max_tokens=256`, `temperature=0.2`, 180s timeout. `_extract_reply` normalizes OpenAI-style and Anthropic-style response shapes and error bodies. Connection/timeout/HTTP failures are returned as friendly plain-text messages.

- `AIAssistant(base_url="", model="")` — provider is any OpenAI-compatible endpoint configured via env (see the env table): key from `AI_API_KEY` → `GROQ_API_KEY` → `GEMINI_API_KEY` → `OPENROUTER_API_KEY` → `OPENAI_API_KEY`; endpoint inferred from which key is set, or explicit `AI_BASE_URL` (a local server needs no key); `_get_provider_name()` derives "OpenAI" / "Groq" / "Gemini" / "OpenRouter" / "Local model" from the endpoint host; `_provider_configured()` decides whether to attempt the tool path (hosted providers require a key, local endpoints do not); `health()` → `GET {base_url}/models` reachable (the `/api/ai/health` endpoint, polled by the chat UI every 15s). `planner` is injected by `main.py` after construction (`ai.planner = planner`).
- **Grounding in reality** — `ScenarioPlanner.baseline_spec()` now derives from the live `SimConfig` (fleet/cranes, charging & routing knobs, task mode + its parameters), so a `run_what_if` delta means a delta against what is actually running.
- Chat state: `chat_history` (last 10 turns fed to the LLM).

### `auth.py` — Optional authentication

Single admin credential, zero external deps.

- Env: `AUTH_REQUIRED` (default off), `AUTH_ADMIN_USER`/`AUTH_ADMIN_PASSWORD` (`admin`/`harborflow`), `AUTH_SECRET`, plus `TOKEN_TTL = 8h` and `TOKEN_ISSUER = "harborflow"`.
- `_pbkdf2(password)` — PBKDF2-HMAC-SHA256, 100,000 iterations, fixed salt `b"harborflow-auth-v1"`.
- `verify_password(provided)` — constant-time `hmac.compare_digest` against the stored admin password hash.
- `create_token(user, role="admin")` — `base64url(payload).sig` where payload = `{iss, sub, role, iat, exp}` and sig = HMAC-SHA256 of the body under `AUTH_SECRET`.
- `verify_token(token)` — checks signature, issuer, and expiry; returns the payload dict or `None`.

When enabled, `main.py`'s `require_auth_middleware` blocks every request except `PUBLIC_PATHS` (`/`, `/api/auth/status`, `/api/auth/login`) and the docs (`/docs`, `/redoc`, `/openapi.json`). The `/ws` handshake requires `?token=…` and closes with code `4401` on failure. Note: `POST /api/auth/login` returns a token even when auth is off (frictionless localhost flow).

### `main.py` — FastAPI app & endpoints

Global state, the sim loop, auth middleware, and every route.

- **Globals:** `simulation` (live `Simulation`), `ai` (`AIAssistant`), `scenario_store` (`ScenarioStore` at `backend/scenario_data/scenarios.db`), `planner` (`ScenarioPlanner` bound to `simulation`), `ai.planner`, `connected_clients` (WebSocket set), `simulation_running`, `simulation_speed`, `active_spec` (the `ScenarioSpec` dict driving the live sim).
- `broadcast(data)` — JSON-serializes with `default=str`, pushes to every socket, discards stale ones.
- `get_fleet_state()` / `get_sim_state()` — thin snapshots (`get_sim_state` adds `kpis`, `sim_time`, `spec`, `speed`).
- `simulation_loop()` — the 10 Hz loop described in [Architecture](#architecture).
- `lifespan` — `simulation.start()` then spawns the loop; cancels on shutdown.
- CORS: allow all origins, all methods, all headers.
- `_path_result(result)` — shapes a `SearchResult` for the API (`path`, `cost`, `nodes_expanded`, `planning_time_ms`, `algorithm`, `steps`).

All routes are listed in the [REST API Reference](#rest-api-reference). Highlights:

- `/api/sim/configure` — rebuilds the live sim from a spec: validate → `Simulation(spec_to_config(spec))`, `start()`, swap the global, set `active_spec`, and point `planner.live` at the new instance.
- `/api/agv/{id}/replan` — `force_charge` routes to a charger, otherwise replans the current destination; both log a `reroute` event.
- `/api/tasks/{id}/assign` — manual assignment with "No path found" handling.
- `/api/scenarios/*` — full what-if CRUD + run/sweep/compare/export/replay.
- `/api/scenarios/{sid}/export` — builds a CSV with the scenario header, per-KPI aggregates (`mean/p95/min/max/std`), and the averaged timeline.

---

## REST API Reference

Base URL: `http://localhost:8000`

### Auth
| Method | Path | Description |
|---|---|---|
| GET | `/api/auth/status` | `{required, user}` — public |
| POST | `/api/auth/login` | `{username, password}` → `{token, user, role}` |
| GET | `/api/auth/me` | current user/role from token |
| POST | `/api/auth/logout` | `{status: "ok"}` |

### Graph / Fleet / Tasks
| Method | Path | Description |
|---|---|---|
| GET | `/api/graph` | nodes + edges (`{nodes, edges}`) |
| GET | `/api/fleet` | `{agvs: [AGV…]}` |
| GET | `/api/tasks` | `{pending, active, completed}` |
| POST | `/api/tasks` | `{pickup_node?, dropoff_node?, priority?}` → new task (defaults `M-0`→`S-9`) |
| POST | `/api/tasks/{task_id}/assign` | `{agv_id}` → `{task, path, cost, …}` or error |
| POST | `/api/agv/{agv_id}/replan` | `{force_charge?}` → replan route or charge route |

### Events / Pathfinding
| Method | Path | Description |
|---|---|---|
| GET | `/api/events?limit=50` | recent event log |
| GET | `/api/path/astar?start=&goal=` | A\* search with animated steps |
| GET | `/api/path/dijkstra?start=&goal=` | Dijkstra search with animated steps |

### AI
| Method | Path | Description |
|---|---|---|
| GET | `/api/ai/health` | `{provider, online}` |
| POST | `/api/ai/chat` | `{message}` → `{reply}` |

### Settings
| Method | Path | Description |
|---|---|---|
| GET | `/api/settings` | `{battery_threshold, stuck_threshold_s, simulation_speed}` |
| PUT | `/api/settings` | update any of those (speed clamped 0.25–5.0) |

### Simulation
| Method | Path | Description |
|---|---|---|
| GET | `/api/sim/state` | `{kpis, sim_time, spec, speed}` |
| GET | `/api/sim/kpis` | live KPI dict |
| POST | `/api/sim/configure` | `{spec}` → rebuild live sim, `{status, spec, kpis}` |

### Scenarios
| Method | Path | Description |
|---|---|---|
| POST | `/api/scenarios` | `{spec}` → `{id, name}` |
| GET | `/api/scenarios` | `{scenarios: [{id, name, created_at, latest}]}` |
| POST | `/api/scenarios/sweep` | `{base, param, values}` → `{rows}` |
| POST | `/api/scenarios/compare` | `{scenario_ids}` → `{rows}` (re-runs fresh) |
| POST | `/api/scenarios/{sid}/run` | run + record → full result |
| GET | `/api/scenarios/{sid}` | spec + latest result |
| DELETE | `/api/scenarios/{sid}` | `{deleted: bool}` |
| GET | `/api/scenarios/{sid}/result` | latest result or `{error}` |
| GET | `/api/scenarios/replay/{recording_id}` | gzip'd replay recording (Content-Encoding: gzip) |
| GET | `/api/scenarios/{sid}/export` | `{filename, content}` CSV |

---

## WebSocket Protocol

Endpoint: `ws://localhost:8000/ws` (token query param required when auth is on).

**Server → client:**

- `initial_state` — sent on connect: `{fleet, graph, events, tasks, kpis, sim_time, spec}`.
- `state_update` — sent ~10×/s: `{fleet, events(last 20), tasks, kpis, sim_time, spec}`; the `graph` key is included only when its congestion signature changes (clients keep the last one otherwise).
- `pong` — in reply to a client `ping`.

**Client → server:**

- `{"type": "ping"}` → server replies `{"type": "pong"}`.

The frontend (`hooks/useWebSocket.ts`) uses a WebSocket for live updates but bootstraps via REST on load: it `Promise.all`s `GET /api/graph`, `/api/fleet`, `/api/events`, `/api/tasks`, `/api/sim/state` (all with auth headers) before starting the socket. On `state_update`, it dedupes the spec (JSON-string compare against the last seen) before setting `activeSpec`, and dedupes notified AGV ids.

---

## Frontend

Stack: React 19, Vite 8, TypeScript, three, framer-motion, zustand, lucide-react, Tailwind CSS 4 (via `@tailwindcss/vite`). Linting via oxlint; `npm run build` runs `tsc -b && vite build`.

### State, hooks & helpers

- **`stores/useStore.ts`** — the global zustand store: `graph`, `fleet`, `events`, `tasks`, `selectedAgvId`, `aiChatOpen`, `aiUnread`, `notifications`, `view`, `startNode`/`endNode`, `searchQuery`, `dark`, `aiChatMessages`, `replayFleet`/`replayGraph`/`clearReplay`, `kpis`, `simTime`, `activeSpec`, plus all setters. The replay fields let recorded scenario runs be pushed through the same rendering pipeline as live fleet state.
- **`stores/useAuth.ts`** — `authRequired`, `booting`; `hydrate()` reads localStorage key `harborflow.auth` (persistent, "remember me") then sessionStorage `harborflow.auth.session`; `apply(token, user, role, remember)` writes accordingly; `logout()`.
- **`hooks/useWebSocket.ts`** — REST bootstrap + WebSocket live sync (see [WebSocket Protocol](#websocket-protocol)). In dev it pins the API/WS to `127.0.0.1:8000` (avoids proxy/allowed-host quirks with `localhost`); otherwise it uses `window.location.host`.
- **`hooks/useFleetState.ts`** — derives per-AGV motion state `{currentNode, targetNode, path, progress}` (progress is the projection of the live x,y onto the current edge) and exports `AGV_TWEEN = {duration: 0.25, ease: "easeInOut"}`. Consumed by both map renders (isometric hero + 2D yard) via `replayFleet ?? fleet`, `replayGraph ?? graph`.
- **`hooks/usePanZoom.ts`** — shared pan/zoom controller (defaults view 1050×560, minZoom 0.5, maxZoom 2.5, zoomStep 0.25, wheelStep 0.1). Cursor-anchored wheel zoom, letterbox-aware pan clamping, `zoom=1` = fit.
- **`api/request.ts`** — `apiReq<T>(url, init)` attaches `Authorization: Bearer <token>`; on 401 logs out and throws; surfaces the server `error` field or `Request failed: {status}`.
- **`api/auth.ts` / `api/sim.ts` / `api/planner.ts`** — typed wrappers for the endpoint groups above (planner includes `fetchRecording` for replay).
- **`helpers/battery.ts`** — `batteryColor(level)` (>50 green, ≥20 amber, else red); `isChargingOrRouting`.
- **`helpers/fleet.ts`** — `agvsOnly`, `cranesOnly`, `activeCount`, `fleetActive`.
- **`helpers/yard.ts`** — `BLOCK_AREAS` (Blocks A–F bounding boxes), `nodeColor`/`agvColor`/`craneColor`/`congestionColor` (driven by CSS variables so light/dark just work), and `toWorld(x, y, height?)` mapping graph coords → 3D (x→X, y→Z).

### Views

- **`App.tsx`** — maps `ViewType → component` (`VIEW_COMPONENTS`), renders `TopNav`, the active view, `AIChat`, and an animated `BootSplash` (respects `prefers-reduced-motion`). If auth is required and no session, shows `LoginView`.
- **Dashboard (`DashboardView.tsx` + `HeroScene.tsx` + `charts.tsx`)** — KPI stat strip (clickable per-tone), battery breakdown, task bars, alert/event feed with grouping (60s window) and severity dots. KPIs rendered with `CountUp`/`ScrambleText`.
- **Fleet (`FleetView.tsx`)** — AGV list with battery bars, status detail, live route display, and replan / charge-now actions (`POST /api/agv/{id}/replan` with `force_charge`).
- **Tasks (`TasksView.tsx`)** — pending/active/completed columns, priority ranking (emergency→low) with color tones, create-task form, and assign-to-AGV action.
- **Operations (`YardView.tsx` + `Map/PortMap.tsx`)** — the routing lab: interactive pan/zoom map, live AGVs + congestion overlay, and an A\* vs Dijkstra search UI (start/goal pickers wired to store `startNode`/`endNode`) that animates open/closed/current/final-path phases and reports nodes expanded, cost and planning time. Also exposes the recording replay (astro popup) and the charging/routing telemetry stats.
- **Analytics (`AnalyticsView.tsx`)** — status split, average battery/speed, lane-load buckets (`main`/`secondary`/`quay` zones), KPI cards (Donut/Gauge/AreaChart/Bars).
- **Reports (`ReportsView.tsx`)** — "Battery & Charging Report" and "Task Fulfillment Report" with per-AGV rows and CSV download (`downloadText` builds a Blob and clicks an anchor). Print via `window.print`.
- **Simulation (`SimulationView.tsx`)** — full scenario editor. Ships a `DEFAULT_SPEC` (fleet 8, cranes 2, threshold 35, rate 8, drain 0.25, speed 2, astar, first_idle, congestion 0.15, margin 6, all 4 charge stations, arrival mode 1/min, 12 tasks, 1 seed, 7200s cap, 60s warmup, 300s stall, 30s timeline, 0.5s recording, $25/hr, $0.05/pct). Apply-to-live (`POST /api/sim/configure`), run-as-scenario, sweep and compare actions; simulation speed selector `SPEEDS = [0.25, 0.5, 1, 2, 4]`; sim clock display (HH:MM:SS).
- **Settings (`SettingsView.tsx`)** — loads/saves `GET/PUT /api/settings` (battery threshold, stuck threshold, sim speed) and configures the AI provider (base URL + model), with saved/unsaved badge.
- **AI Chat (`AI/AIChat.tsx`)** — floating panel, auto-growing input, suggestion chips ("Fleet status", "Low battery"), `GET /api/ai/health` polled every 15s to show online/offline, drag handle, per-session message history in the store.
- **Layout (`layout/TopNav.tsx`)** — nav (Dashboard/Fleet/Tasks/Operations/Analytics/Reports/Simulation), mouse-follow glow, notifications bell (grouped, ISO-formatted), global search, dark-mode toggle, AI shortcut, settings, logout. `ui/ui.tsx` provides `Card` (optional 3D hover tilt), `CardLabel/CardTitle`, `StatusBadge`, `ProgressBar`, `CountUp`, `ScrambleText`, `GlowButton`, `Stat`, `PageHeader`, and `Map/PanZoomControls.tsx` provides zoom/fit HUD buttons.
- **Auth (`auth/LoginView.tsx` + `LoginBackdrop.tsx` + `LoginScene.tsx`)** — boot sequence (bootsplash → login scene), glassmorphism card with staggered entrance, show/hide password, remember-me (localStorage vs sessionStorage), live clock, error handling. See [3D scenes](#3d-scenes) for the backdrop.

### 3D scenes

- **`dashboard/yardScene.ts` (~4000 lines)** — the isometric 3D port renderer (`class YardScene`). Uses a `THREE.Timer` for a clamped scene clock (freezes when the tab hides, no jumps on resume), `OrbitControls`, PCFSoft shadow mapping, selective bloom via `EffectComposer` + `UnrealBloomPass`, and custom GLSL for water (Gerstner waves), sky (day/night crossfade), route dash lines, tech grid, stars and sun god-rays. Constructor builds the world through ~20 `build*` passes: lights, ground/roads/apron, environment, crane rails, tugboat, container blocks, quay cranes, container ship, foam wakes, facilities, fence, yard containers, contact shadows, zone decals, pulse rings, radar scan sweep, tech grid, smoke, stars, post-processing. Night theme toggles emissive fixtures (street lamps, gatehouse windows, tug nav lights, ship name lights). AGVs are instanced with body/cab/load/wheels + selection ring, task beacon, motion trails (18 points), charger FX, smoke, and crane hot-rings while carrying.
  - Public API (driven by `HeroScene`/store): `setNodes`, `setTheme`, `setFleet(motionMap)`, `setSelection`, `resetView`, `zoomIn`, `zoomOut`, `focusAgv`, `toggleTour` (camera tour through `TOUR_STOPS`), `toggleAutoRotate`, `setTasks` (container loads + lane stacks + pickup/dropoff markers), `setLabelsVisible`, `setRoutesVisible`, `setTrailsVisible`, `setFollowAgv`, `dispose`.
  - `HeroScene.tsx` wires it up with a control bar (labels L, routes R, trails T, follow F, focus, auto-rotate, tour G), raycast hover tooltips with battery bar, and pointer selection → `selectedAgvId`.
- **`auth/loginBackground.ts` (`class LoginScene`)** — the procedural login backdrop: water + sky shaders, stars, moon, apron, quay cranes, god-rays, tugboat, embers, and a breathing pulse. `BOOT_DURATION = 1.9s` camera "enter" animation; `setBooted`/`setDark` switch camera pose and day/night palette. Exposed on `window.__loginScene` in dev.
- **`auth/LoginBackdrop.tsx`** — a complementary 2D canvas animation (day/night `Palette`, `mix3` color interpolation, cranes, container stacks, embers, ripples, `TRAIL_LEN = 22`) behind the login card.

### Styling

`index.css` defines the design tokens via Tailwind 4 `@theme` and CSS variables:

- Light "paper" theme (`--color-canvas: #eef4fb`, `ink`, `accent #6d6ee8`, navy/ice) and dark "control room" theme (`.dark` — `#0b1024` canvas, remapped slate/rose/amber/emerald/blue scales so stock Tailwind utilities pick up dark surfaces automatically).
- 2D map palette under `:root`/`.dark` (`--map-*` vars) shared by `PortMap` and `helpers/yard.ts`.
- Glassmorphism `.card` (blur 40px, saturate 180%, top edge highlight), `.chip`, `.map-explored-edge` fade, `no-scrollbar`/`soft-scroll` scrollbars, and a radial lavender glow behind dark mode.

---

## Data & Persistence

| Path | Contents | Git status |
|---|---|---|
| `backend/scenario_data/scenarios.db` | SQLite — `scenarios` + `results` tables (what-if planner) | ignored (regenerable) |
| `backend/scenario_data/recordings/*.json.gz` | gzip'd replay recordings (disk cache, capped at 300) | ignored (regenerable) |
| `rag_data/` | ChromaDB vector store directory (RAG data) | ignored (regenerable) |
| `frontend/dist/` | Production build output | ignored |

A `backend/__pycache__` directory also contains stale compiled modules for `predictive_sim`, `prolog_kb`, and `rag_memory` — only `predictive_sim` and `rag_memory` no longer have source; `prolog_kb` was replaced by the real `prolog.py` + `prolog_kb/dispatch.pl` (see [Known Notes](#known-notes--leftovers)).

---

## Known Notes & Leftovers

- **Stale compiled modules** — `backend/__pycache__` contains `.pyc` files for `predictive_sim`, `prolog_kb`, and `rag_memory` (both cpython-312 and cpython-314). `predictive_sim` and `rag_memory` have no matching source anymore; `prolog_kb` is superseded by the live `prolog.py` + `prolog_kb/dispatch.pl`. The `rag_data/` ChromaDB folder remains too. These are leftovers from earlier iterations; nothing imports them, and the `.gitignore` comment describes `rag_data/` as regenerable.
- **Duplicate import block** — `backend/scenarios.py` imports `PortGraph`, `AGVStatus`, `Simulation`/`SimConfig` and sets `ENGINE_VERSION` twice (lines 24–34). Harmless (identical statements) but worth cleaning up.
- **`frontend/README.md`** is the stock Vite template — the real project docs are this file.
- **Auth default off** — for a frictionless localhost workflow. Set `AUTH_REQUIRED=true` (plus a real `AUTH_SECRET`/password) for any deployment.
- **AI provider** — the default is OpenRouter. For local models, point Settings at an OpenAI-compatible server; the assistant health check polls `GET {base}/models`.
