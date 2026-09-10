# HarborFlow — Backend

A Python-based simulation engine and REST/WebSocket server for managing a fleet of Automated Guided Vehicles (AGVs) in a container terminal. The backend runs a discrete-time agent-based simulation, serves live state to the frontend over WebSocket, and exposes REST endpoints for fleet control, task management, scenario planning, and an AI assistant.

---

## Tech Stack

| Component | Technology | Version |
|---|---|---|
| Web framework | FastAPI | 0.115 |
| ASGI server | Uvicorn | 0.34 |
| Language | Python | 3.10+ |
| Validation | Pydantic | 2.10 |
| HTTP client (AI) | httpx | 0.28 |
| WebSockets | websockets | 14.2 |
| Environment | python-dotenv | 1.2 |
| Data storage | SQLite (stdlib) | — |
| Logic programming | SWI-Prolog (external) | — |

**What's notable:** The entire backend runs on 6 pip dependencies. Everything else (SQLite, hashlib, HMAC, asyncio, dataclasses, enum, random, csv, gzip) is Python's standard library. There is no ORM, no Celery, no Redis, no message queue. The simulation runs in-process on an asyncio event loop.

---

## How Each Technology Is Used & Why

### Python 3.10+

**What it is:** A readable, dynamically-typed, interpreted language with a large standard library and first-class async support.

**How HarborFlow uses it:** The entire backend — simulation engine, REST/WebSocket server, AI assistant, Prolog bridge, scenario planner — is Python. The simulation uses `dataclasses` for models (AGV, Task, Node, Edge), `enum` for statuses, seeded `random` for deterministic runs, `asyncio` for the 10 Hz loop, and `collections.deque` for ring-buffered event/KPI logs.

**Why chosen:** Rapid iteration (the simulation model changed often during development), native `async/await` integrates seamlessly with FastAPI, a rich standard library eliminates most external dependencies, `subprocess` cleanly bridges to SWI-Prolog, and `httpx` gives modern async HTTP for LLM calls.

### FastAPI 0.115

**What it is:** A modern async Python web framework that builds REST endpoints and WebSockets on top of Starlette, with automatic OpenAPI documentation and Pydantic-based validation.

**How HarborFlow uses it:** All ~35 endpoints under `/api/*` (auth, fleet, tasks, graph, sim, scenarios, AI, Prolog, settings) are FastAPI route handlers. The WebSocket endpoint (`/ws`) is a FastAPI `@app.websocket`. The lifespan context manager boots the simulation engine and starts the background `simulation_loop()` asyncio task. The static-files catch-all route serves the built React SPA with path-traversal protection.

**Why chosen:** Native async gives sub-100ms request handling under concurrent WebSocket clients; Pydantic models validate every request body (ScenarioSpec is a ~30-field validated model); `/docs` auto-generates OpenAPI docs for free; decorator-based routing keeps `main.py` organized at ~820 lines for a large surface area.

**Alternatives considered:** Flask (sync, no native WebSocket, manual validation), Django (heavy, ORM-centric, overkill for a simulation service), aiohttp (more manual plumbing, no automatic validation/docs).

### Uvicorn 0.34

**What it is:** A lightning-fast ASGI server (uvloop-backed) for Python async apps.

**How HarborFlow uses it:** The production and dev entry point — `uvicorn main:app --host 0.0.0.0 --port 8000` (Railway sets the port via `$PORT`). It serves REST, the WebSocket, and the static frontend all from one process.

**Why chosen:** Best-in-class ASGI performance; WebSocket support built in; run with `[standard]` extras for the tools (websockets, watchfiles) the app needs; single-command deployment.

**Alternatives considered:** Gunicorn (sync workers — WebSockets/async need extra setup), Daphne (slower, less mainstream).

### Pydantic 2.10

**What it is:** The data-validation library that powers FastAPI; v2 runs on Rust (pydantic-core) with 5-50x speedups over v1.

**How HarborFlow uses it:** Every request body and query model (`LoginRequest`, `CreateTaskRequest`, `RescueRequest`, `SettingsUpdate`, `ScenarioSpec`, `CompareRequest`, `SweepRequest`, `PrologTuning`) is a Pydantic model — validated, coerced, and rejected with structured 422 errors automatically. `ScenarioSpec.to_config()` produces the dataclass the simulation consumes.

**Why chosen:** Zero extra validation code — Pydantic + FastAPI validate, coerce, and document models in one place; JSON Schema is generated for the OpenAPI docs; the Rust core keeps validation cheap even on the per-tick and scenario-sweep hot paths.

**Alternatives considered:** `marshmallow` (slower, more verbose, less integrated), manual dict checks (error-prone across ~35 endpoints).

### WebSockets 14.2

**What it is:** The Python `websockets` implementation of the RFC 6455 WebSocket protocol (used by Uvicorn's standard extras).

**How HarborFlow uses it:** It backs the `/ws` endpoint that broadcasts `initial_state` on connect and `state_update` at ~10 Hz to every connected client. It verifies the `?token=` auth query param before accepting the socket, answers `ping` with `pong`, and cleans up stale sockets when sends fail.

**Why chosen:** The canonical, robust WebSocket implementation for Python; native `await websocket.send_json()` fits the async loop; stream-level handling of connection lifecycle is reliable across reconnect storms.

### httpx 0.28

**What it is:** A modern async HTTP client for Python (the successor-style API to `requests`).

**How HarborFlow uses it:** The AI assistant calls OpenAI-compatible chat-completions endpoints (Groq, Gemini, OpenRouter, OpenAI, or any custom base URL) directly via `httpx.AsyncClient`. Because the request is awaited, LLM calls never block the simulation loop. Provider auto-detection reads whichever API key exists in env.

**Why chosen:** Async-native — matches FastAPI's event loop; no SDK dependency means any OpenAI-compatible provider works with the same code; timeouts are first-class for LLM latency.

**Alternatives considered:** `requests` (sync — would stall the event loop), OpenAI SDK (locks to one provider), LangChain (heavy framework, unnecessary abstraction).

### python-dotenv 1.2

**What it is:** A utility that loads `.env` files into `os.environ`.

**How HarborFlow uses it:** `load_dotenv()` at the top of `main.py` populates environment from `backend/.env` — admin credentials, auth secret, AI provider API keys, CORS origins. No config files beyond this one env file.

**Why chosen:** Keeps secrets out of the repo and code, matches the Twelve-Factor App methodology; zero config beyond one call.

### SQLite (stdlib `sqlite3`)

**What it is:** A file-based, zero-configuration relational database embedded in Python's standard library.

**How HarborFlow uses it:** Persists saved what-if scenarios and their results (`backend/scenario_data/scenarios.db`, enabled with WAL journal mode for concurrent read/write). Two tables only — `scenarios` and `results` — with JSON-serialized spec/result payloads. Access is wrapped in a `threading.Lock` via `_ConnProxy` for thread safety.

**Why chosen:** Perfect for a tiny 2-table schema — no database server to run, no ORM needed, WAL mode lets scenario reads proceed during simulation writes. The simulation itself lives in RAM because live state must tick at 10 Hz; disks are only needed for durable, reproducible experiments.

**Alternatives considered:** PostgreSQL (server + ops overhead for 2 tables), SQLAlchemy (unnecessary abstraction for direct, simple SQL).

### SWI-Prolog (external binary)

**What it is:** A full-featured Prolog logic-programming environment, executed as an external process.

**How HarborFlow uses it:** For each dispatch round, `prolog.py` builds the knowledge base `dispatch.pl` plus runtime facts (each AGV's id/battery/status/node, each pending task, distances, congestion exposure, battery floor), runs `swipl -q -f <tempfile> -g 'dispatch_round, halt'` with a timeout, and parses the single JSON document emitted between `JSON_BEGIN`/`JSON_END`. Prolog decides the winning AGV per task (`best_agv/3` minimizes distance + congestion penalty, ties broken by battery) and emits a full eligibility trace for explainability. If `swipl` is missing or times out, dispatch gracefully falls back to the Python "nearest" policy.

**Why chosen:** Declarative rules are inspectable and tunable without editing Python — every decision carries a reasoning trace ("why" AGV-04 won) that no imperative dispatch could produce as naturally. This is the system's flagship explainable-AI feature.

**Alternatives considered:** Pure-Python rules (simple but opaque, no audit trail), machine-learning assignment (black box — the opposite of explainable), Drools (`Then`-oriented, heavier integration).

### Python standard library (as dependencies)

| Module | Where used in HarborFlow |
|---|---|
| `hashlib` | PBKDF2-HMAC-SHA256 password hashing (auth) |
| `hmac` | Constant-time token signature verification (auth) |
| `subprocess` | SWI-Prolog bridge, `prolog_demo.py` |
| `heapq` | Priority queues inside A* / Dijkstra pathfinding |
| `asyncio` | 10 Hz simulation loop, tool execution, WebSocket tasks |
| `sqlite3` | Scenario/result persistence |
| `csv` | Scenario CSV export |
| `uuid` | Task/event/scenario ID generation |
| `statistics` | KPI aggregation across multi-seed runs (mean, p95, std) |
| `collections.deque` | Ring buffers for event log, exception log, KPI samples |
| `dataclasses`, `enum`, `random` | Simulation models, statuses, seeded determinism |
| `gzip` | HTTP compression middleware |

**Why stdlib-heavy:** These are three decisions in one — fewer supply-chain risks, faster installs on Railway, and proof that a rich simulation can be built with almost no external framework.

---

## Architecture Overview

```
FastAPI app (main.py)
├── REST API (/api/*)
│   ├── /auth      — login, token verification
│   ├── /fleet     — AGV + crane state, replan, rescue
│   ├── /tasks     — create, assign, list
│   ├── /graph     — node/edge layout + routing (A*, Dijkstra)
│   ├── /sim       — live simulation state + reconfigure
│   ├── /scenarios — what-if planner (create, run, sweep, compare)
│   ├── /ai        — LLM assistant chat
│   ├── /prolog    — dispatch rule inspection
│   └── /settings  — battery threshold, stuck threshold
├── WebSocket (/ws)
│   └── simulation_loop — broadcasts state at ~10 Hz
├── Simulation engine
│   ├── PortGraph       — node/edge network of the yard
│   ├── FleetManager    — AGV + crane agents
│   ├── TaskManager     — task lifecycle
│   ├── ContainerLedger — discrete container tracking
│   ├── AnomalyDetector — low battery, stuck, congestion
│   └── Prolog dispatch — task-to-AGV assignment
└── Static frontend serving (SPA fallback)
```

---

## How the Simulation Works

### The Core Loop

The simulation is **discrete-time and agent-based**. It does not use real-time physics or a game engine. Instead, it advances in fixed time steps ("ticks") at approximately 10 Hz, where each tick advances the state of every vehicle by a small `dt` (0.1 seconds of simulation time).

Each tick:
1. Every AGV moves along its assigned path at its configured speed.
2. Battery drains for moving vehicles.
3. Charging stations charge parked vehicles.
4. Rescue cranes detect disabled AGVs and attempt recovery.
5. New container tasks are generated based on demand.
6. Unassigned tasks are dispatched to idle AGVs (via Prolog or a fallback policy).
7. Completed tasks are recorded.
8. Anomalies are detected (low battery, stuck vehicles, congestion).
9. KPIs are sampled.
10. The updated state is broadcast to all connected frontends.

### The Port Layout (`graph.py`)

The container terminal is represented as a **directed graph** of nodes and edges, built programmatically (not loaded from a file). Key elements:

- **3 Quay Cranes** (`QC-1` to `QC-3`) — where imported containers arrive off ships.
- **6 Container Blocks** (`Block A` through `Block F`) — storage areas where containers are placed.
- **2 Spine Roads** (`M-0` to `M-4` and `S-0` to `S-4`) — main corridors for AGV travel.
- **1-Way Counter-Flow Lanes** (`CM-*` and `CS-*`) — parallel lanes running in the opposite direction, so AGVs can return without head-on collisions. The one-way design makes deadlocks structurally impossible.
- **Gate** — where export containers arrive by truck and imported containers leave by truck.
- **Yard** — a staging area.
- **4 Charging Stations** (`Charge-1` to `Charge-4`) — where AGVs recharge.
- **Edges** carry a base length (distance) and a congestion factor. Directed edges enforce one-way travel; undirected edges allow two-way crossover hops.

### AGV Agents (`agv.py`)

Each AGV is an autonomous agent with:
- **Position** (x, y coordinates on the graph)
- **Battery** (percentage, drains while moving)
- **Speed** (configurable per vehicle)
- **Status** — one of: `idle`, `en_route`, `charging`, `disabled`, `maintenance`
- **Path** — a sequence of node IDs to follow
- **Load** — which container (if any) it is carrying
- **Charging target** — which station it is heading to (if charging)

The `FleetManager` class manages all AGVs and cranes. Each tick, it advances every vehicle one step along its path, handles arrivals at waypoints, manages battery charging, and dispatches rescue cranes when vehicles become disabled.

### Routing (`graph.py`)

Two routing algorithms are available:
- **A\*** (default) — heuristic shortest-path search.
- **Dijkstra** — exhaustive shortest-path search.

Both algorithms incorporate **time-slot reservations**: each AGV reserves the time windows it will occupy certain nodes. A second AGV approaching a reserved node incurs a soft penalty (`RESERVATION_PENALTY = 500`), which spreads traffic across the graph and avoids bunching.

**Congestion** is tracked per edge. Each additional AGV on an edge adds a configurable cost factor (default 0.15), making the router prefer less-travelled paths.

### Battery Management

- AGVs drain battery at a configurable rate (default 0.15% per simulation second) while moving.
- When an AGV's battery falls below the **charge-return threshold** (default 35%), it is automatically routed to the nearest free charging station.
- Charging rate is configurable (default 8% per second back to 100%).
- If an AGV hits 0% battery mid-task, it becomes **DISABLED**. Its current task is paused and requeued. A rescue crane is dispatched.
- Battery affordability checks prevent dispatching AGVs that cannot complete a trip plus a safety reserve.

### Rescue Cranes (`CRANE-1`, `CRANE-2`)

Two special vehicles that never drain battery. They automatically:
1. Detect DISABLED or stuck AGVs.
2. Drive to the disabled vehicle.
3. "Hook" and tow it to the nearest free charging station.
4. Release it and return to idle.

A `non_moving_grace` period (4 seconds) lets cranes drive around stranded AGVs so a dead AGV cannot permanently block a rescue lane. Manual dispatch is available via `POST /api/crane/:id/rescue`.

### Container Tracking (`container_ledger.py`)

Each container is a first-class object with:
- **Id** — unique identifier
- **Kind** — import or export
- **Origin** — ship (import) or truck (export)
- **Position** — current node
- **Status** — `in_port`, `in_transit`, or `out`

The ledger maintains a **conservation invariant**: `total_entered = total_exited + in_stock + in_transit`. It tracks per-node stock counts and directed throughput (e.g., containers moved from quay to block).

---

## Data Storage

### In-Memory

The live `Simulation` object, event logs (deque buffers), KPIs, fleet state, and container ledger all live only in RAM. A single global `simulation = Simulation()` is held in `main.py`.

### SQLite

A lightweight SQLite database (no ORM, using Python's stdlib `sqlite3` with WAL mode) persists:
- **Saved what-if scenarios** — id, name, spec JSON.
- **Scenario results** — result JSON linked to each scenario.

Database file: `backend/scenario_data/scenarios.db`

---

## Real-Time Communication (WebSocket)

**Endpoint:** `ws[s]://<host>/ws`

- **Authentication:** if `AUTH_REQUIRED=true`, a `token` query parameter is verified before the socket is accepted. Failure closes with code `4401`.
- **On connect:** the server sends a full `initial_state` payload containing the graph, fleet, events, tasks, KPIs, sim time, and active scenario spec.
- **Ongoing:** a background `simulation_loop` broadcasts a `state_update` message to all connected clients approximately every 100 ms (10 Hz). Each update carries fleet positions, recent events, KPIs, container counts, and task lists.
- **Optimization:** the graph layout is only re-sent when its congestion signature changes (the physical layout is static).
- **Keepalive:** the server responds to `ping` with `pong` and cleans up stale/disconnected sockets.

---

## REST API Endpoints

All endpoints are under `/api`. The full list:

### Health & Auth
| Method | Path | Description |
|---|---|---|
| GET | `/api/health` | Health check |
| GET | `/api/auth/status` | Check if auth is required |
| POST | `/api/auth/login` | Login (returns JWT token) |
| GET | `/api/auth/me` | Current user info |
| POST | `/api/auth/logout` | Invalidate session |

### Graph & Routing
| Method | Path | Description |
|---|---|---|
| GET | `/api/graph` | Node/edge layout with congestion data |
| GET | `/api/path/astar?start=&goal=` | A\* route result (path, steps, planning time) |
| GET | `/api/path/dijkstra?start=&goal=` | Dijkstra route result |

### Fleet
| Method | Path | Description |
|---|---|---|
| GET | `/api/fleet` | All AGVs and cranes + battery threshold |
| POST | `/api/agv/:id/replan` | Re-plan a vehicle's route (optionally force charging) |
| POST | `/api/crane/:id/rescue` | Manually dispatch a crane to rescue an AGV |

### Tasks
| Method | Path | Description |
|---|---|---|
| GET | `/api/tasks` | List pending, active, and completed tasks |
| POST | `/api/tasks` | Create a new task (pickup, dropoff, priority) |
| POST | `/api/tasks/:id/assign` | Assign a task to a specific AGV |

### Events
| Method | Path | Description |
|---|---|---|
| GET | `/api/events?limit=&kind=` | Event log (kind=exceptions for the long exception log) |

### Simulation
| Method | Path | Description |
|---|---|---|
| GET | `/api/sim/state` | Full live simulation state |
| POST | `/api/sim/configure` | Rebuild the live simulation from a scenario spec |
| GET | `/api/sim/kpis` | Live KPIs (moves/hr, P95 latency, utilization) |

### What-If Scenario Planner
| Method | Path | Description |
|---|---|---|
| POST | `/api/scenarios` | Create a scenario |
| GET | `/api/scenarios` | List saved scenarios |
| POST | `/api/scenarios/sweep` | Sweep one parameter across a range |
| POST | `/api/scenarios/compare` | Compare multiple scenarios side-by-side |
| POST | `/api/scenarios/:sid/run` | Run a scenario |
| GET | `/api/scenarios/:sid` | Get scenario details |
| DELETE | `/api/scenarios/:sid` | Delete a scenario |
| GET | `/api/scenarios/:sid/result` | Get scenario result |
| GET | `/api/scenarios/:sid/export` | Export result as CSV |

### AI Assistant
| Method | Path | Description |
|---|---|---|
| GET | `/api/ai/health` | Check if the LLM backend is reachable |
| POST | `/api/ai/chat` | Send a message to the AI assistant |

### Prolog Dispatch
| Method | Path | Description |
|---|---|---|
| GET | `/api/prolog/status` | Check if SWI-Prolog is available |
| GET | `/api/prolog/rules` | Read the dispatch knowledge base |
| GET | `/api/prolog/tuning` | Get tuning parameters |
| PUT | `/api/prolog/tuning` | Update tuning parameters |
| GET | `/api/prolog/history` | Recent dispatch decisions |

### Settings
| Method | Path | Description |
|---|---|---|
| GET | `/api/settings` | Current settings |
| PUT | `/api/settings` | Update battery threshold, stuck threshold, sim speed |

---

## AI Assistant (`ai_assistant.py`)

An LLM-powered chat assistant that can answer questions about the live simulation and even run what-if experiments on the operator's behalf.

### LLM Providers

The assistant supports multiple providers, selected automatically based on which API key is set in the environment (checked in priority order):

| Priority | Provider | API Key Env Var | Default Model |
|---|---|---|---|
| 1 | OpenAI | `OPENAI_API_KEY` | `gpt-4o-mini` |
| 2 | Groq | `GROQ_API_KEY` | `openai/gpt-oss-120b` |
| 3 | Google Gemini | `GEMINI_API_KEY` | `gemini-2.5-flash` |
| 4 | OpenRouter | `OPENROUTER_API_KEY` | `deepseek/deepseek-chat` |
| 5 | Custom | `AI_API_KEY` + `AI_BASE_URL` + `AI_MODEL` | (user-specified) |

The LLM is called directly over `httpx` (no LangChain, no OpenAI SDK). It uses the OpenAI-compatible chat completions format.

### Tool Calling

The LLM is given access to **six tools** (OpenAI function-calling format):

| Tool | Purpose |
|---|---|
| `get_kpis` | Retrieve live KPIs (moves/hr, utilization, completion rate) |
| `get_fleet_status` | Get status of all AGVs and cranes |
| `get_anomalies` | List active anomalies (low battery, stuck, congestion) |
| `search_events` | Search the event log by keyword |
| `get_scenario_result` | Retrieve results of a saved what-if scenario |
| `run_what_if` | Launch a what-if planner run with custom parameters |

The assistant normalises both OpenAI-style and Anthropic-style tool-call payloads, making it compatible with any OpenAI-compatible endpoint.

### Fallbacks

If the LLM is unavailable (no API key, network error, or timeout):
1. A **regex-based intent parser** interprets common planning requests (e.g., "add 3 AGVs", "battery threshold 40%", "close lane M-0 to S-1").
2. A plain-chat path returns a helpful response without tool use.

### Context

The assistant receives:
- A system prompt describing the harbor simulation and its capabilities.
- Fleet state (vehicle positions, battery, status).
- The last 40 messages of conversation history.
- A summary of active anomalies and recent events.

---

## Logic-Programming Dispatch (`prolog.py` + `prolog_kb/dispatch.pl`)

A distinctive feature of HarborFlow: **task-to-AGV assignment decisions are computed in SWI-Prolog**, not in Python.

### How It Works

Each dispatch round:
1. Python injects **live facts** into the Prolog knowledge base: AGV states (idle, battery, position), task priorities, road distances, congested "hot" nodes, and the battery floor.
2. SWI-Prolog runs the rule `dispatch_round/0`, which:
   - Enforces **eligibility** (AGV must be idle and above battery floor).
   - Applies **congestion penalties** on effective cost (avoids routing AGVs into congested areas).
   - Selects the winning AGV (minimum effective cost, tie-break by battery level).
3. The KB prints a **JSON document** containing the decisions and an eligibility "trace" — this is parsed by Python and surfaced in the Prolog Inspector view in the frontend, so the operator can see *why* each assignment was made.
4. If SWI-Prolog is not installed or times out, the app **gracefully degrades** to a Python-based fallback policy (nearest idle, first idle, highest battery, or round-robin).

### Why Prolog?

Prolog's declarative rule-based approach makes the dispatch logic:
- **Readable** — rules are expressed as logical constraints, not imperative code.
- **Inspectable** — every decision comes with a reasoning trace.
- **Tunable** — parameters (battery floor, congestion weight) can be adjusted without modifying Python code.

---

## Authentication (`auth.py`)

### Configuration

- **Disabled by default** (`AUTH_REQUIRED=false`) for frictionless local development.
- When enabled, a single **admin credential** is configured via environment variables (`AUTH_ADMIN_USER` / `AUTH_ADMIN_PASSWORD`).
- If `AUTH_REQUIRED=true`, the server **refuses to start** when using the default dev secret/password.

### Password Hashing

PBKDF2-HMAC-SHA256 with 100,000 iterations and a random salt. Passwords are never stored in plaintext.

### Token System

Stateless HMAC-SHA256-signed tokens (custom implementation, no JWT library):
- Fields: issuer, role, issued-at, expiration.
- TTL: 8 hours.
- Passed as `Authorization: Bearer <token>` on REST requests and as a `?token=<jwt>` query parameter on WebSocket connections.

### Rate Limiting

Login brute-force protection: maximum 10 login attempts per 5 minutes per IP address.

### Enforcement

An HTTP middleware guards every REST route and the WebSocket handshake, except a small allowlist of public paths (login, health check, auth status, static assets).

---

## What-If Scenario Planner (`scenarios.py`)

Lets operators run parameterised experiments without affecting the live simulation.

### Scenario Spec

A `ScenarioSpec` (Pydantic model) defines all adjustable parameters:

| Parameter | Description |
|---|---|
| Fleet size | Number of AGVs (1–50) |
| Crane count | Number of rescue cranes (0–5) |
| AGV speed | Movement speed multiplier |
| Battery drain rate | How fast battery depletes |
| Routing algorithm | A\* or Dijkstra |
| Assignment policy | Prolog, first-idle, nearest, highest-battery, round-robin |
| Task mode | How tasks are generated |
| Container stock | Initial container distribution |

### Sweep

Vary a single parameter across a range of values (e.g., fleet size from 5 to 25 in steps of 5) and collect results for each configuration.

### Compare

Side-by-side comparison of saved scenarios, showing which configuration performs best on each KPI.

---

## Key Simulation Concepts

### Nodes and Graph

The port is a graph of ~50 nodes and ~80 edges. Nodes have types: `waypoint`, `crane`, `block`, `gate`, `yard`, `charging`. Edges may be directed (one-way) or undirected (two-way crossover). The graph is built programmatically in `PortGraph._build_port()` — no external layout file.

### Time-Slot Reservations

Each AGV reserves the time windows it will occupy certain nodes. This prevents two AGVs from planning to be at the same node at the same time. A soft penalty (`RESERVATION_PENALTY = 500`) discourages overlapping reservations without making them impossible.

### Congestion

Tracked per edge. Each additional AGV on an edge increases its effective cost by a configurable factor (default 0.15). This naturally routes traffic away from busy corridors.

### Anomaly Detection (`alerts.py`)

The `AnomalyDetector` identifies:
- **Low battery** — AGVs approaching the charge threshold.
- **Stuck vehicles** — AGVs that haven't moved for a configurable duration.
- **Reroute thrash** — AGVs being repeatedly rerouted (oscillating paths).
- **Congestion** — edges with abnormally high traffic.

### Container Conservation

The `ContainerLedger` enforces a strict invariant: containers cannot appear or disappear. Every container has a known state (`in_port`, `in_transit`, `out`) and position. The total count of containers that have entered the port must equal the total that have exited plus those still inside.

---

## Project Structure

```
backend/
├── main.py                — FastAPI app: REST, WebSocket, sim loop, auth, static serving
├── simulation.py          — Simulation engine, task generation, orchestration, KPIs
├── agv.py                 — AGV agent class + FleetManager
├── graph.py               — PortGraph (nodes/edges) + A* / Dijkstra routing
├── tasks.py               — Task / TaskManager / priorities
├── alerts.py              — AnomalyDetector (low battery, stuck, congestion)
├── scenarios.py           — What-if planner, ScenarioSpec, headless runner, SQLite
├── ai_assistant.py        — AIAssistant — LLM chat + tool calling + regex fallback
├── auth.py                — Admin auth, PBKDF2 hashing, HMAC tokens
├── prolog.py              — Bridge that runs SWI-Prolog dispatch and parses JSON output
├── prolog_kb/
│   └── dispatch.pl        — SWI-Prolog knowledge base (dispatch rules)
├── prolog_demo.py         — Human-readable walkthrough of the Prolog dispatcher
├── container_ledger.py    — Discrete container tracking with conservation invariant
├── inventory.py           — Legacy per-node container counters
├── requirements.txt       — 6 pinned dependencies
├── .env                   — Environment config (AI keys, admin auth, secrets)
└── scenario_data/
    └── scenarios.db       — SQLite database for saved scenarios/results
```

---

## Key Design Decisions

1. **In-memory simulation** — The entire fleet state lives in RAM. This makes the simulation fast and simple but means it must be reinitialised on server restart. Saved scenarios persist to disk.

2. **Prolog for dispatch** — Using a logic-programming language for task assignment is unusual but provides transparent, inspectable reasoning. The graceful fallback to Python policies means the system works even without SWI-Prolog installed.

3. **No external task queue** — The simulation loop runs on Python's asyncio event loop directly. There is no Celery, no Redis, no message broker. This keeps deployment simple (single process) but limits horizontal scaling.

4. **SQLite for persistence** — Lightweight, zero-configuration, file-based. Sufficient for saved scenarios and results. WAL mode allows concurrent reads during simulation writes.

5. **OpenAI-compatible API** — The AI assistant works with any provider that implements the OpenAI chat completions format (OpenAI, Groq, Gemini, OpenRouter, or any self-hosted model). No provider-specific SDK is required.

6. **Single-process architecture** — The FastAPI server, simulation engine, WebSocket broadcaster, and AI assistant all run in the same Python process. This simplifies deployment but means CPU-intensive operations (scenario sweeps) share resources with the live simulation.
