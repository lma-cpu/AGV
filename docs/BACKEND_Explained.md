# HarborFlow Backend — Comprehensive Documentation

---

## Table of Contents

- [[#1. System Overview]]
- [[#2. Tech Stack & Dependencies]]
- [[#3. Project Architecture]]
- [[#4. Simulation Engine]]
- [[#5. Port Graph & Pathfinding]]
- [[#6. AGV Fleet Management]]
- [[#7. Crane Rescue System]]
- [[#8. Task Management]]
- [[#9. Container Ledger]]
- [[#10. Authentication System]]
- [[#11. WebSocket Server]]
- [[#12. REST API Endpoints]]
- [[#13. AI Assistant (LLM Tool-Calling)]]
- [[#14. Prolog Dispatch Knowledge Base]]
- [[#15. What-If Scenario Planner]]
- [[#16. Anomaly Detection]]
- [[#17. Database Design]]
- [[#18. Middleware]]
- [[#19. Deployment & Infrastructure]]
- [[#20. Configuration Management]]
- [[#21. Academic Relevance & Design Decisions]]

---

## 1. System Overview

HarborFlow's backend is a **Python FastAPI application** that serves as the brain of an AGV (Automated Guided Vehicle) fleet management system for port/harbor operations. It provides:

- A **real-time simulation engine** running at 10 Hz
- **REST API** endpoints for all operations (~35 endpoints)
- **WebSocket** server for live state broadcasting
- **AI-powered** operational assistant with LLM tool-calling
- **Prolog-based** declarative dispatch system with explainability
- **What-if scenario** planning and comparison
- **Container tracking** with conservation invariants
- **Authentication** with JWT-like tokens

The backend runs as a **single-service deployment** — it serves both the API and the built React frontend.

---

## 2. Tech Stack & Dependencies

### Core Dependencies

| Package | Version | Purpose | Why Chosen |
|---------|---------|---------|------------|
| **FastAPI** | 0.115.6 | Web framework | High-performance async Python framework, automatic OpenAPI docs, Pydantic validation, native async/await support |
| **Uvicorn** | 0.34.0 | ASGI server | Lightning-fast ASGI server, production-ready, supports WebSocket and HTTP/2 |
| **Pydantic** | 2.10.5 | Data validation | FastAPI's native validation library, v2 with 5-50x performance improvement, JSON Schema generation |
| **WebSockets** | 14.2 | Real-time communication | Native WebSocket support for Uvicorn, handles connection lifecycle |
| **httpx** | 0.28.1 | Async HTTP client | For AI provider API calls (Groq, Gemini, OpenAI), async-native like FastAPI |
| **python-dotenv** | 1.2.2 | Environment config | Load `.env` files for configuration, no external config files needed |

### Standard Library (No External Dependencies)

| Module | Purpose |
|--------|---------|
| `sqlite3` | Database for scenarios and results (no ORM needed) |
| `hashlib` | PBKDF2 password hashing |
| `hmac` | Constant-time token signature verification |
| `subprocess` | SWI-Prolog bridge for dispatch knowledge base |
| `heapq` | Priority queue for A* and Dijkstra pathfinding |
| `csv` | Scenario result export |
| `asyncio` | Async simulation loop and tool execution |
| `uuid` | Unique ID generation for tasks and events |
| `statistics` | KPI aggregation (mean, p95, std) |
| `collections.deque` | Ring buffers for event logs and KPI samples |

### External System Dependency

| System | Purpose | Why Used |
|--------|---------|----------|
| **SWI-Prolog** | Declarative dispatch knowledge base | Logic programming for explainable AI dispatch decisions, rule-based reasoning with natural language explanations |

### Why Python?

1. **Rapid Development**: Python's simplicity allows fast prototyping and iteration
2. **Async Support**: Native async/await with FastAPI for WebSocket and concurrent operations
3. **Ecosystem**: Rich standard library eliminates many external dependencies
4. **Prolog Integration**: Python's subprocess module easily bridges to SWI-Prolog
5. **AI Integration**: httpx provides async HTTP for LLM API calls

### Why No ORM?

The backend uses raw `sqlite3` instead of SQLAlchemy or other ORMs because:
- Only 2 tables (scenarios, results) with simple schemas
- No complex joins or relationships
- Direct SQL is faster for this use case
- No migration framework needed for such a small schema
- Keeps dependencies minimal

---

## 3. Project Architecture

### File Structure

```
backend/
├── main.py                  # FastAPI app, REST endpoints, WebSocket, simulation loop
├── auth.py                  # Authentication (PBKDF2 + HMAC tokens)
├── simulation.py            # Simulation engine (orchestrates all subsystems)
├── graph.py                 # Port graph: nodes, edges, A* and Dijkstra pathfinding
├── agv.py                   # AGV dataclass + FleetManager (movement, charging, crane rescue)
├── tasks.py                 # Task management (create, assign, requeue, complete)
├── alerts.py                # Rule-based anomaly detection
├── scenarios.py             # What-if scenario planner
├── ai_assistant.py          # AI overseer (LLM tool-calling, regex intent parser)
├── prolog.py                # SWI-Prolog dispatch bridge
├── prolog_demo.py           # Standalone demo/walkthrough
├── container_ledger.py      # Discrete container tracking
├── inventory.py             # Legacy lightweight per-node container inventory
├── prolog_kb/
│   └── dispatch.pl          # Prolog knowledge base (185 lines)
├── scenario_data/           # SQLite database (auto-created)
│   └── scenarios.db
├── .env                     # Environment configuration
├── requirements.txt         # Python dependencies
└── Dockerfile               # Multi-stage Docker build
```

### Module Responsibilities

| Module | Lines | Responsibility |
|--------|-------|----------------|
| `main.py` | ~820 | HTTP endpoints, WebSocket, CORS, auth middleware, simulation lifecycle |
| `simulation.py` | ~1100 | Core simulation loop, task generation, KPI computation, container pipeline |
| `agv.py` | ~954 | AGV state machine, movement, battery, charging, crane interactions |
| `graph.py` | ~409 | Graph data structure, A*, Dijkstra, congestion, reservations |
| `tasks.py` | ~138 | Task CRUD, assignment policies, queue management |
| `alerts.py` | ~160 | Anomaly detection rules, episode latches |
| `scenarios.py` | ~592 | Scenario CRUD, parameter sweep, comparison, CSV export |
| `ai_assistant.py` | ~834 | LLM integration, tool definitions, intent parsing |
| `prolog.py` | ~294 | Prolog bridge, fact generation, subprocess management |
| `container_ledger.py` | ~371 | Container tracking, conservation invariant, throughput |
| `auth.py` | ~96 | Password hashing, token signing, rate limiting |

### Entry Point Flow

```
main.py (FastAPI app)
    ↓
lifespan context manager
    ↓
    ├── Initialize Simulation engine
    ├── Start simulation_loop() as asyncio.Task
    ├── Load Prolog knowledge base
    └── Configure CORS, middleware, routes
    ↓
Uvicorn serves the app
    ↓
    ├── REST requests → Route handlers
    ├── WebSocket connections → ws_endpoint()
    └── Static files → Built React frontend
```

---

## 4. Simulation Engine

**File**: `backend/simulation.py` (~1100 lines)

### Architecture

The simulation engine is the **central orchestrator** that ties together all subsystems:

```python
class Simulation:
    def __init__(self, config: SimConfig):
        self.graph = PortGraph()           # Port topology
        self.fleet = FleetManager()        # AGV management
        self.tasks = TaskManager()          # Task lifecycle
        self.alerts = AlertDetector()       # Anomaly detection
        self.ledger = ContainerLedger()     # Container tracking
        self.dispatcher = PrologDispatcher() # AI dispatch
    
    def tick(self, dt: float):
        """Advance simulation by dt seconds (called at 10 Hz)."""
        self._generate_tasks()      # Create new containers/tasks
        self._dispatch_tasks()      # Assign tasks to AGVs
        self.fleet.update(dt)       # Move AGVs, charge batteries
        self._complete_tasks()      # Check for task completion
        self._handle_rescues()      # Crane rescue logic
        self.alerts.scan()          # Detect anomalies
        self._compute_kpis()        # Update metrics
```

### SimConfig (25+ Parameters)

```python
@dataclass
class SimConfig:
    # Fleet
    fleet_size: int = 12
    crane_count: int = 2
    agv_speed: float = 2.0
    
    # Battery
    battery_threshold: float = 20.0
    charge_rate: float = 8.0
    battery_drain_rate: float = 0.25
    
    # Pathfinding
    algorithm: str = "astar"  # or "dijkstra"
    congestion_sensitivity: float = 0.15
    reservation_margin_s: float = 6.0
    
    # Assignment
    assignment_policy: str = "prolog"
    # Options: first_idle, nearest, highest_battery, round_robin, prolog
    
    # Tasks
    task_mode: str = "arrival"  # or "list"
    task_arrival_rate: float = 1.0
    task_count: int = 12
    
    # Simulation
    sim_time_cap: float = 7200.0
    warmup_s: float = 60.0
    stall_detect_s: float = 300.0
    
    # Economics
    agv_cost_per_hour: float = 25.0
    energy_cost_per_battery_pct: float = 0.05
    
    # Containers
    container_seed: dict = None
    workflow_mix: float = 0.5
    import_share: float = 0.5
```

### Task Modes

1. **Arrival Mode** (`task_mode: "arrival"`): Demand-driven task generation. New containers are spawned when idle AGVs outnumber pending tasks. Unlimited tasks for live operation.

2. **List Mode** (`task_mode: "list"`): Explicit task pairs defined in `task_list`. Used for reproducible scenario testing.

### Assignment Policies

| Policy | Description | Use Case |
|--------|-------------|----------|
| `first_idle` | Assign to first available idle AGV | Simple baseline |
| `nearest` | Assign to closest AGV by graph distance | Minimize travel time |
| `highest_battery` | Assign to AGV with most charge | Maximize reliability |
| `round_robin` | Cycle through AGVs evenly | Distribute wear |
| `prolog` | AI-powered dispatch with explainability | Production use |

### KPI Metrics (17+)

| Metric | Description |
|--------|-------------|
| `tasks_created` | Total tasks generated |
| `tasks_completed` | Total tasks finished |
| `completion_rate` | completed / created percentage |
| `moves_per_hour` | Throughput rate |
| `avg_task_latency_s` | Average task duration |
| `p50_task_latency_s` | Median task duration |
| `p95_task_latency_s` | 95th percentile task duration |
| `utilization_pct` | Percentage of AGVs active |
| `charging_pct` | Percentage of AGVs charging |
| `downtime_pct` | Percentage of AGVs disabled |
| `disabled_count` | Number of disabled AGVs |
| `rescue_count` | Number of crane rescues |
| `avg_rescue_recovery_s` | Average rescue duration |
| `charging_sessions` | Total charging events |
| `avg_queue_depth` | Average pending tasks |
| `fleet_cost` | Cumulative fleet hourly cost |
| `energy_cost` | Cumulative energy cost |
| `cost_per_move` | Cost efficiency metric |

### Tick Rate (10 Hz)

The simulation ticks at **10 Hz** (100ms intervals):

```python
async def simulation_loop():
    while True:
        await asyncio.sleep(0.1 * simulation_speed)
        try:
            simulation.tick(dt=0.1 * simulation_speed)
            broadcast_state()
        except Exception as e:
            logger.error(f"Tick error: {e}")  # Never freeze the fleet
```

**Why 10 Hz?**
- Smooth enough for real-time visualization (100ms updates)
- Low enough for Python to handle complex pathfinding
- Matches WebSocket broadcast rate for consistency
- Human-perceivable as "real-time" (below 200ms latency)

---

## 5. Port Graph & Pathfinding

**File**: `backend/graph.py` (~409 lines)

### Graph Representation

The port is modeled as a **weighted graph** with nodes and edges:

```python
@dataclass
class Node:
    id: str          # e.g., "QC-1", "a-entry", "Charge-1"
    x: float         # X coordinate (meters)
    y: float         # Y coordinate (meters)
    zone: str        # "quay", "block", "yard", "gate", "charging"
    type: str        # "quay_crane", "block_entry", "charging", "gate", etc.

@dataclass
class Edge:
    n1: str          # Node 1 ID
    n2: str          # Node 2 ID
    cost: float      # Base traversal cost (meters)
    congestion: int  # Number of AGVs currently on this edge
    directed: bool   # True if one-way
```

### Node Types

| Type | Count | Purpose |
|------|-------|---------|
| `quay_crane` | 3 (QC-1, QC-2, QC-3) | Ship loading/unloading |
| `block_entry` | 6 (a-entry through f-entry) | Container block access |
| `charging` | 4 (Charge-1 through Charge-4) | Battery charging stations |
| `gate` | 1 | Port entry/exit for trucks |
| `yard` | 1 | Overflow storage |
| `junction` | Many | Path intersection points |

### Space-Time Reservations

To prevent AGV collisions, the system uses **space-time reservations**:

```python
# reservation_table: dict[node_id -> list[(start_t, end_t, agv_id)]]
reservations = {
    "M-0": [(10.0, 15.0, "AGV-1"), (12.0, 18.0, "AGV-3")],
    "M-1": [(11.0, 16.0, "AGV-2")],
}
```

When pathfinding, nodes reserved by other AGVs incur a **soft penalty** (configurable via `reservation_margin_s`), not a hard block. This allows the system to find paths even in congested scenarios while preferring unreserved nodes.

### A* Algorithm

```python
def astar(self, start: str, goal: str) -> list[str]:
    """A* pathfinding with congestion-aware costs."""
    open_set = []  # heapq priority queue
    g_score = {start: 0}
    f_score = {start: self.heuristic(start, goal)}
    came_from = {}
    
    while open_set:
        current = heapq.heappop(open_set)[1]
        
        if current == goal:
            return self._reconstruct_path(came_from, current)
        
        for neighbor, edge in self.neighbors(current):
            # Congestion-aware edge cost
            edge_cost = edge.cost * (1 + edge.congestion * self.config.congestion_sensitivity)
            
            # Space-time reservation penalty
            reservation_penalty = self._reservation_cost(neighbor, current_t)
            
            tentative_g = g_score[current] + edge_cost + reservation_penalty
            
            if tentative_g < g_score.get(neighbor, float('inf')):
                came_from[neighbor] = current
                g_score[neighbor] = tentative_g
                f_score[neighbor] = tentative_g + self.heuristic(neighbor, goal)
                heapq.heappush(open_set, (f_score[neighbor], neighbor))
    
    return None  # No path found
```

**Heuristic**: Euclidean distance between nodes (admissible and consistent).

### Dijkstra Algorithm

```python
def dijkstra(self, start: str, goal: str) -> list[str]:
    """Dijkstra's algorithm (A* without heuristic)."""
    # Same as A* but f_score = g_score (no heuristic term)
```

### Why Both Algorithms?

- **A***: Faster for point-to-point paths (heuristic guides search)
- **Dijkstra**: Useful for comparing algorithm performance in scenarios
- **Shared Core**: Both use `_search_core()` to avoid code duplication

### Animated Search Steps

Both algorithms record every step for visualization:

```python
@dataclass
class SearchStep:
    node: str
    step_type: str  # "open", "closed", "current", "path"
    g: float
    f: float
```

The frontend replays these steps as an animation showing how the algorithm explored the graph.

### Congestion Model

Edge congestion is computed from **planned traversals**, not just current positions:

```python
def update_congestion(self):
    """Count AGVs whose planned path includes each edge."""
    for edge in self.edges:
        edge.congestion = 0
    for agv in self.fleet:
        if agv.path:
            for i in range(len(agv.path) - 1):
                edge = self.get_edge(agv.path[i], agv.path[i + 1])
                if edge:
                    edge.congestion += 1
```

This **look-ahead congestion** model prevents AGVs from routing into congested corridors before they become physically congested.

---

## 6. AGV Fleet Management

**File**: `backend/agv.py` (~954 lines)

### AGV Dataclass

```python
@dataclass
class AGV:
    id: str
    x: float
    y: float
    battery: float          # 0-100%
    speed: float            # m/s
    status: str             # idle, en_route, charging, disabled, maintenance
    is_crane: bool
    towing: str             # ID of AGV being towed (if any)
    is_charging: bool
    charging_state: str     # not_charging, routing_to_station, charging
    charging_station_destination: str
    current_node: str
    destination: str
    current_task_id: str | None
    path: list[str]         # Planned path (node IDs)
    path_index: int         # Current position in path
    loaded: bool            # Carrying a container
    priority: int
    rescuable: bool         # Can be rescued by crane
```

### Status State Machine

```
                    ┌─────────────┐
                    │    idle     │←─────────────────┐
                    └──────┬──────┘                   │
                           │ task assigned            │
                           ▼                          │
                    ┌─────────────┐                   │
                    │  en_route   │───────────────────┤
                    └──────┬──────┘  task complete    │
                           │                          │
           ┌───────────────┼───────────────┐          │
           │ low battery   │ destination   │ disabled │
           ▼               ▼               ▼          │
    ┌─────────────┐ ┌─────────────┐ ┌─────────────┐  │
    │  routing_   │ │   idle      │ │  disabled   │  │
    │  to_station │ │  (loaded)   │ │  (rescue)   │  │
    └──────┬──────┘ └─────────────┘ └──────┬──────┘  │
           │ arrived at station             │ crane   │
           ▼                               │ rescue  │
    ┌─────────────┐                        │         │
    │  charging   │────────────────────────┘         │
    └──────┬──────┘  battery full                    │
           │                                         │
           └─────────────────────────────────────────┘
```

### Movement Simulation

```python
def move(self, dt: float):
    """Move AGV along its path."""
    if self.status != "en_route" or not self.path:
        return
    
    target_node = self.graph.get_node(self.path[self.path_index])
    dx = target_node.x - self.x
    dy = target_node.y - self.y
    distance = math.sqrt(dx**2 + dy**2)
    
    move_distance = self.speed * dt
    
    if move_distance >= distance:
        # Arrived at next node
        self.x = target_node.x
        self.y = target_node.y
        self.current_node = target_node.id
        self.path_index += 1
        
        if self.path_index >= len(self.path):
            self._arrive_at_destination()
    else:
        # Move toward next node
        self.x += (dx / distance) * move_distance
        self.y += (dy / distance) * move_distance
    
    # Drain battery
    self.battery -= self.config.battery_drain_rate * dt
```

### Battery Model

```python
def update_battery(self, dt: float):
    """Update battery state."""
    if self.is_charging:
        self.battery = min(100, self.battery + self.config.charge_rate * dt)
        if self.battery >= 100:
            self._finish_charging()
    elif self.status == "en_route":
        self.battery -= self.config.battery_drain_rate * dt
        if self.battery <= self.config.battery_threshold:
            self._initiate_charging()
```

### FleetManager

The `FleetManager` orchestrates all AGVs:

```python
class FleetManager:
    def __init__(self, config: SimConfig, graph: PortGraph):
        self.agvs: dict[str, AGV] = {}
        self.cranes: dict[str, AGV] = {}
        self.reservation_table: dict[str, list] = {}
    
    def update(self, dt: float):
        """Update all AGVs and cranes."""
        for agv in self.agvs.values():
            agv.move(dt)
            agv.update_battery(dt)
        
        for crane in self.cranes.values():
            crane.update_rescue(dt)
        
        self._update_reservations()
        self._update_congestion()
```

---

## 7. Crane Rescue System

### Automatic Rescue Flow

1. **Detection**: Alert detector identifies disabled or weak-idle AGV
2. **Dispatch**: Nearest available crane is automatically dispatched
3. **Approach**: Crane drives to disabled AGV location
4. **Hook**: Crane hooks the disabled AGV
5. **Tow**: Crane tows AGV to nearest charging station
6. **Drop**: Crane drops AGV at charging station
7. **Release**: Crane returns to idle state

### State Machine

```
idle → dispatch → approach → hook → tow → drop → release → idle
```

### Manual Dispatch

Users can manually dispatch a crane via `POST /api/crane/{crane_id}/rescue`:

```python
@app.post("/api/crane/{crane_id}/rescue")
async def dispatch_crane(crane_id: str, body: RescueRequest):
    crane = simulation.fleet.get_crane(crane_id)
    if not crane:
        return JSONResponse({"error": "Crane not found"}, 404)
    
    target_agv = simulation.fleet.get_agv(body.agv_id)
    if not target_agv:
        return JSONResponse({"error": "AGV not found"}, 404)
    
    crane.dispatch_rescue(target_agv)
    return {"message": f"{crane_id} dispatched to rescue {body.agv_id}"}
```

### Rescueable Detection

An AGV qualifies for rescue if:
- **Disabled**: Status is `disabled` (stuck for too long)
- **Weak Idle**: Status is `idle` AND battery ≤ `battery_threshold`

### Backoff Mechanism

Failed rescue attempts are backed off by 30 seconds to prevent hot-looping:

```python
if rescue_failed:
    self.rescue_backoff = time.time() + 30.0
```

---

## 8. Task Management

**File**: `backend/tasks.py` (~138 lines)

### Task Dataclass

```python
@dataclass
class Task:
    id: str
    pickup_node: str
    dropoff_node: str
    status: str           # pending, active, completed
    priority: str         # low, normal, high, emergency
    assigned_agv: str | None
    created_at: float     # Simulation time
    completed_at: float | None
    container_id: str | None
```

### Task Lifecycle

```
Create → Pending → Assign → Active → Complete → Completed
            ↑                    │
            └── Requeue (fail) ──┘
```

### Assignment Logic

```python
def assign_task(self, task: Task, agv: AGV) -> bool:
    """Assign task to AGV if path exists."""
    path = self.graph.find_path(agv.current_node, task.pickup_node)
    if not path:
        return False
    
    agv.status = "en_route"
    agv.current_task_id = task.id
    agv.path = path + self.graph.find_path(task.pickup_node, task.dropoff_node)
    agv.path_index = 0
    
    task.status = "active"
    task.assigned_agv = agv.id
    return True
```

### Priority Handling

Tasks are sorted by priority (emergency > high > normal > low), then by creation time (FIFO within same priority).

### Container Integration

When a task is created with a `container_id`, the container ledger tracks the container through the import/export pipeline.

---

## 9. Container Ledger

**File**: `backend/container_ledger.py` (~371 lines)

### Purpose

The container ledger provides **discrete, individual container tracking** through the port, ensuring no container is lost or double-counted.

### Container State Machine

```
in_port → in_transit → out
   ↑         │
   └─────────┘  (if task fails, container returns)
```

### Import Pipeline

```
Ship → QC (Quay Crane) → Block Entry → Staging Block → Gate → Truck (exit)
```

### Export Pipeline

```
Truck → Gate → Staging Block → Block Entry → QC (Quay Crane) → Ship (exit)
```

### Conservation Invariant

The ledger enforces a **conservation invariant** at all times:

```
total_entered = total_exited + in_stock + in_transit
```

```python
def check_invariant(self) -> bool:
    """Verify container conservation."""
    in_stock = sum(self.stock.values())
    in_transit = self.in_transit_count
    total_exited = self.counters["exited"]
    total_entered = self.counters["entered"]
    
    return total_entered == total_exited + in_stock + in_transit
```

### Demand-Driven Generation

New containers are spawned when:
1. Idle AGVs > pending tasks
2. Battery-feasible routing exists (single-charge round trip)
3. Balanced distribution across nodes

```python
def _pick_balanced(self) -> str:
    """Pick node with least pending tasks to prevent bottlenecks."""
    node_loads = {}
    for node_id in self.ledger.stock:
        node_loads[node_id] = self.ledger.stock[node_id]
    return min(node_loads, key=node_loads.get)
```

### Throughput Tracking

Directed throughput between areas:

```python
throughput = {
    "qc->block": 45,      # Containers moved from QC to blocks
    "block->gate": 32,     # Containers moved from blocks to gate
    "gate->block": 18,     # Containers moved from gate to blocks
    "block->qc": 12,       # Containers moved from blocks to QC
    "qc->yard": 8,         # Containers moved to yard
    "yard->block": 5,      # Containers moved from yard to blocks
}
```

---

## 10. Authentication System

**File**: `backend/auth.py` (~96 lines)

### Password Hashing

```python
def hash_password(password: str) -> str:
    """PBKDF2-HMAC-SHA256 with 100,000 iterations."""
    salt = b"harborflow-auth-v1"
    dk = hashlib.pbkdf2_hmac('sha256', password.encode(), salt, 100000)
    return dk.hex()
```

**Why PBKDF2?**
- Standard algorithm, no external dependencies
- 100,000 iterations makes brute-force expensive
- Fixed salt (sufficient for single-admin system)

### Token Format

```
base64url(payload).base64url(HMAC-SHA256(body, AUTH_SECRET))
```

**Payload:**
```json
{
  "iss": "harborflow",
  "sub": "admin",
  "role": "admin",
  "iat": 1725000000,
  "exp": 1725028800
}
```

**Why Custom JWT-like Tokens?**
- No PyJWT dependency needed
- HMAC signature prevents tampering
- Constant-time comparison prevents timing attacks
- 8-hour TTL for security

### Rate Limiting

```python
# In-memory per-IP sliding window
login_attempts: dict[str, list[float]] = {}

def check_rate_limit(ip: str) -> bool:
    """Max 10 attempts per IP per 5 minutes."""
    now = time.time()
    attempts = login_attempts.get(ip, [])
    attempts = [t for t in attempts if now - t < 300]
    if len(attempts) >= 10:
        return False
    attempts.append(now)
    login_attempts[ip] = attempts
    return True
```

### Production Safeguards

```python
if AUTH_SECRET == "change-me-in-production":
    raise RuntimeError("AUTH_SECRET must be changed in production")
if AUTH_ADMIN_PASSWORD == "admin":
    raise RuntimeError("AUTH_ADMIN_PASSWORD must be changed")
```

---

## 11. WebSocket Server

### Connection Lifecycle

```python
@app.websocket("/ws")
async def ws_endpoint(websocket: WebSocket):
    # Authenticate (if enabled)
    token = websocket.query_params.get("token")
    if auth_required and not verify_token(token):
        await websocket.close(code=4401)
        return
    
    await websocket.accept()
    connected_clients.add(websocket)
    
    try:
        # Send initial state
        await websocket.send_json({
            "type": "initial_state",
            "fleet": get_fleet_state(),
            "graph": get_graph(),
            "events": get_recent_events(),
            "tasks": get_tasks(),
            "kpis": get_kpis(),
            "sim_time": simulation.time,
            "spec": active_spec,
        })
        
        # Listen for client messages
        async for message in websocket.iter_text():
            data = json.loads(message)
            if data.get("type") == "ping":
                await websocket.send_json({"type": "pong"})
    
    except WebSocketDisconnect:
        connected_clients.discard(websocket)
```

### Broadcast Loop (10 Hz)

```python
async def simulation_loop():
    while True:
        await asyncio.sleep(0.1 * simulation_speed)
        
        try:
            simulation.tick(dt=0.1 * simulation_speed)
        except Exception as e:
            logger.error(f"Tick error: {e}")
            continue  # Never freeze the fleet
        
        # Broadcast to all connected clients
        state = {
            "type": "state_update",
            "fleet": get_fleet_state(),
            "events": get_recent_events(20),
            "tasks": get_tasks_update(),
            "kpis": get_kpis(),
            "sim_time": simulation.time,
        }
        
        # Graph only sent when congestion changes
        graph_sig = graph_signature()
        if graph_sig != last_graph_sig:
            state["graph"] = get_graph()
            last_graph_sig = graph_sig
        
        # Completed tasks only sent when count changes
        completed_count = len(simulation.tasks.completed)
        if completed_count != last_completed_count:
            state["tasks"]["completed"] = get_completed_tasks()
            last_completed_count = completed_count
        
        # Broadcast to all clients
        dead_clients = set()
        for client in connected_clients:
            try:
                await client.send_json(state)
            except:
                dead_clients.add(client)
        connected_clients -= dead_clients
```

### Optimization Strategies

1. **Graph Deduplication**: Graph data only sent when congestion signature changes
2. **Completed Task Optimization**: Completed list only sent when count changes
3. **Spec Deduplication**: Active spec only sent when it changes
4. **Stale Client Cleanup**: Dead connections removed on send failure

---

## 12. REST API Endpoints

### Authentication (4 endpoints)

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/api/auth/status` | No | Check if auth is required |
| POST | `/api/auth/login` | No | Login with username/password |
| GET | `/api/auth/me` | Yes | Get current user/role |
| POST | `/api/auth/logout` | Yes | Stateless logout |

### Graph & Fleet (6 endpoints)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/graph` | Port graph (nodes + edges with congestion) |
| GET | `/api/fleet` | All AGVs with full state |
| GET | `/api/tasks` | Pending/active/completed tasks |
| POST | `/api/tasks` | Create new task |
| POST | `/api/tasks/{id}/assign` | Assign task to AGV |
| POST | `/api/agv/{id}/replan` | Replan AGV route |

### Crane Operations (1 endpoint)

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/crane/{id}/rescue` | Dispatch crane to rescue AGV |

### Events & Pathfinding (3 endpoints)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/events` | Event log (supports `kind=exceptions`) |
| GET | `/api/path/astar` | A* pathfinding with animated steps |
| GET | `/api/path/dijkstra` | Dijkstra pathfinding with animated steps |

### AI Assistant (2 endpoints)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/ai/health` | Provider status check |
| POST | `/api/ai/chat` | Chat with AI assistant |

### Prolog Dispatch (4 endpoints)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/prolog/status` | Dispatch availability and last trace |
| GET | `/api/prolog/rules` | Rule explanations and tuning knobs |
| GET/PUT | `/api/prolog/tuning` | Read/update dispatch policy |
| GET | `/api/prolog/history` | Recent dispatch rounds |

### Settings (2 endpoints)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/settings` | Stuck threshold, simulation speed |
| PUT | `/api/settings` | Update runtime settings |

### Simulation Control (3 endpoints)

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/sim/state` | Full simulation state |
| POST | `/api/sim/configure` | Rebuild simulation from spec |
| GET | `/api/sim/kpis` | Live KPI dictionary |

### What-If Scenarios (7 endpoints)

| Method | Path | Description |
|--------|------|-------------|
| POST | `/api/scenarios` | Create scenario |
| GET | `/api/scenarios` | List all scenarios |
| POST | `/api/scenarios/sweep` | Parameter sweep |
| POST | `/api/scenarios/compare` | Compare scenarios |
| POST | `/api/scenarios/{id}/run` | Run stored scenario |
| GET | `/api/scenarios/{id}` | Get scenario details |
| DELETE | `/api/scenarios/{id}` | Delete scenario |
| GET | `/api/scenarios/{id}/result` | Get latest result |
| GET | `/api/scenarios/{id}/export` | Export as CSV |

### Health & Static Files

| Method | Path | Description |
|--------|------|-------------|
| GET | `/api/health` | Health check |
| GET | `/{full_path:path}` | SPA fallback (serves built React app) |

**Total: ~35 endpoints**

---

## 13. AI Assistant (LLM Tool-Calling)

**File**: `backend/ai_assistant.py` (~834 lines)

### Architecture

The AI assistant uses **LLM tool-calling** to query the simulation and provide operational insights:

```
User Query → LLM (with tool definitions) → Tool Execution → LLM (with results) → Response
```

### Multi-Provider Support

```python
PROVIDERS = {
    "groq": {"base_url": "https://api.groq.com/openai/v1", "model": "llama-3.3-70b"},
    "gemini": {"base_url": "https://generativelanguage.googleapis.com/v1beta/openai", "model": "gemini-2.0-flash"},
    "openrouter": {"base_url": "https://openrouter.ai/api/v1", "model": "meta-llama/llama-3.3-70b"},
    "openai": {"base_url": "https://api.openai.com/v1", "model": "gpt-4o-mini"},
}
```

**Auto-Detection Priority**: Groq → Gemini → OpenRouter → OpenAI → Local

### Tool Definitions (6 tools)

```python
tools = [
    {
        "type": "function",
        "function": {
            "name": "get_kpis",
            "description": "Get current simulation KPIs",
            "parameters": {}
        }
    },
    {
        "type": "function",
        "function": {
            "name": "get_fleet_status",
            "description": "Get status of all AGVs",
            "parameters": {}
        }
    },
    {
        "type": "function",
        "function": {
            "name": "get_anomalies",
            "description": "Get recent anomaly events",
            "parameters": {}
        }
    },
    {
        "type": "function",
        "function": {
            "name": "search_events",
            "description": "Search event log",
            "parameters": {
                "query": {"type": "string"},
                "limit": {"type": "integer", "default": 20}
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "get_scenario_result",
            "description": "Get scenario result by ID",
            "parameters": {
                "scenario_id": {"type": "string"}
            }
        }
    },
    {
        "type": "function",
        "function": {
            "name": "run_what_if",
            "description": "Run a what-if scenario",
            "parameters": {
                "fleet_size": {"type": "integer"},
                "assignment_policy": {"type": "string"},
                "algorithm": {"type": "string"}
            }
        }
    }
]
```

### Multi-Round Tool Loop

```python
async def chat(message: str) -> str:
    """Process user message with up to 3 rounds of tool calling."""
    messages = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": message}]
    
    for round in range(3):
        response = await llm.chat(messages, tools=tools)
        
        if not response.tool_calls:
            return response.content  # Final text response
        
        # Execute tools in parallel
        results = await asyncio.gather(*[
            execute_tool(call) for call in response.tool_calls
        ])
        
        # Add tool results to conversation
        messages.append({"role": "assistant", "tool_calls": response.tool_calls})
        for call, result in zip(response.tool_calls, results):
            messages.append({"role": "tool", "tool_call_id": call.id, "content": json.dumps(result)})
    
    return "I've gathered the information but need more context to answer fully."
```

### Regex Intent Parser (Fallback)

When no LLM is available, a regex-based parser handles common queries:

```python
INTENT_PATTERNS = [
    (r"fleet.*(size|count|how many)", handle_fleet_size),
    (r"battery.*(threshold|low|charge)", handle_battery_threshold),
    (r"charging.*(station|stations)", handle_charging_stations),
    (r"close.*(road|edge|lane)", handle_road_closure),
    (r"algorithm|a\*|dijkstra", handle_algorithm),
    (r"policy|assignment|dispatch", handle_policy),
    (r"sweep|vary|compare", handle_sweep),
]
```

### Why LLM Tool-Calling?

1. **Natural Language Interface**: Operators can ask questions in plain English
2. **Structured Data Access**: Tools provide precise, real-time data
3. **Multi-Step Reasoning**: LLM can chain multiple tools to answer complex questions
4. **Graceful Degradation**: Falls back to regex if LLM unavailable

---

## 14. Prolog Dispatch Knowledge Base

**Files**: `backend/prolog.py` (~294 lines), `backend/prolog_kb/dispatch.pl` (~185 lines)

### Why Prolog?

Prolog (Logic Programming) was chosen for dispatch because:

1. **Declarative**: Rules express "what" not "how" — easier to reason about
2. **Explainable**: Every decision carries a grounded rule chain
3. **Tunable**: Runtime-adjustable parameters (congestion penalty)
4. **Separate Concerns**: Dispatch logic isolated from simulation code
5. **Academic Value**: Demonstrates integration of logic programming with modern systems

### Knowledge Base Rules

```prolog
% eligible/1 — Which AGVs may take a task
eligible(agv) :-
    agv_status(agv, idle),
    agv_battery(agv, B),
    B > battery_threshold.

% cost/3 — Effective distance + congestion penalty
cost(agv, Task, EffectiveCost) :-
    agv_node(agv, Node),
    task_pickup(Task, Pickup),
    graph_distance(Node, Pickup, Dist),
    edge_congestion(Node, Pickup, Congestion),
    EffectiveCost is Dist + Congestion * congestion_penalty_per.

% best_agv/3 — Find the best AGV for a task
best_agv(Task, Winner, Reason) :-
    findall(Cost-AGV, (eligible(AGV), cost(AGV, Task, Cost)), Candidates),
    sort(Candidates, [BestCost-Winner | _]),
    % Tie-break by battery
    (   candidates_with_same_cost(BestCost, Candidates, Multiple)
    ->  highest_battery(Multiple, Winner),
        Reason = tie_break_battery
    ;   Reason = nearest
    ).

% win_reason/3 — Explain the decision
win_reason(Task, agv, nearest) :-
    cost(agv, Task, BestCost),
    \+ (eligible(Other), Other \= agv, cost(Other, Task, OtherCost), OtherCost < BestCost).

win_reason(Task, agv, only_candidate) :-
    eligible(agv),
    \+ (eligible(Other), Other \= agv).

win_reason(Task, agv, congestion_avoided) :-
    cost(agv, Task, _),
    edge_congestion(_, _, Congestion),
    Congestion > 0,
    \+ (eligible(Other), Other \= agv, cost(Other, Task, OtherCost), OtherCost < agv_cost).
```

### Prolog Bridge

```python
class PrologDispatcher:
    def dispatch_round(self) -> dict:
        """Run a complete dispatch round."""
        # Build Prolog program with facts
        facts = self._build_facts()
        program = self.kb_content + "\n" + facts + "\n"
        program += "dispatch_round.\n"
        
        # Write to temp file and execute
        with tempfile.NamedTemporaryFile(mode='w', suffix='.pl', delete=False) as f:
            f.write(program)
            temp_path = f.name
        
        result = subprocess.run(
            ['swipl', '-q', '-f', temp_path, '-g', 'dispatch_round, halt'],
            capture_output=True, text=True, timeout=5
        )
        
        # Parse JSON output between markers
        output = result.stdout
        start = output.find('JSON_BEGIN') + len('JSON_BEGIN')
        end = output.find('JSON_END')
        return json.loads(output[start:end])
```

### Explainability

Every dispatch decision includes a reasoning chain:

```json
{
  "task_id": "T-001",
  "agv_id": "AGV-3",
  "effective_cost": 15.2,
  "why": "nearest",
  "reasoning": "AGV-3 was the closest idle AGV to pickup node QC-1 (15.2m effective distance). Other candidates: AGV-7 (22.1m), AGV-1 (28.5m)."
}
```

### Graceful Degradation

If `swipl` is not available, the system falls back to a simple Python "nearest" policy:

```python
if not self.available:
    return self._fallback_nearest(tasks, agvs)
```

### Runtime Tuning

The `congestion_penalty_per` knob is adjustable via API:

```python
@app.put("/api/prolog/tuning")
async def update_tuning(body: PrologTuning):
    prolog.dispatcher.congestion_penalty_per = body.congestion_penalty_per
    return {"status": "updated", "congestion_penalty_per": body.congestion_penalty_per}
```

---

## 15. What-If Scenario Planner

**File**: `backend/scenarios.py` (~592 lines)

### Purpose

The scenario planner allows operators to test "what-if" questions:
- "What if we add 5 more AGVs?"
- "What if we use Dijkstra instead of A*?"
- "What if we close a road?"

### Deterministic Runs

Each scenario run uses:
- **Seeded RNG**: Same seed → same random container generation
- **Injected Clock**: Deterministic simulation time (not wall clock)
- **Reproducible**: Running the same scenario twice gives identical results

```python
def run_scenario(self, spec: ScenarioSpec, seed: int = 42) -> ScenarioResult:
    """Run a scenario with deterministic RNG."""
    rng = random.Random(seed)
    sim = Simulation(config=spec.to_config(), rng=rng)
    
    while sim.time < spec.sim_time_cap:
        sim.tick(dt=0.1)
        
        if sim.is_stalled(spec.stall_detect_s):
            termination_reason = "stalled"
            break
    
    return ScenarioResult(
        kpis=sim.get_kpis(),
        timeline=sim.get_timeline(),
        events=sim.get_events(),
        termination_reason=termination_reason,
    )
```

### Multi-Seed Aggregation

Scenarios can run 1-10 repetitions with different seeds:

```python
def aggregate_results(self, runs: list[RunSummary]) -> AggregatedKpis:
    """Compute mean/p95/min/max/std across runs."""
    aggregated = {}
    for metric in KPI_METRICS:
        values = [r.kpis[metric] for r in runs]
        aggregated[metric] = AggStat(
            mean=statistics.mean(values),
            p95=statistics.quantiles(values, n=20)[18],  # 95th percentile
            min=min(values),
            max=max(values),
            std=statistics.stdev(values) if len(values) > 1 else 0,
        )
    return aggregated
```

### Parameter Sweep

Sweep one parameter across multiple values:

```python
@app.post("/api/scenarios/sweep")
async def sweep(body: SweepRequest):
    results = []
    for value in body.values:
        spec = body.base_spec.copy()
        setattr(spec, body.parameter, value)
        result = await run_scenario(spec)
        results.append(result)
    return {"results": results}
```

### Comparison

Compare multiple scenarios side-by-side:

```python
@app.post("/api/scenarios/compare")
async def compare(body: CompareRequest):
    rows = []
    for scenario_id in body.scenario_ids:
        scenario = get_scenario(scenario_id)
        result = run_scenario(scenario.spec)
        rows.append(CompareRow(
            scenario_id=scenario_id,
            name=scenario.name,
            spec=scenario.spec,
            aggregated=result.aggregated,
            timeline=result.timeline,
        ))
    return CompareResult(rows=rows)
```

### CSV Export

Full scenario report export:

```python
@app.get("/api/scenarios/{sid}/export")
async def export_csv(sid: str):
    scenario = get_scenario(sid)
    result = get_latest_result(sid)
    
    output = io.StringIO()
    writer = csv.writer(output)
    
    # Header
    writer.writerow(["HarborFlow Scenario Export"])
    writer.writerow(["Name", scenario.name])
    writer.writerow(["Engine Version", result.engine_version])
    
    # KPI Aggregates
    writer.writerow([])
    writer.writerow(["KPI", "Mean", "P95", "Min", "Max", "Std"])
    for metric, stat in result.aggregated.items():
        writer.writerow([metric, stat.mean, stat.p95, stat.min, stat.max, stat.std])
    
    # Timeline
    writer.writerow([])
    writer.writerow(["Time", "Completed", "Pending", "Active", "Avg Battery"])
    for point in result.timeline:
        writer.writerow([point.t, point.completed, point.pending, point.active, point.avg_battery])
    
    return Response(content=output.getvalue(), media_type="text/csv")
```

### SQLite Persistence

Scenarios and results are stored in SQLite:

```sql
CREATE TABLE scenarios (
    id TEXT PRIMARY KEY,
    name TEXT,
    spec_json TEXT,  -- JSON serialized ScenarioSpec
    created_at REAL
);

CREATE TABLE results (
    id TEXT PRIMARY KEY,
    scenario_id TEXT,
    result_json TEXT,  -- JSON serialized ScenarioResult
    created_at REAL,
    FOREIGN KEY (scenario_id) REFERENCES scenarios(id)
);
```

### Live Reconfiguration

Scenarios can be applied to the live simulation:

```python
@app.post("/api/sim/configure")
async def configure_sim(spec: ScenarioSpec):
    global simulation, active_spec
    simulation = Simulation(config=spec.to_config())
    active_spec = spec
    return {"status": "configured", "spec": spec}
```

---

## 16. Anomaly Detection

**File**: `backend/alerts.py` (~160 lines)

### Anomaly Types

| Type | Condition | Severity |
|------|-----------|----------|
| `low_battery` | AGV battery ≤ threshold | warning |
| `stuck` | AGV not moving for > `stuck_threshold` seconds | critical |
| `reroute_thrashing` | AGV replanned > 3 times in 60 seconds | warning |
| `congestion` | Edge congestion > threshold | info |

### Episode Latches

Each anomaly fires **once per episode**, not every scan cycle:

```python
class AlertDetector:
    def __init__(self):
        self.open_exceptions: dict[tuple[str, str], dict] = {}
        # Key: (anomaly_type, agv_id) → event
    
    def scan(self):
        for agv in self.fleet.agvs.values():
            # Low battery
            if agv.battery <= self.config.battery_threshold:
                key = ("low_battery", agv.id)
                if key not in self.open_exceptions:
                    self._emit("low_battery", agv.id, f"Battery below {agv.battery:.1f}%")
            
            # Stuck detection
            if agv.status == "en_route" and agv.speed < 0.01:
                agv.stuck_timer += dt
                if agv.stuck_timer > self.config.stuck_threshold:
                    key = ("stuck", agv.id)
                    if key not in self.open_exceptions:
                        self._emit("stuck", agv.id, f"Stuck at {agv.current_node}")
            else:
                agv.stuck_timer = 0
```

### Deduplication

Seen-event IDs prevent feedback loops:

```python
def _emit(self, type: str, agv_id: str, message: str):
    event = create_event(type, agv_id, message)
    if event.id not in self.seen_events:
        self.events.append(event)
        self.seen_events.add(event.id)
```

### Configurable Thresholds

Thresholds are adjustable at runtime via `PUT /api/settings`:

```python
@app.put("/api/settings")
async def update_settings(body: SettingsUpdate):
    if body.stuck_threshold is not None:
        simulation.config.stuck_threshold = body.stuck_threshold
    if body.simulation_speed is not None:
        simulation_speed = body.simulation_speed
```

---

## 17. Database Design

### SQLite Configuration

```python
def get_db():
    conn = sqlite3.connect("scenario_data/scenarios.db")
    conn.execute("PRAGMA journal_mode=WAL")      # Write-Ahead Logging
    conn.execute("PRAGMA foreign_keys=ON")
    conn.execute("PRAGMA busy_timeout=5000")
    return conn
```

**Why WAL Mode?**
- Allows concurrent reads while writing
- Better performance than rollback journal
- No external database server needed

### Schema

```sql
-- Scenarios table
CREATE TABLE scenarios (
    id TEXT PRIMARY KEY,           -- UUID
    name TEXT NOT NULL,            -- User-friendly name
    spec_json TEXT NOT NULL,       -- JSON serialized ScenarioSpec
    created_at REAL NOT NULL       -- Unix timestamp
);

-- Results table
CREATE TABLE results (
    id TEXT PRIMARY KEY,           -- UUID
    scenario_id TEXT NOT NULL,     -- FK to scenarios
    result_json TEXT NOT NULL,     -- JSON serialized ScenarioResult
    created_at REAL NOT NULL,      -- Unix timestamp
    FOREIGN KEY (scenario_id) REFERENCES scenarios(id) ON DELETE CASCADE
);
```

### Thread Safety

SQLite connections are not thread-safe by default. The backend uses a `threading.Lock`:

```python
import threading
_db_lock = threading.Lock()

class _ConnProxy:
    """Context manager for thread-safe database access."""
    def __enter__(self):
        self._lock.acquire()
        self._conn = get_db()
        return self._conn
    
    def __exit__(self, *args):
        self._conn.close()
        self._lock.release()
```

### In-Memory State

Most simulation state is held in memory for performance:

| State | Type | Max Size | Purpose |
|-------|------|----------|---------|
| Event log | `deque` | 500 | Recent events |
| Exception log | `deque` | 2000 | Extended exception history |
| KPI samples | `deque` | 7200 | Rolling KPI snapshots |
| Reservation table | `dict` | Unlimited | Space-time node reservations |
| Fleet state | `dict` | Fleet size | All AGV objects |
| Task state | `dict` | Unlimited | All task objects |

---

## 18. Middleware

### CORS Middleware

```python
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # Configurable via CORS_ORIGINS env
    allow_methods=["*"],
    allow_headers=["*"],
    allow_credentials=False,  # Bearer token auth, not cookies
)
```

### Auth Middleware

```python
@app.middleware("http")
async def require_auth_middleware(request: Request, call_next):
    # Skip public paths
    if request.url.path in PUBLIC_PATHS:
        return await call_next(request)
    
    # Check Authorization header
    auth_header = request.headers.get("Authorization", "")
    if not auth_header.startswith("Bearer "):
        return JSONResponse({"error": "Unauthorized"}, 401)
    
    token = auth_header[7:]
    user = verify_token(token)
    if not user:
        return JSONResponse({"error": "Invalid token"}, 401)
    
    request.state.auth_user = user
    return await call_next(request)
```

### Public Paths

```python
PUBLIC_PATHS = {
    "/", "/api/auth/status", "/api/auth/login",
    "/api/health", "/docs", "/redoc", "/openapi.json"
}
```

### Login Rate Limiter

Implemented inline in the login handler (not middleware):

```python
@app.post("/api/auth/login")
async def login(body: LoginRequest):
    ip = request.client.host
    if not check_rate_limit(ip):
        return JSONResponse({"error": "Too many attempts"}, 429)
    
    # ... authentication logic
```

---

## 19. Deployment & Infrastructure

### Docker Multi-Stage Build

```dockerfile
# Stage 1: Build frontend
FROM node:20 AS frontend-build
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Production
FROM python:3.12-slim

# Install SWI-Prolog
RUN apt-get update && apt-get install -y swi-prolog

# Install Python dependencies
WORKDIR /app
COPY backend/requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# Copy application
COPY backend/ ./
COPY --from=frontend-build /app/frontend/dist ./frontend/dist

# Expose port
EXPOSE 8000

# Start server
CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]
```

### Railway Deployment

```json
{
  "$schema": "https://railway.app/railway.schema.json",
  "build": {
    "builder": "DOCKERFILE",
    "dockerfilePath": "Dockerfile"
  },
  "deploy": {
    "startCommand": "uvicorn main:app --host 0.0.0.0 --port $PORT",
    "healthcheckPath": "/api/health",
    "restartPolicyType": "ON_FAILURE",
    "restartPolicyMaxRetries": 3
  }
}
```

### SPA Fallback

```python
@app.get("/{full_path:path}")
async def serve_spa(full_path: str):
    """Serve built React app with client-side routing support."""
    file = STATIC_DIR / full_path
    if file.is_file() and file.is_relative_to(STATIC_DIR):
        return FileResponse(file)
    return FileResponse(STATIC_DIR / "index.html")
```

### Security

- Path traversal prevention via `is_relative_to()` check
- Static files only served from `frontend/dist`
- No directory listing

---

## 20. Configuration Management

### Environment Variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `AUTH_REQUIRED` | `false` | Enable authentication |
| `AUTH_ADMIN_USER` | `admin` | Admin username |
| `AUTH_ADMIN_PASSWORD` | `admin` | Admin password (must change in prod) |
| `AUTH_SECRET` | `change-me` | Token signing secret (must change in prod) |
| `GROQ_API_KEY` | — | Groq API key |
| `GEMINI_API_KEY` | — | Google Gemini API key |
| `OPENROUTER_API_KEY` | — | OpenRouter API key |
| `OPENAI_API_KEY` | — | OpenAI API key |
| `AI_API_KEY` | — | Generic AI API key |
| `AI_BASE_URL` | — | Custom AI endpoint URL |
| `AI_MODEL` | — | Custom AI model name |
| `CORS_ORIGINS` | `*` | Allowed CORS origins |
| `PORT` | `8000` | Server port |

### Loading

```python
from dotenv import load_dotenv
load_dotenv()  # Loads backend/.env
```

### No Config Files

All configuration is via environment variables or hardcoded defaults. This follows Twelve-Factor App methodology and simplifies deployment across environments.

---

## 21. Academic Relevance & Design Decisions

### Computer Science Concepts

1. **Graph Theory**: A* and Dijkstra pathfinding algorithms with space-time reservations
2. **Logic Programming**: Prolog for declarative dispatch rules with explainability
3. **Real-Time Systems**: 10 Hz simulation loop with deterministic timing
4. **Conservation Invariants**: Container ledger ensures no items are lost or duplicated
5. **Rate Limiting**: Sliding window algorithm for brute-force protection
6. **Hash Functions**: PBKDF2 for password hashing, HMAC for token signing
7. **Concurrency**: asyncio for non-blocking I/O, threading.Lock for SQLite
8. **Software Architecture**: Clean separation of concerns across modules

### Design Decisions

| Decision | Rationale |
|----------|-----------|
| FastAPI over Flask | Native async support, automatic OpenAPI docs, Pydantic validation |
| SQLite over PostgreSQL | Zero-config, file-based, sufficient for single-service deployment |
| Custom JWT over PyJWT | No external dependency, sufficient for single-admin system |
| Prolog over Python rules | Declarative, explainable, academically interesting |
| In-memory simulation | 10 Hz updates require sub-100ms latency |
| No ORM | Only 2 tables, simple queries, minimal dependencies |

### Scalability Considerations

- **Current**: Handles ~50 AGVs at 10 Hz comfortably
- **Bottleneck**: Python GIL limits true parallelism
- **Improvement**: Could use multiprocessing for simulation, or rewrite critical path in Rust/C
- **Database**: SQLite sufficient for scenarios; would need PostgreSQL for production fleet data

### Academic Value

This system demonstrates integration of:
- **Classical AI**: A*, Dijkstra, rule-based systems
- **Modern AI**: LLM tool-calling for natural language interfaces
- **Logic Programming**: Prolog for explainable dispatch
- **Real-Time Systems**: Deterministic simulation with 10 Hz updates
- **Software Engineering**: Clean architecture, testing, documentation

---

*Last updated: September 2026*
*HarborFlow v0.1.0*
