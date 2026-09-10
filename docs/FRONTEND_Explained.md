# HarborFlow Frontend — Comprehensive Documentation

---

## Table of Contents

- [[#1. System Overview]]
- [[#2. Tech Stack & Dependencies]]
- [[#3. Project Architecture]]
- [[#4. State Management (Zustand)]]
- [[#5. Real-Time Communication (WebSocket)]]
- [[#6. 3D Visualization (Three.js)]]
- [[#7. Dashboard View]]
- [[#8. Fleet Management View]]
- [[#9. Task Management View]]
- [[#10. Yard / Operations View (2D Map)]]
- [[#11. Analytics View]]
- [[#12. Simulation / Scenario Builder]]
- [[#13. Prolog Dispatch KB Viewer]]
- [[#14. AI Chat Assistant]]
- [[#15. Authentication System]]
- [[#16. Settings & Theming]]
- [[#17. UI Component Library]]
- [[#18. Styling System (Tailwind v4)]]
- [[#19. API Layer]]
- [[#20. Helper Utilities]]
- [[#21. Performance Optimizations]]
- [[#22. Deployment & Build]]
- [[#23. Academic Relevance & Design Decisions]]

---

## 1. System Overview

HarborFlow is a **real-time AGV (Automated Guided Vehicle) fleet management dashboard** for port/harbor operations. The frontend is a **single-page application (SPA)** built with React that provides:

- Live 3D visualization of a port facility with moving AGVs and cranes
- Real-time KPI monitoring via WebSocket at 10 Hz
- Task creation, assignment, and tracking
- Fleet management with individual AGV control
- What-if scenario planning and comparison
- AI-powered operational assistant
- Declarative Prolog-based dispatch reasoning viewer
- Analytics and throughput reporting
- Printable shift reports

The frontend communicates with a FastAPI backend via REST endpoints and a persistent WebSocket connection for live state updates.

---

## 2. Tech Stack & Dependencies

### Core Dependencies

| Package | Version | Purpose | Why Chosen |
|---------|---------|---------|------------|
| **React** | 19.2.7 | UI framework | Component-based architecture, hooks for state/effects, concurrent rendering capabilities, massive ecosystem |
| **React DOM** | 19.2.7 | DOM renderer | Standard React DOM binding for browser rendering |
| **Zustand** | 5.0.14 | State management | Extremely lightweight (~1KB), no boilerplate, selector-based subscriptions prevent unnecessary re-renders, works seamlessly with React 19 |
| **Three.js** | 0.185.1 | 3D rendering | Industry-standard WebGL library for the port facility 3D visualization, supports post-processing (bloom), shaders, and camera controls |
| **Framer Motion** | 12.43.0 | Animations | Declarative animation API, page transitions, layout animations, reduced-motion support built-in |
| **Lucide React** | 1.25.0 | Icons | Consistent, tree-shakeable icon set with 1000+ icons, SVG-based, lightweight |

### Dev Dependencies

| Package | Version | Purpose | Why Chosen |
|---------|---------|---------|------------|
| **Vite** | 8.1.1 | Build tool / dev server | Sub-second HMR, optimized production builds with Rollup, native ES module support, zero-config for React |
| **TypeScript** | 6.0.2 | Type safety | Catch errors at compile time, better IDE support, self-documenting code via interfaces |
| **Tailwind CSS** | 4.3.3 | Utility-first CSS | Rapid UI development, consistent design system, CSS custom properties for theming, small production bundle |
| **@tailwindcss/vite** | 4.3.3 | Tailwind Vite integration | Native Tailwind v4 V plugin, no PostCSS config needed |
| **OxLint** | 1.71.0 | Linter | Rust-based, 50-100x faster than ESLint, catches common bugs and style issues |
| **@types/three** | 0.185.1 | Three.js types | TypeScript type definitions for Three.js API |

### Why Not Other Frameworks?

- **Vue/Svelte**: React was chosen for its larger ecosystem and team familiarity
- **Next.js**: Not needed — this is a pure SPA with no SSR/SSG requirements; Vite provides a simpler setup
- **Redux/Zustand**: Zustand was chosen over Redux for its minimal boilerplate and built-in selector subscriptions that prevent the "re-render everything" problem at 10 Hz update rates

---

## 3. Project Architecture

### File Structure

```
frontend/
├── index.html                    # HTML entry point
├── package.json                  # Dependencies and scripts
├── vite.config.ts                # Vite configuration with React plugin
├── tsconfig.json                 # TypeScript configuration
├── .oxlintrc.json                # OxLint configuration
├── src/
│   ├── main.tsx                  # React DOM root mount
│   ├── App.tsx                   # Root component, view routing, auth boot
│   ├── index.css                 # Global styles, Tailwind, color schemes
│   ├── types/
│   │   └── index.ts              # All TypeScript interfaces (353 lines)
│   ├── stores/
│   │   ├── useStore.ts           # Main Zustand store (app state)
│   │   └── useAuth.ts            # Authentication Zustand store
│   ├── api/
│   │   ├── request.ts            # Generic API request helper with auth
│   │   ├── auth.ts               # Auth API calls
│   │   ├── sim.ts                # Simulation/fleet/graph API calls
│   │   └── planner.ts            # Scenario planner API calls
│   ├── hooks/
│   │   ├── useWebSocket.ts       # WebSocket connection + state sync
│   │   ├── useFleetState.ts      # AGV motion derivation for 3D scene
│   │   └── usePanZoom.ts         # Shared pan/zoom controller
│   ├── helpers/
│   │   ├── alerts.ts             # Alert filtering utilities
│   │   ├── time.ts               # Time formatting (UTC, sim clock)
│   │   ├── fleet.ts              # Fleet filtering (agvsOnly, cranesOnly)
│   │   ├── battery.ts            # Battery color, threshold, charging state
│   │   ├── events.ts             # Event target view resolution
│   │   ├── yard.ts               # Yard geometry, AGV colors by status
│   │   └── scheme.ts             # Color scheme switching (6 schemes)
│   ├── components/
│   │   ├── ui/
│   │   │   ├── ui.tsx            # Reusable primitives (Card, Badge, etc.)
│   │   │   └── Toasts.tsx        # Toast notification system
│   │   ├── layout/
│   │   │   └── TopNav.tsx        # Navigation bar with clock, search, dark mode
│   │   ├── dashboard/
│   │   │   ├── DashboardView.tsx  # Main dashboard page
│   │   │   ├── HeroScene.tsx      # 3D scene wrapper with controls
│   │   │   ├── yardScene.ts       # Three.js port facility scene
│   │   │   └── charts.tsx         # Donut, AreaChart, Bars chart components
│   │   ├── Fleet/
│   │   │   └── FleetView.tsx      # Fleet management page
│   │   ├── Tasks/
│   │   │   ├── TasksView.tsx      # Task management page
│   │   │   └── PrologReasoningCard.tsx  # Dispatch reasoning display
│   │   ├── Yard/
│   │   │   └── YardView.tsx       # Operations/yard page
│   │   ├── Map/
│   │   │   ├── PortMap.tsx        # 2D SVG port map
│   │   │   └── PanZoomControls.tsx # Pan/zoom UI controls
│   │   ├── Analytics/
│   │   │   └── AnalyticsView.tsx  # Analytics page
│   │   ├── Simulation/
│   │   │   └── SimulationView.tsx # Scenario builder page
│   │   ├── Prolog/
│   │   │   └── PrologView.tsx     # Prolog KB viewer page
│   │   ├── AI/
│   │   │   └── AIChat.tsx         # AI chat assistant panel
│   │   ├── Settings/
│   │   │   └── SettingsView.tsx   # Settings page
│   │   └── auth/
│   │       ├── LoginView.tsx      # Login page
│   │       ├── LoginScene.tsx     # 3D login background
│   │       └── LoginBackdrop.tsx  # Login backdrop component
```

### Entry Point Flow

1. `index.html` loads `src/main.tsx`
2. `main.tsx` renders `<App />` into `#root`
3. `App.tsx` checks auth status, shows either `LoginView` or `AppShell`
4. `AppShell` initializes WebSocket, renders `TopNav` + current view + `AIChat` + `Toasts`

### View Routing (No Router Library)

Instead of React Router, HarborFlow uses a **manual view-switching pattern** via Zustand:

```typescript
// App.tsx
const VIEW_COMPONENTS: Record<ViewType, React.ComponentType> = {
  dashboard: DashboardView,
  fleet: FleetView,
  tasks: TasksView,
  prolog: PrologView,
  yard: YardView,
  analytics: AnalyticsView,
  simulation: SimulationView,
  settings: SettingsView,
};

const view = useStore((s) => s.view);
const View = VIEW_COMPONENTS[view];
```

**Why no router?** The app is a single real-time dashboard — there are no URL-routable pages, no deep linking requirements, and no browser history navigation needed. View switching is instant (no network requests), making a router unnecessary overhead.

---

## 4. State Management (Zustand)

### Why Zustand?

Zustand was chosen over Redux, MobX, and React Context for several critical reasons:

1. **Selector Subscriptions**: At 10 Hz WebSocket updates, re-rendering the entire component tree would be catastrophic. Zustand's `useStore((s) => s.field)` pattern only re-renders components when their specific slice changes.

2. **No Provider Overhead**: Unlike Redux (Provider + connect) or Context (Provider wrapper), Zustand stores are plain hooks — no wrapper components needed.

3. **Minimal Boilerplate**: A complete store with actions is ~60 lines vs ~200+ lines for equivalent Redux Toolkit setup.

4. **Server-Side State Access**: `useStore.getState()` allows reading state outside React (e.g., in WebSocket handlers, API callbacks).

### Main Store (`useStore.ts`)

The main store holds all application state:

```typescript
interface AppState {
  // Graph & Fleet
  graph: GraphData;           // Port topology (nodes + edges)
  fleet: AGV[];               // All AGVs and cranes
  events: LogEvent[];         // Event log
  
  // Selection
  selectedAgvId: string | null;
  selectedCraneId: string | null;
  
  // Tasks
  tasks: TasksData;           // pending, active, completed
  
  // AI Chat
  aiChatOpen: boolean;
  aiUnread: number;
  aiChatMessages: { role: string; content: string }[];
  
  // Simulation
  kpis: LiveKpis | null;
  simTime: number;
  simSpeed: number;
  engineVersion: string;
  activeSpec: ScenarioSpec | null;
  
  // Containers
  containerCounts: Record<string, number>;
  inventory: Record<string, number>;
  containerFlow: Record<string, number>;
  containerState: ContainerState | null;
  
  // UI State
  view: ViewType;
  dark: boolean;
  searchQuery: string;
  startNode: string;
  endNode: string;
  toasts: Toast[];
  
  // Settings
  batteryThreshold: number;
}
```

### Auth Store (`useAuth.ts`)

Separate store for authentication state, persisted to localStorage/sessionStorage:

```typescript
interface AuthState {
  token: string | null;
  user: string | null;
  role: string | null;
  authRequired: boolean | null;
  booting: boolean;
  hydrate: () => void;
  setAuthRequired: (v: boolean) => void;
  setBooting: (v: boolean) => void;
  logout: () => void;
}
```

### Selector Pattern (Critical for Performance)

```typescript
// BAD — re-renders on EVERY store change (10 Hz = 10 re-renders/sec)
const { fleet, graph, tasks } = useStore();

// GOOD — only re-renders when 'fleet' changes
const fleet = useStore((s) => s.fleet);

// GOOD — derived state with useMemo
const agvCount = useStore((s) => s.fleet.filter(a => !a.is_crane).length);
```

This pattern is used throughout the app to prevent the 10 Hz WebSocket broadcasts from causing excessive re-renders.

---

## 5. Real-Time Communication (WebSocket)

### Architecture

The frontend maintains a **persistent WebSocket connection** to the backend that receives state updates at **10 Hz** (every 100ms).

### `useWebSocket` Hook

Located in `src/hooks/useWebSocket.ts`, this hook:

1. **Initial Load**: Fetches full state via REST on mount (`getGraph`, `getFleet`, `getEvents`, `getTasks`, `getSimState`)
2. **WebSocket Connection**: Connects to `ws://host/ws` (or `wss://` for HTTPS)
3. **Message Handling**: Processes `initial_state` and `state_update` messages
4. **Auto-Reconnect**: Reconnects after 2 seconds on disconnect
5. **Auth Token**: Passes JWT token in query parameter for WebSocket authentication
6. **Stale Socket Cleanup**: Prevents old sockets from re-arming reconnect timers

### Message Protocol

**Server → Client Messages:**

```json
{
  "type": "initial_state",
  "graph": { "nodes": [...], "edges": [...] },
  "fleet": { "agvs": [...], "battery_threshold": 20 },
  "events": [...],
  "tasks": { "pending": [...], "active": [...], "completed": [...] },
  "kpis": { "sim_time": 123.4, "tasks_completed": 5, ... },
  "sim_time": 123.4,
  "spec": { ... }
}
```

```json
{
  "type": "state_update",
  "fleet": { "agvs": [...] },
  "events": [...],
  "tasks": { "pending": [...], "active": [...] },
  "kpis": { ... },
  "sim_time": 124.5
}
```

**Client → Server Messages:**

```json
{ "type": "ping" }
// Response: { "type": "pong" }
```

### Optimization Strategies

1. **Graph Deduplication**: Graph data is only sent when congestion levels change (signature-based comparison), not every tick
2. **Completed Task Optimization**: Completed task list is only sent when the count changes, not every tick
3. **Spec Deduplication**: Active spec is only sent when it changes

### Connection Lifecycle

```
App Mount → loadInitialState() → REST API calls → connect() → WebSocket
                                    ↓
                    ws.onmessage → update Zustand store → React re-renders
                                    ↓
                    ws.onclose → setTimeout(2000) → connect() (reconnect)
```

---

## 6. 3D Visualization (Three.js)

### HeroScene (Dashboard)

The dashboard features a **full-screen 3D port facility visualization** built with Three.js.

**File**: `src/components/dashboard/yardScene.ts`

#### Scene Components

1. **Block Racks** (A-F): Storage blocks represented as 3D box geometries with container stacks
2. **Quay Cranes** (QC-1 to QC-3): Tall crane structures at the quay side
3. **AGV Vehicles**: Small colored boxes that move along paths in real-time
4. **Water Plane**: Animated water surface with shader-based waves
5. **Sky Dome**: Gradient sky with ambient lighting
6. **Lighting**: Directional sun + ambient light + hemisphere light for realistic shadows

#### Post-Processing

- **Bloom Effect**: Glowing effect on bright objects (AGVs, highlights)
- **Tone Mapping**: HDR-like color grading for cinematic look

#### Camera Controls

- **Orbit Controls**: Mouse drag to rotate, scroll to zoom, right-drag to pan
- **Auto-Rotate**: Optional automatic camera rotation
- **Facility Tour**: Automated camera path through the facility (press `G`)
- **Follow Mode**: Camera tracks a selected AGV (press `F`)
- **Reset View**: Return to default camera position

#### Keyboard Shortcuts

| Key | Action |
|-----|--------|
| `L` | Toggle node labels |
| `R` | Toggle route lines |
| `T` | Toggle motion trails |
| `F` | Toggle follow selected AGV |
| `G` | Toggle facility tour |
| `Escape` | Exit all camera modes |

#### AGV Rendering

AGVs are rendered as colored boxes with:
- **Color by Status**: Green (idle), Blue (en route), Amber (charging), Red (disabled), Gray (maintenance)
- **Selection Highlight**: Bright outline when selected
- **Motion Trails**: Fading path history behind moving AGVs
- **Route Lines**: Planned path visualization

### Login Background

The login page features an **animated water shader** backdrop:

**File**: `src/components/auth/loginBackground.ts`

- GLSL fragment shader rendering procedural water waves
- Animated UV distortion for wave movement
- Gradient color blending (deep blue to teal)
- Creates an immersive maritime atmosphere

### Why Three.js?

1. **Performance**: WebGL hardware-accelerated rendering handles 60 FPS with dozens of moving objects
2. **Ecosystem**: Largest 3D web library, extensive documentation and community
3. **Post-Processing**: Built-in bloom, tone mapping, and other effects
4. **Camera Controls**: OrbitControls provides orbit, zoom, and pan out of the box
5. **Shader Support**: Custom GLSL shaders for water and special effects

---

## 7. Dashboard View

The dashboard is the **primary landing page** providing an at-a-glance overview of port operations.

### Hero Section (Full-Screen 3D)

- **Height**: `100dvh` (full viewport)
- **Content**: 3D port facility scene with real-time AGV movement
- **Overlays**: Floating KPI HUD strip, AGV selection chip

### Floating KPI HUD

A collapsible glass-morphism strip showing key metrics:

| Metric | Description |
|--------|-------------|
| Active | Number of active AGVs / total fleet size |
| Util | Fleet utilization percentage |

- **Collapsible**: Can be hidden to see more of the 3D scene
- **Animated**: Smooth expand/collapse with Framer Motion

### Container Workload Card

Displays port container operations:

- **Area Occupancy**: QC, Blocks, Yard, Gate container counts
- **Import/Export Flow**: Handled, picked up, dropped off, in transit, exited
- **Per-Block Stock**: Container count for each storage block (A-F)
- **Directed Lanes**: QC→Block, Block→Gate, Gate→Block, Block→QC, Yard flows
- **Schedule Health**: ETC to clear pending queue (on-track/at-risk/behind)
- **Print Button**: Generates printable operations report

### Shift Report (Printable)

A print-optimized sheet that includes:

- **Task Fulfillment**: Total, pending, active, completed, completion rate, avg duration
- **Container Ledger**: In port, in transit, outbound, picked/dropped, entered/exited
- **Stock by Area**: QC, Block, Yard, Gate distribution
- **Directed Moves**: All throughput routes with counts

**Print Mechanism**: Uses `@media print` CSS to hide the app and show only the report sheet. Triggers via `window.print()` with a 60ms delay to ensure styles are committed.

### Charging Stations Card

- **Occupancy**: X/Y stations occupied
- **Per-Station Status**: Each station shows busy/free with color coding
- **Progress Bar**: Visual occupancy ratio

### Event Stream Card

- **Live Feed**: Real-time event display with green "live" indicator
- **Event Grouping**: Similar events within 60s are grouped to reduce noise
- **Severity Indicators**: Color-coded dots (red=critical, amber=warning, blue=info)
- **Expandable Groups**: Click to see individual events in a group
- **Click-to-Focus**: Clicking an event navigates to the relevant view (e.g., AGV event → Fleet view)

### Skeleton Loading

Before the first WebSocket push arrives, the dashboard shows **skeleton placeholders** that match the layout of real cards, preventing layout shift.

---

## 8. Fleet Management View

The fleet view provides **individual vehicle management** for AGVs and cranes.

### Layout

Three-panel layout:
1. **AGV List** (left): Scrollable list of all AGVs
2. **Crane List** (right): Scrollable list of all cranes
3. **Detail Panel** (bottom): Shows details of selected vehicle

### AGV List Features

- **Sorted by ID**: AGVs displayed in numerical order
- **Status Badges**: Color-coded status (en_route, charging, idle, disabled, maintenance)
- **Search Filter**: Global search filters by ID, node, status, or destination
- **Selection**: Click to select, click again to deselect
- **Keyboard Accessible**: Full keyboard navigation with Enter/Space support

### Crane List Features

- **Towing Status**: Shows if crane is towing a disabled AGV
- **Rescue Status**: Shows if crane is en route to rescue
- **Search Filter**: Same global search as AGV list

### Detail Panel

When a vehicle is selected, the detail panel shows:

**For AGVs:**
- Battery level with color-coded progress bar
- Current speed (m/s)
- Current location node
- Destination node
- Full route display (up to 10 hops shown, "+N more" for longer routes)
- **Replan Route** button: Triggers backend route recalculation
- **Send to Charge** button: Forces AGV to nearest charging station

**For Cranes:**
- Status (idle, en_route, towing)
- Current location
- Destination
- Role (always "Rescue crane")
- **Dispatch** button: Opens modal to select AGV for rescue

### Crane Dispatch Modal

- **Target Selection**: List of all AGVs with battery bars
- **Rescuable Highlighting**: AGVs needing rescue are highlighted in red
- **Search**: Filter AGVs by ID or node
- **Battery Display**: Color-coded battery percentage for each target

### API Integration

| Action | Endpoint | Method |
|--------|----------|--------|
| Replan | `/api/agv/{id}/replan` | POST |
| Force Charge | `/api/agv/{id}/replan` | POST (with `force_charge: true`) |
| Dispatch Crane | `/api/crane/{id}/rescue` | POST |

---

## 9. Task Management View

The task view provides **complete task lifecycle management**.

### Summary Stats Row

Four stat cards at the top:
- **Pending**: Number of tasks in queue
- **Active**: Currently executing tasks
- **Completed**: Finished tasks
- **Ready AGVs**: Idle AGVs with sufficient battery for dispatch

### Create Task Form

- **Pickup Node**: Dropdown of valid pickup locations (QC-1, QC-2, QC-3, Gate, Yard, block entries)
- **Dropoff Node**: Dropdown of valid dropoff locations
- **Priority**: low, normal, high, emergency
- **Assign to AGV** (optional): Dropdown of assignable AGVs (idle + battery > threshold)
- **Validation**: Prevents same pickup/dropoff, requires both selections

### Pending Queue

- **Priority Sorting**: Emergency > High > Normal > Low
- **Time Display**: "just now", "30s ago", "5m ago"
- **Manual Assignment**: Expand any pending task to assign a specific AGV
- **Route Display**: Shows pickup → dropoff path

### Active Tasks

- **Assigned AGV**: Shows which AGV is executing
- **Status**: Current status badge
- **Route**: Pickup → dropoff visualization

### Recent Completions

- **Completion Time**: When the task finished
- **Assigned AGV**: Which AGV completed it
- **Route**: The completed pickup → dropoff path
- **Green Styling**: Completed tasks have green borders/backgrounds

### Assignable AGV Logic

The frontend filters AGVs to only show those the backend will accept:

```typescript
const assignableAgvs = agvsOnly(fleet).filter(
  (a) => a.status === "idle" && a.battery > batteryThreshold
);
```

This prevents users from selecting AGVs that would fail assignment with "No path found".

---

## 10. Yard / Operations View (2D Map)

### PortMap Component

A **2D SVG-based port map** showing the port topology:

**File**: `src/components/Map/PortMap.tsx`

#### Features

- **Node Rendering**: SVG circles for each graph node, colored by zone/type
- **Edge Rendering**: SVG lines for each graph edge, thickness/color based on congestion
- **AGV Markers**: Real-time AGV positions with status-based coloring
- **Crane Markers**: Crane positions with special icons
- **Container Counts**: Per-node container stock displayed as labels
- **Interactive**: Click nodes/AGVs for details

### PanZoomControls

- **Zoom In/Out**: Buttons for incremental zoom
- **Fit View**: Reset to show entire port
- **Pan**: Mouse drag to pan the view
- **Scroll Zoom**: Mouse wheel to zoom in/out

### Why 2D Map?

The 2D map complements the 3D hero scene:
- **Lightweight**: No WebGL required, works on any device
- **Precise**: Better for exact node/edge inspection
- **Overlay-Friendly**: Easier to add labels, counts, and tooltips
- **Accessible**: Works with screen readers (unlike WebGL)

---

## 11. Analytics View

The analytics view provides **operational metrics and visualizations**.

### Fleet Status Card

- **Donut Chart**: Visual breakdown of AGV statuses (en route, charging, idle, maintenance, disabled)
- **Legend**: Color-coded rows with counts for each status

### Battery Distribution Card

- **Bar Chart**: Histogram of battery levels in 20% buckets (0-20, 20-40, 40-60, 60-80, 80-100)
- **Purpose**: Quickly identify if fleet needs charging

### Lane Congestion Card

- **Progress Bars**: Visual congestion levels for Main road, Secondary road, Quay corridors
- **Relative Scaling**: Bars scaled to busiest corridor (not fixed maximum)
- **Purpose**: Identify traffic bottlenecks in the port

### Operating Economics Card

- **Fleet Cost**: Cumulative hourly cost of all AGVs
- **Energy Cost**: Cumulative battery charging cost
- **Cost per Move**: Efficiency metric (cost / completed tasks)

### Throughput Card (Full Width)

- **Area Chart**: Task completions over simulation time
- **Adaptive Bucketing**: Time buckets adjust to simulation duration (5m, 15m, 1h, etc.)
- **Sparse Labels**: X-axis shows start, midpoint, now (not every tick)
- **Purpose**: Visualize work rate and identify slowdowns

### Chart Components

Located in `src/components/dashboard/charts.tsx`:

- **Donut**: SVG-based donut chart with center label
- **AreaChart**: SVG area chart with gradient fill and sparse axes
- **Bars**: SVG bar chart for histograms

All charts are **pure SVG** (no charting library), keeping the bundle small and allowing full styling control.

---

## 12. Simulation / Scenario Builder

The simulation view allows **real-time reconfiguration** of the running simulation.

### AGV Fleet Card

| Parameter | Range | Default | Description |
|-----------|-------|---------|-------------|
| AGVs | 6-100 | 12 | Number of AGVs in fleet |
| Cranes | 1-50 | 2 | Number of rescue cranes |
| Speed (m/s) | 0.5-8 | 2.0 | AGV movement speed |
| Battery Threshold (%) | 0-100 | 20 | Low battery return threshold |

### Battery & Charge Card

| Parameter | Range | Default | Description |
|-----------|-------|---------|-------------|
| Charge Rate (%/s) | 0.1-50 | 8.0 | Battery charging speed |
| Drain Rate (%/s) | 0.01-5 | 0.25 | Battery drain during movement |
| Task Mode | arrival/list | arrival | Continuous or fixed task list |
| Reservation (s) | 0-60 | 6.0 | Space-time reservation margin |

### Assignment Card

| Parameter | Options | Default | Description |
|-----------|---------|---------|-------------|
| Algorithm | A*/Dijkstra | astar | Pathfinding algorithm |
| Assignment Policy | first_idle/nearest/highest_battery/round_robin/prolog | prolog | Task-to-AGV assignment |
| Task Count | 1-500 | 12 | Tasks to generate (list mode) |

### Container Stock (Expandable)

Per-node container stock configuration:
- **QC-1, QC-2, QC-3**: Quay crane containers (default: 24 each)
- **Gate**: Gate containers (default: 18)
- **a-entry through f-entry**: Block entry containers (default: 10 each)
- **Yard**: Yard containers (default: 14)

### Apply & Reset

- **Apply Scenario**: Sends full spec to `POST /api/sim/configure`, rebuilds live simulation
- **Restore Defaults**: Double-click to confirm reset to default values

### Speed Control

Simulation speed multiplier: 1x, 5x, 10x — sent via `PUT /api/settings`.

---

## 13. Prolog Dispatch KB Viewer

The Prolog view provides **transparency into the AI dispatch system**.

### Live Trace Card

**File**: `src/components/Tasks/PrologReasoningCard.tsx`

Displays the most recent Prolog dispatch round:
- **Decisions**: Task → AGV assignments with cost and reasoning
- **Why Each AGV Won**: `nearest`, `tie_break_battery`, `congestion_avoided`, `only_candidate`
- **Candidates**: All AGVs considered for each task
- **Rejected**: AGVs that didn't qualify (with rejection reason)
- **Elapsed Time**: How long the Prolog computation took
- **Outcome**: dispatched, no_idle_agv, or error

### Knowledge Base Panel

Read-only view of the Prolog rules:

- **Rule Documentation**: Each rule has a plain-language explanation
- **Expandable**: Click to read full explanation
- **Rules Displayed**: `eligible/1`, `cost/3`, `best_agv/3`, `win_reason/3`

### Academic Significance

This viewer demonstrates **explainable AI** — every dispatch decision carries a grounded rule chain that can be inspected and understood, unlike black-box ML approaches.

---

## 14. AI Chat Assistant

A **draggable floating chat panel** powered by LLM tool-calling.

### Features

- **Draggable**: Can be repositioned anywhere on screen (pointer events for mouse + touch)
- **Health Checks**: Polls `/api/ai/health` every 15 seconds to show provider status
- **Suggestion Chips**: Pre-built queries ("Fleet status", "Any congested lanes?", etc.)
- **Typing Indicator**: Animated dots while waiting for response
- **Clear Chat**: Double-click to confirm clearing conversation history
- **Keyboard**: Enter to send, Shift+Enter for newline, Escape to close
- **Unread Badge**: Shows count when new messages arrive while panel is closed

### AI Capabilities

The backend AI assistant can:
- Query fleet status and KPIs
- Check battery levels and charging status
- Detect anomalies (low battery, stuck AGVs, congestion)
- Search event logs
- Retrieve scenario results
- Run what-if analyses

### Multi-Provider Support

The backend automatically detects and uses available AI providers:
1. Groq (fastest inference)
2. Google Gemini
3. OpenRouter
4. OpenAI
5. Local OpenAI-compatible endpoints (LM Studio, Ollama)

### Message Flow

```
User Input → POST /api/ai/chat → Backend LLM + Tool Execution → Reply
                                    ↓
                    Tools: get_kpis, get_fleet_status, get_anomalies,
                           search_events, get_scenario_result, run_what_if
```

---

## 15. Authentication System

### Boot Sequence

1. Show `BootSplash` (spinning loader + "HarborFlow" text)
2. Hydrate auth state from localStorage/sessionStorage
3. Probe `/api/auth/status` with 3 retries (5s timeout each, 1.5s backoff)
4. If auth required and no token → show `LoginView`
5. If token exists → validate via `GET /api/auth/me`
6. If valid → show `AppShell`
7. If invalid → clear token, show `LoginView`

### Login View

- **3D Background**: Animated water shader (GLSL) for immersive experience
- **Login Form**: Username/password fields
- **Error Handling**: Displays authentication errors
- **Auto-Redirect**: Successful login immediately shows dashboard

### Token Management

- **Storage**: localStorage (persistent) or sessionStorage (tab-only)
- **Auto-Logout**: 401 responses automatically clear token and show login
- **WebSocket Auth**: Token passed as query parameter on WS connection

### Security Notes

- Tokens expire after 8 hours (backend setting)
- Brute-force protection: 10 login attempts per IP per 5 minutes
- No client-side password hashing (handled by backend)

---

## 16. Settings & Theming

### Color Schemes

Six available color schemes, each with unique CSS custom properties:

| Scheme | Description | Primary Color |
|--------|-------------|---------------|
| **Classic Harbor** | Default deep navy/indigo theme | `#6d6ee8` |
| **macOS Glass** | Light, translucent glass-morphism | `#7c8cf8` |
| **Deep Harbor** | Dark teal/emerald theme | `#0a8f66` |
| **Dry Dock** | Light green maritime theme | `#2fbf8f` |
| **Production** | High-contrast industrial theme | `#6d6ee8` |
| **Logistics** | Minimal dark theme | `#0b0b0b` |

### Scheme Implementation

Each scheme defines CSS custom properties:

```css
[data-scheme="classic"] {
  --color-accent: #6d6ee8;
  --color-card: #ffffff;
  --color-canvas: #f8f9fc;
  --color-ink: #1a1d29;
  --blob-1: rgba(109, 110, 232, 0.08);
  /* ... */
}
```

### Dark Mode

- Toggle in TopNav (sun/moon icon)
- Toggles `dark` class on `<html>` element
- Persisted to Zustand store
- All components use Tailwind's `dark:` variant

### Scheme Switching

```typescript
// helpers/scheme.ts
export function setColorScheme(scheme: ColorScheme) {
  document.documentElement.setAttribute("data-scheme", scheme);
  localStorage.setItem("harborflow-scheme", scheme);
}
```

Switching is instant — no page reload needed because all colors are CSS custom properties.

---

## 17. UI Component Library

### Card

```tsx
<Card className="..." hover={true}>
  <CardLabel>Label</CardLabel>
  <CardTitle>Title</CardTitle>
  {children}
</Card>
```

- Glass-morphism effect with backdrop blur
- Optional hover state (lift + shadow)
- Consistent padding and border radius

### StatusBadge

```tsx
<StatusBadge label="en_route" tone="accent" />
```

Tones: `neutral`, `blue`, `accent`, `amber`, `red`, `green`, `dark`

### ProgressBar

```tsx
<ProgressBar value={75} barColor="#10b981" />
```

- Animated fill
- Customizable color
- Optional label

### CountUp

```tsx
<CountUp to={42} suffix="%" duration={0.6} />
```

Animated number counter with easing.

### GlowButton

```tsx
<GlowButton onClick={handler} disabled={false}>
  <Icon /> Button Text
</GlowButton>
```

Gradient background with glow effect on hover.

### PageHeader

```tsx
<PageHeader right={<StatusBadge label="..." />} />
```

Consistent page header with optional right-side content.

### Stat

```tsx
<Stat label="Active" value={12} tone="accent" icon={<Truck />} />
```

Compact stat card with icon, label, and value.

### Toasts

```tsx
const pushToast = useStore((s) => s.pushToast);
pushToast("Operation completed", "success");
```

- Auto-dismiss after 4 seconds
- Maximum 4 visible toasts
- Tones: info, success, error

---

## 18. Styling System (Tailwind v4)

### Why Tailwind CSS?

1. **Rapid Development**: Utility classes eliminate custom CSS files
2. **Consistent Design**: Predefined spacing, colors, typography scales
3. **Small Bundle**: Purged CSS in production (only used utilities)
4. **CSS Custom Properties**: Native support for dynamic theming
5. **Dark Mode**: Built-in `dark:` variant for theme switching

### Global Styles (`index.css`)

```css
@import "tailwindcss";

/* Custom color scheme variables */
[data-scheme="classic"] {
  --color-accent: #6d6ee8;
  /* ... */
}

/* Print styles for shift reports */
@media print {
  .print-sheet { display: block !important; }
  body > *:not(.print-sheet) { display: none !important; }
}
```

### Design Tokens

- **Ink Colors**: `text-ink`, `text-ink-soft`, `text-ink-faint`
- **Accent Colors**: `text-accent-strong`, `bg-accent-soft`, `bg-accent`
- **Line Colors**: `border-line`, `border-line/60`
- **Canvas**: `bg-canvas`
- **Card**: `bg-[var(--color-card)]`

### Reduced Motion Support

```typescript
export function prefersReducedMotion() {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
```

Animations are disabled when the user prefers reduced motion (accessibility).

---

## 19. API Layer

### Generic Request Helper (`request.ts`)

```typescript
export async function apiReq<T>(
  url: string,
  init?: RequestInit
): Promise<T> {
  const token = useAuth.getState().token;
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  
  const res = await fetch(url, { ...init, headers });
  
  if (res.status === 401) {
    useAuth.getState().logout(); // Auto-logout on expired token
    throw new Error("Unauthorized");
  }
  
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
```

### API Modules

| Module | Endpoints | Purpose |
|--------|-----------|---------|
| `auth.ts` | `/api/auth/*` | Login, logout, status, me |
| `sim.ts` | `/api/graph`, `/api/fleet`, `/api/tasks`, `/api/sim/*`, `/api/events`, `/api/settings` | Simulation data |
| `planner.ts` | `/api/scenarios/*` | What-if scenario operations |

### Error Handling

- **401 Unauthorized**: Auto-logout and redirect to login
- **Network Errors**: Toast notification with error message
- **Validation Errors**: Displayed inline in forms

---

## 20. Helper Utilities

### battery.ts

```typescript
batteryColor(percent: number): string  // Green → Amber → Red
isChargingOrRouting(agv: AGV): boolean  // Check charging state
DEFAULT_LOW_BATTERY_THRESHOLD: number   // Default: 20%
```

### time.ts

```typescript
formatUtc(ts: number): string          // "14:32:05"
formatSimClock(seconds: number): string // "1h23m"
```

### fleet.ts

```typescript
agvsOnly(fleet: AGV[]): AGV[]     // Filter out cranes
cranesOnly(fleet: AGV[]): AGV[]   // Filter to cranes only
activeCount(agvs: AGV[]): number  // Count en_route AGVs
```

### events.ts

```typescript
eventTargetView(event: LogEvent): ViewType | null  // Map event to view
focusEventTarget(event: LogEvent): void            // Navigate to event target
```

### yard.ts

```typescript
agvColor(status: string): string  // AGV color by status for 2D/3D
```

### scheme.ts

```typescript
getColorScheme(): ColorScheme
setColorScheme(scheme: ColorScheme): void
initColorScheme(): void  // Load from localStorage on startup
```

---

## 21. Performance Optimizations

### Selector Subscriptions

Every `useStore` call uses a selector to minimize re-renders:

```typescript
// Only re-renders when 'fleet' array reference changes
const fleet = useStore((s) => s.fleet);
```

### useMemo for Derived State

Expensive computations are memoized:

```typescript
const metrics = useMemo(() => {
  return {
    agvCount: fleetAgvs.length,
    active: activeCount(fleetAgvs),
    // ...
  };
}, [fleet, events, graph]); // Only recompute when dependencies change
```

### Graph Deduplication

The WebSocket handler only updates the graph when the signature changes:

```typescript
if (data.graph) setGraph(data.graph); // Backend only sends when changed
```

### AnimatePresence

Page transitions use Framer Motion's `AnimatePresence` for smooth crossfade:

```tsx
<AnimatePresence mode="wait" initial={false}>
  <motion.div key={view} initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
    <View />
  </motion.div>
</AnimatePresence>
```

### Reduced Motion

All animations respect `prefers-reduced-motion`:

```typescript
const reducedMotion = prefersReducedMotion();
// In motion props:
initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
```

---

## 22. Deployment & Build

### Build Command

```bash
npm run build  # tsc -b && vite build
```

### Production Build

- **Output**: `frontend/dist/`
- **Optimization**: Tree-shaking, code splitting, minification
- **Asset Hashing**: Cache-busting filenames

### Single-Service Deployment

The built frontend is served by the FastAPI backend:

```python
# backend/main.py
@app.get("/{full_path:path}")
async def serve_spa(full_path: str):
    file = STATIC_DIR / full_path
    if file.is_file() and file.is_relative_to(STATIC_DIR):
        return FileResponse(file)
    return FileResponse(STATIC_DIR / "index.html")  # SPA fallback
```

### Docker Multi-Stage Build

```dockerfile
# Stage 1: Build frontend
FROM node:20 AS frontend-build
WORKDIR /app/frontend
RUN npm ci && npm run build

# Stage 2: Production
FROM python:3.12
# Copy frontend build
COPY --from=frontend-build /app/frontend/dist /app/frontend/dist
# Install backend dependencies
RUN pip install -r requirements.txt
```

### Environment Variables (Frontend)

No environment variables are used in the frontend — all configuration is handled at build time or via the backend API.

---

## 23. Academic Relevance & Design Decisions

### Computer Science Concepts

1. **Graph Algorithms**: A* and Dijkstra pathfinding with space-time reservations
2. **Real-Time Systems**: 10 Hz WebSocket updates, deterministic simulation
3. **State Management**: Zustand selector subscriptions for performance
4. **3D Computer Graphics**: WebGL rendering, shaders, post-processing
5. **Human-Computer Interaction**: Dashboard design, accessibility, reduced motion
6. **Software Architecture**: SPA pattern, component-based design, separation of concerns

### Design Decisions

| Decision | Rationale |
|----------|-----------|
| No router | Single-page dashboard with no URL-routable pages |
| Zustand over Redux | Minimal boilerplate, better performance at 10 Hz |
| Three.js over Babylon.js | Larger ecosystem, more examples, better documentation |
| Tailwind over CSS Modules | Faster development, consistent design system |
| Vite over Webpack | 10-100x faster HMR, simpler configuration |
| SVG charts over D3/Chart.js | Full styling control, smaller bundle, no dependencies |

### Scalability Considerations

- **Current**: Handles ~50 AGVs comfortably at 10 Hz
- **Bottleneck**: WebSocket message size at high fleet counts
- **Improvement**: Could add message compression or reduce update frequency for large fleets

### Accessibility

- Keyboard navigation throughout
- ARIA labels on interactive elements
- Reduced motion support
- High contrast color schemes
- Screen reader compatible (2D map, text-based views)

---

*Last updated: September 2026*
*HarborFlow v0.1.0*
