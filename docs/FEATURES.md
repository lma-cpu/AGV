# HarborFlow — Complete Feature Documentation

This document explains **every feature** in the HarborFlow AGV Fleet Management System — what it does, how it works, and the technology behind it. It is written to support in-depth Q&A, so each feature includes both the user-facing behaviour and the technical implementation.

> **System overview:** HarborFlow is a full-stack application that simulates a fleet of Automated Guided Vehicles (AGVs) moving shipping containers around a port terminal. A Python/FastAPI backend runs a real-time agent-based simulation. A React/TypeScript frontend renders it across several views: a 3D port scene, analytics dashboards, fleet/task management, and an AI assistant. The two communicate over WebSocket (live state) and REST (user actions).

---

## Table of Contents

1. [[#1. Architecture at a Glance|Architecture at a Glance]]
2. [[#2. Real-Time Data Pipeline|Real-Time Data Pipeline]]
3. [[#3. Frontend Views|Frontend Views]]
4. [[#4. The Simulation Engine|The Simulation Engine]]
5. [[#5. Fleet Features|Fleet Features]]
6. [[#6. Task Management & Dispatch|Task Management & Dispatch]]
7. [[#7. Routing & Yard Layout|Routing & Yard Layout]]
8. [[#8. Battery, Charging & Rescue|Battery, Charging & Rescue]]
9. [[#9. Container Tracking|Container Tracking]]
10. [[#10. What-If Scenario Planner|What-If Scenario Planner]]
11. [[#11. AI Assistant|AI Assistant]]
12. [[#12. Prolog Dispatch (Explainable AI)|Prolog Dispatch (Explainable AI)]]
13. [[#13. Authentication & Security|Authentication & Security]]
14. [[#14. Theming & Personalisation|Theming & Personalisation]]
15. [[#15. Settings & Configuration|Settings & Configuration]]
16. [[#16. Key Design Decisions|Key Design Decisions]]

---

## 1. Architecture at a Glance

```
┌─────────────────────────────────────────────────────────────┐
│  FRONTEND (React + TypeScript + Vite)                        │
│  ┌────────────┐  ┌──────────┐  ┌─────────┐  ┌────────────┐   │
│  │ 3D Scene   │  │ 2D Map   │  │ Fleet/  │  │ AI Chat    │   │
│  │ (Three.js) │  │ (SVG)    │  │ Tasks   │  │            │   │
│  └────────────┘  └──────────┘  └─────────┘  └────────────┘   │
│              Zustand store (single source of truth)          │
│         WebSocket ◄─────────────────────► REST (actions)     │
└──────────────────────────────┬──────────────────────────────┘
                               │
┌──────────────────────────────▼──────────────────────────────┐
│  BACKEND (Python + FastAPI + Uvicorn)                        │
│  ┌─────────────┐  ┌──────────┐  ┌──────────────────┐         │
│  │ Simulation  │  │  REST    │  │ WebSocket         │        │
│  │ Engine      │  │  API     │  │ (broadcast ~10Hz) │        │
│  │ (agent-based)│  │          │  └──────────────────┘         │
│  └─────┬───────┘  └────┬─────┘                                │
│        │ AGVs │ Cranes │ Prolog │ Ledger │ AI │              │
│  SQLite (scenarios) + RAM (live state)                        │
└──────────────────────────────────────────────────────────────┘
```

**Tech stack summary:**

| Layer | Technology |
|---|---|
| Frontend framework | React 19 (TypeScript, Vite build) |
| 3D rendering | Three.js (raw, imperative — not react-three-fiber) |
| Styling | Tailwind CSS 4 (CSS-first config, 6 color schemes) |
| State | Zustand 5 |
| Animation | Framer Motion 12 |
| Backend | Python + FastAPI 0.115 + Uvicorn |
| Simulation | Custom discrete-time agent-based engine |
| Persistence | SQLite (scenarios) + in-memory (live) |
| AI | OpenAI-compatible LLM via httpx (multi-provider) |
| Dispatch | SWI-Prolog (logic programming) with Python fallback |

---

## 2. Real-Time Data Pipeline

**What it does:** Every view in the frontend stays live without page refreshes. AGVs move, batteries drain, tasks complete, and KPIs update — all pushed to the browser in near-real-time.

**How it works:**

- **WebSocket (`/ws`):** On opening the app, the frontend opens a persistent WebSocket connection to the backend. The connection carries the auth token as a query parameter.
- **Initial state:** On connect, the server sends a full `initial_state` snapshot (fleet, graph, events, tasks, KPIs, sim time, active scenario).
- **Continuous updates:** A background simulation loop in the backend ticks the simulation ~10 times per second and broadcasts a `state_update` message to every connected client with the latest fleet positions, new events, KPIs, container counts, and task lists.
- **Optimisations:** The static graph layout is only re-sent when its congestion signature changes (to save bandwidth). Completed tasks are only sent when the list grows. The frontend chooses which parts of each message actually changed.
- **Reconnection:** If the socket drops, the frontend auto-reconnects with exponential backoff (1s → 2s → 4s → … capped at 30s) and re-fetches full state via REST to avoid showing stale data.
- **REST for actions:** State-mutating user actions (create a task, replan a route, dispatch a crane, run a scenario, log in) go through normal HTTP REST calls under `/api`. The WebSocket is for receiving state; REST is for sending commands.

**Technology:** Native browser `WebSocket` API wrapped in a custom React hook (`useWebSocket.ts`), Python `websockets` on the server, Zustand for storing incoming state.

---

## 3. Frontend Views

The app is a **single-page application (SPA)**. There is **no React Router** — navigation is a `view` string stored in the Zustand store, switched in `App.tsx`. The views are:

### Dashboard
The landing page: a full-screen 3D port scene with floating "glass" KPI cards.

- **Container Workload card:** area occupancy (quay / blocks / yard / gate), import/export flow, and per-block container counts.
- **Shift Report card:** task completion rate, throughput (moves/hr), P95 latency, with a time-window selector (last 5m / 15m / 60m / whole run). Printable to PDF via a hidden print stylesheet.
- **Charging Stations card:** a live occupancy grid of the 4 charging bays.
- **Event Stream card:** grouped, expandable list of recent events with severity badges. Clicking an item jumps to the relevant AGV on the map.

### 3D Harbor Scene (Hero)
An interactive Three.js scene of the entire terminal:
- Ground, roads, fences, container blocks A–F, three quay cranes, cargo ships, a tugboat, animated ocean waves, a yard, the gate, and four charging stations with beacons.
- AGVs drawn as coloured markers that move along their routes with speed-based motion trails and dashed route lines (custom shaders).
- **Visual effects:** UnrealBloomPass (glow), film grain / chromatic aberration / vignette post-processing, exponential fog, animatable day/night crossfade with lighting change.
- **Camera controls:** free orbit, "follow" mode locked to a selected AGV, a guided multi-stop cinematic tour, and auto-rotate.
- **Overlay buttons** toggling labels, routes, trails, follow, zoom, auto-rotate, tour, and reset.

### 2D Yard Map
A pan-and-zoom **SVG map** (not a canvas or map library):
- All graph nodes and directed edges. Clicking an AGV selects it (highlighted on both the 2D map and the 3D scene).
- A **pathfinding visualiser**: pick any two nodes to run A* (optionally Dijkstra for comparison) through the backend and watch the search frontier expand with an animation.
- Pan via drag, cursor-anchored zoom via the mouse wheel / pinch, plus zoom in/out/fit buttons.

### Fleet Management
Two side-by-side scrollable list cards (AGV list left, crane list right) plus one shared details card below.
- **Search** filters both lists simultaneously.
- Clicking a vehicle shows its full details: battery (with colour bar), speed, location, destination, route hops, status.
- **AGV actions:** Replan Route, Send to Charge.
- **Crane actions:** Dispatch (send a crane to rescue a disabled AGV via a modal that lists AGVs needing rescue).
- When both an AGV and a crane are selected, a segment switcher (AGV / Crane) chooses which fills the details card; it auto-syncs to the most recently selected.

### Task Management
- A **create task** form: pick pickup node, dropoff node, and priority (low / normal / high / emergency), optionally assigned to a specific AGV.
- **Queues** showing pending, active, and completed tasks, each with status badge and timestamps.
- **Assignment** either automatic (via the dispatch engine) or manual (assign to a specific AGV).

### AI Assistant Chat
A floating, draggable chat panel in the corner:
- Sends messages to the backend LLM assistant; shows a typing indicator.
- Suggestion chips for common questions.
- Health check indicator showing whether the AI backend is reachable.

### What-If Scenario Planner
A full configuration panel to design and run hypothetical simulations:
- **Parameters:** fleet size, crane count, AGV speed, battery capacity, charging rate, charge threshold, work-shift length, container volume, breakdown probability, routing algorithm (A*/Dijkstra), assignment policy, and more.
- **Presets:** Low Traffic, Peak Hours, Overnight, Maintenance Heavy, Mixed Fleet.
- **Apply to Live:** push a spec into the running simulation.
- **Sweep & Compare:** test a parameter across a range, or compare saved scenarios side by side.
- **Export:** download results as CSV.

### Analytics
- KPI cards (throughput, efficiency, active tasks, avg battery) with trend arrows.
- Custom SVG charts: container throughput area chart, docking bay utilisation bars, corridor load, and a cost estimate breakdown (fuel / labour / maintenance / energy).

### Prolog Inspector
Exposes the task-dispatch knowledge base:
- A live **reasoning trace** showing each dispatch decision, the candidates considered, eligibility checks, applied rules, and the winning reason.
- A read-only viewer of the Prolog **rules and tuning** parameters.

### Settings
- Battery threshold slider.
- Color scheme picker (6 themes).

---

## 4. The Simulation Engine

**What it does:** Models a container port where AGVs carry containers between pickup and dropoff points, drain and recharge battery, get rescued by cranes when they die, and produce KPIs. This is the "brain" behind everything the user sees moving.

**How it works:**

- **Discrete-time, agent-based model.** The engine advances in fixed time steps ("ticks") at roughly 10 Hz, where each tick advances each vehicle by a small `dt` (0.1 s of simulation time). It is not a physics engine.
- **The `Simulation` class** owns the entire state: the port graph, all AGVs and cranes, the task manager, anomaly detector, event log, and the container ledger.
- **Each tick:**
  1. Move every AGV along its path (drain battery while moving).
  2. Charge vehicles at stations.
  3. Run rescue-crane logic for disabled AGVs.
  4. Generate new container tasks (demand-driven — arrivals only spawn when idle capacity exists).
  5. Dispatch pending tasks to idle AGVs.
  6. Complete finished tasks.
  7. Detect anomalies (low battery, stuck, congestion).
  8. Sample KPIs and broadcast the new state.

- **Demand-driven task generation:** New containers "arrive" at the port boundary — imports at quay cranes (off ships), exports at the gate (off trucks). A task is only created when an idle AGV is available and the trip is battery-feasible. This prevents the system from overwhelming itself.
- **Determinism:** With a fixed random seed and an injected simulation clock, a run is reproducible. This is what enables the what-if planner to run many comparable experiments.

**Technology:** Pure Python using `dataclasses`, `enum`, `random` (seeded), and `asyncio`. No simulation framework — it is hand-built.

---

## 5. Fleet Features

### AGV Agents
- Each AGV is an agent with: pixel position, battery %, speed, status, current path, load state, charging target, and rescue/tow flags.
- **Statuses:** `idle`, `en_route`, `charging`, `disabled`, `maintenance`.
- Movement is along the graph edges at `speed × pixels_per_sec`. AGVs pass through one another — the one-way lane design makes collisions structurally impossible, so there is no queuing.

### Rescue Cranes
- Two special vehicles (`CRANE-1`, `CRANE-2`) that never drain battery.
- They **automatically** detect disabled or stuck AGVs, drive to them, hook and tow them to the nearest free charging station, then release.
- The tow follows a state machine: locate target → approach (driving around stranded AGVs via a grace period so a dead AGV can't block a lane) → hook → tow → release. If no station is reachable it backs off for 30 s to avoid hot-looping.
- A user can also manually dispatch a crane via the Fleet page or the API.

### Fleet Page Interactions
- Replan a route (recompute the path from the AGV's current position).
- Send to charge (route directly to the nearest free charger).
- Dispatch a crane to rescue a chosen AGV.
- Global search across both AGV and crane lists.

**Technology:** Frontend `FleetView.tsx` + `helpers/fleet.ts` + `helpers/battery.ts`; backend `agv.py` (`FleetManager`).

---

## 6. Task Management & Dispatch

**What it does:** Tasks represent "move this container from A to B". The system decides which AGV should handle each task — this is where the observable "intelligence" of the system lives.

**Lifecycle:** `PENDING → ACTIVE → COMPLETED`, with `requeue` back to pending when an AGV abandons a task (e.g., low battery).

**Priorities:** low / normal / high / emergency. Pending tasks are sorted by priority (then creation time) for assignment.

**Assignment policies (configurable):**
- **Prolog** (default, see §12) — declarative rule-based assignment with full reasoning trace.
- **first_idle** — pick the first idle AGV.
- **nearest** — pick the idle AGV closest to the pickup.
- **highest_battery** — pick the AGV with the most remaining battery.
- **round_robin** — cycle through idle AGVs evenly.

**Battery affordability:** Before assigning an AGV, the system checks it has enough battery to complete the trip plus a safety reserve. Manual assignment skips this check (operator-override).

**Low-battery reassignment:** If an AGV is forced out of a task by low battery, the task is requeued. If it was carrying a container, the container is dropped at the current location and the task's pickup node is updated to there, then a fresh AGV is dispatched.

**Technology:** `tasks.py` (Task/TaskManager), `simulation.py` (auto-assignment + reassignment logic), `tasks.py` dispatch policies.

---

## 7. Routing & Yard Layout

**The port graph** is a directed graph of ~60 nodes and ~80 edges, built programmatically in code (no external map file):
- 3 quay cranes (top), 6 container blocks (middle), a yard, a gate, and 4 charging bays (bottom).
- Two main spine roads (`M-*` and `S-*`) for travel, each paired with a **one-way counter-flow lane** (`CM-*`, `CS-*`) running the opposite direction.
- The one-way circulation (counter-clockwise) plus counter-flow crossovers means AGVs can traverse the entire yard and double back **without ever head-on colliding** — deadlock is structurally impossible.

**Routing algorithms:**
- **A\*** (default) — heuristic shortest path.
- **Dijkstra** — exhaustive shortest path (no heuristic).
- Both consider **edge cost** = base length × (1 + congestion × factor). Congested edges cost more, so traffic naturally spreads.

**Time-slot reservations:** When an AGV plans a path, it reserves the time windows it will occupy each node. A second AGV whose arrival would overlap a reservation incurs a soft penalty (not a hard block), steering traffic apart without making paths impossible.

**Congestion:** Every edge tracks how many AGVs are currently on it. This is factored into routing cost and also surfaced as an anomaly and on the analytics corridor charts.

**Technology:** `graph.py` (`PortGraph`, A*/Dijkstra search, reservations, congestion). The frontend 2D map and 3D scene both render this same graph.

---

## 8. Battery, Charging & Rescue

**Battery lifecycle:**
- AGVs drain battery only while `en_route`, at a configurable rate (default 0.15% per sim-second).
- When idle and battery falls below the **charge-return threshold** (default 35%), the AGV routes to the nearest free charging station, charges back to 100%, then returns to idle.
- If an AGV hits **0% mid-task**, it becomes **disabled**, its task is paused/requeued, and a rescue crane is dispatched.
- Battery affordability checks at dispatch time prevent sending an AGV on a trip it cannot finish.

**Charging:** Four bays. A station can be busy (one AGV) or free. Low AGVs route to free stations when available; if no station is reachable, the AGV parks (idle-safe) rather than blocking a lane, or becomes disabled as a last resort.

**Rescue:** Covered in §5 (cranes). Recovery time (from depletion to rescue) is tracked as a KPI.

**Technology:** `agv.py` (drain/charge/disable logic, charging-station management), `simulation.py` (KPI accumulation), `helpers/battery.ts` (frontend colour coding: green >50%, amber 20–50%, red <20%).

---

## 9. Container Tracking

The system tracks **each individual container** (not just counts). This powers the inventory dashboard, throughput KPIs, and the container-flow visualisations.

- Every container has: id, kind (import/export), origin (ship/truck), position, and status (`in_port` / `in_transit` / `out`).
- **Lifecycle:**
  - **Import:** enters at a QC (from a ship) → staged to a block/yard → moved to the Gate → exits (to a truck).
  - **Export:** enters at the Gate (from a truck) → staged → moved to a QC → exits (to a ship).
- **Conservation invariant:** `total_entered = total_exited + in_stock + in_transit`. Containers cannot appear or disappear — the ledger verifies this.
- **Directed throughput:** the ledger records moves between named areas (e.g., `qc→block`, `block→gate`), which feeds the throughput charts.
- The staging destination is chosen via a `_staging_dest()` heuristic that also checks battery feasibility for both legs of the journey.

**Technology:** `container_ledger.py` (authoritative) with `inventory.py` (legacy per-node counters, still present).

---

## 10. What-If Scenario Planner

**What it does:** Lets operators ask "what if…?" without touching the live simulation — e.g., "what if we add 10 AGVs?" or "what if we switch to Dijkstra?"

**How it works:**
- A **ScenarioSpec** defines ~30 validated parameters (fleet size, cranes, speed, battery, charge rate, algorithm, assignment policy, congestion sensitivity, closed roads, task load, cost params, seeds, time cap, …).
- **Store:** scenarios and their results persist to SQLite (WAL mode, stdlib `sqlite3`, no ORM) at `backend/scenario_data/scenarios.db`.
- **Run:** a headless runner clones the simulation with a given spec + seed and ticks it to completion (up to a time cap, all-tasks-done, or detected stall). Results include KPIs, a timeline, and events.
- **Sweep:** fix all parameters except one; run each value; compare KPI outcomes across the range.
- **Compare:** run multiple saved scenarios and show results side by side.
- **Aggregation:** with multiple seeds, results are aggregated (mean, p95, min, max, std) so conclusions are statistically meaningful, not single-coin-flips.

**Technology:** `scenarios.py` (planner + SQLite store + runner), Pydantic for spec validation, fastapi for endpoints. Frontend: `SimulationView.tsx` + `api/planner.ts`.

---

## 11. AI Assistant

**What it does:** A conversational assistant ("AI Overseer") that answers questions about live fleet status, KPIs, and anomalies — and can even run what-if experiments on demand. It appears as the floating chat panel.

**How it works (LLM):**
- Uses any **OpenAI-compatible chat-completions endpoint**, called directly over `httpx` (no LangChain, no provider SDK).
- **Multi-provider, auto-selected by which API key is present** (priority order): custom `AI_BASE_URL` → Groq → Gemini → OpenRouter → OpenAI. Default models differ per provider.
- **Tool calling:** the model is given six function tools to ground answers in live data:
  - `get_kpis`, `get_fleet_status`, `get_anomalies`, `search_events`, `get_scenario_result`, `run_what_if`.
  - The assistant can call `run_what_if` to actually launch a scenario run from a natural-language request.
  - Supports up to 3 rounds of tool-calling per response.
- **Context:** a system prompt plus a live fleet-state summary (each AGV's status/battery/node, task counts, recent events) and the last ~10 messages.

**Fallbacks (no LLM available):**
1. A **regex-based intent parser** understands structured planning requests offline ("add 3 AGVs", "battery threshold 40%", "sweep fleet sizes") and runs them directly via the planner.
2. Otherwise, a plain chat path returns a helpful text answer without tools.

**Technology:** `ai_assistant.py` (AIAssistant class), httpx for HTTP, environment-variable API keys in `.env`. Frontend: `AIChat.tsx`, `helpers`/store for chat history.

---

## 12. Prolog Dispatch (Explainable AI)

This is a distinctive, advanced feature: **task-to-AGV assignment is computed in a logic-programming language (SWI-Prolog)**, not in Python.

**Why Prolog?** It makes the dispatch logic:
- **Declarative** — rules are logical constraints, not imperative code.
- **Inspectable** — every decision produces a reasoning trace ("why was AGV-04 chosen?").
- **Tunable** — parameters can be changed without editing Python.

**How it works:**
1. Python builds runtime **facts** from live state: every AGV (id, battery, status, node), every pending task (priority), road distances between each AGV and each pickup, and congestion "exposure" of each AGV's corridor to the pickup.
2. It writes these facts into a temporary file with the knowledge base (`dispatch.pl`) and runs `swipl` with a 1.5 s timeout.
3. The **rules** in the knowledge base:
   - **Eligibility** — an AGV must be idle and above the battery floor.
   - **Congestion penalty** — if an AGV's straight-line route to the pickup crosses a congested node, a virtual distance penalty is added.
   - **Cost selection** — minimize `road distance + congestion penalty`; ties broken by higher battery, then AGV id.
   - **Win reason** — labels each decision as `only_candidate`, `congestion_avoided`, `tie_break_battery`, or `nearest`.
4. Prolog emits **JSON** (marked begin/end) containing the decisions and an eligibility trace. Python parses this, applies the decisions, and stores the trace for the Prolog Inspector view.
5. **Graceful degradation:** if `swipl` is not installed or times out, dispatch falls back to the Python "nearest" policy, logging a warning.

**Tuning:** `congestion_penalty_per` can be adjusted at runtime via the API and takes effect next dispatch.

**Technology:** `prolog.py` (bridge), `prolog_kb/dispatch.pl` (knowledge base), external `swipl` binary, `prolog_demo.py` (walkthrough). Frontend: `PrologView.tsx` + real-time reasoning via WebSocket.

---

## 13. Authentication & Security

**What it does:** Optional login. When enabled, every API route and the WebSocket require a valid token.

**How it works:**
- **Config:** off by default for frictionless local dev. One admin credential via environment variables.
- **Password hashing:** PBKDF2-HMAC-SHA256 with 100,000 iterations and a salt. Never stored in plaintext.
- **Tokens:** stateless HMAC-SHA256-signed tokens (custom, no JWT library) with issuer, role, issued-at, and expiry (8-hour TTL). Passed as `Authorization: Bearer <token>` on REST and `?token=` on the WebSocket.
- **Middleware:** guards all routes except a small public allowlist (login, health, static assets).
- **Rate limiting:** max 10 login attempts per 5 minutes per IP (brute-force protection).
- **Startup safety:** if auth is required but the default secret/password is still in use, the server refuses to start.
- **Frontend:** "Remember me" persists the token to `localStorage`; otherwise `sessionStorage`. Auto-logout on HTTP 401.

**Technology:** `auth.py`, FastAPI middleware in `main.py`, frontend `useAuth.ts` + `api/auth.ts`.

---

## 14. Theming & Personalisation

**What it does:** The entire UI re-skins across 6 color schemes with light/dark modes, applied instantly.

**Color schemes:**
| Scheme | Character |
|---|---|
| Classic Harbor (default) | icy-blue / navy, clean corporate |
| Deep Harbor | teal-black / mint, frosted glass |
| Production | gradient indigo-violet, frosted glass, glow blobs |
| Dry Dock | flat teal (no glass/gradients) |
| Logistics | strict grayscale, no colour |
| macOS | pure black & white frosted glass |

**How it works:**
- Tailwind CSS v4 **CSS-first configuration** — no `tailwind.config.js`. All tokens are CSS custom properties defined in `index.css` (~1,200 lines) via `@theme`.
- The active scheme is applied via a `data-scheme` attribute on `<html>`, set at boot **before first paint** (avoids a flash of the wrong theme) and persisted to `localStorage`.
- Dark mode uses a completely separate token set; toggling it also adjusts 3D scene fog, lighting, and material colours in real time.
- Frosted-glass surfaces use `backdrop-filter: blur()`; ambient glow blobs appear for the glassy schemes.

**Technology:** `index.css`, `helpers/scheme.ts`, Tailwind v4 plugin.

---

## 15. Settings & Configuration

Live-adjustable (in-memory, reset on restart):
| Setting | Range | Default | Effect |
|---|---|---|---|
| Battery threshold | 0–100% | 35% | When idle AGVs auto-route to charge; also the Prolog dispatch floor |
| Stuck threshold | ≥0 s | 10 s | When an en-route AGV is flagged as stuck |
| Simulation speed | 0–10× | 1× | Multiplier on tick rate (0 = pause) |

Plus scenario-level (per-run) settings and Prolog tuning knobs (see §10 and §12).

**Technology:** `main.py` (`/api/settings`, `/api/prolog/tuning`), stored on the simulation / anomaly detector objects.

---

## 16. Key Design Decisions

1. **Imperative Three.js over react-three-fiber.** The 3D scene is a single hand-written class managing its own scene graph and animation loop — full control over performance, at the cost of tight coupling to the component lifecycle.
2. **Zustand over Redux.** A single flat store, no boilerplate action creators/reducers, fine-grained selectors to avoid re-renders.
3. **No React Router.** Navigation is a `view` string. Simple, but no deep-linking or browser back/forward.
4. **WebSocket for state, REST for actions.** Clean separation of "server pushes" vs. "client commands".
5. **Prolog for dispatch.** The standout feature — transparent, rule-based assignment with an audit trail, degrading gracefully to Python policies.
6. **In-memory simulation with SQLite persistence for scenarios.** Fast live simulation; durable storage only where it's needed (saved experiments).
7. **Multi-provider LLM assistant** with offline regex fallback — the AI feature always degrades gracefully.
8. **Deterministic seeded runs** enable statistically meaningful what-if comparison across multiple seeds.
9. **One-way controlled circulation** in the yard graph makes AGV deadlock and collision impossible by design, rather than by complex collision-avoidance code.
10. **Single-service deployment** — the FastAPI server also serves the built React frontend, so the whole system runs as one process.
