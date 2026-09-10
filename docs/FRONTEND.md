# HarborFlow — Frontend

A single-page React application that provides a real-time dashboard for managing a fleet of Automated Guided Vehicles (AGVs) in a container terminal. The frontend receives live simulation state from the backend and renders it across multiple views: a 3D port scene, a 2D operational map, fleet management tables, task queues, an AI assistant, and a what-if scenario planner.

---

## Tech Stack

| Component | Technology | Version |
|---|---|---|
| Framework | React | 19 |
| Language | TypeScript | 6.0 |
| Build tool | Vite | 8.1 |
| Styling | Tailwind CSS | 4.3 |
| 3D rendering | Three.js | 0.185 |
| State management | Zustand | 5.0 |
| Animations | Framer Motion | 12.4 |
| Icons | lucide-react | 1.25 |
| Linter | oxlint | 1.71 |

**What's notable:** There is no React Router, no react-three-fiber, no Axios, no Redux, and no charting library. The 3D scene is managed imperatively via a hand-written `YardScene` class. Charts are custom SVG/CSS. Routing is handled entirely via Zustand state (no URL paths).

---

## How Each Technology Is Used & Why

### React 19

**What it is:** A component-based JavaScript library for building user interfaces with a unidirectional data flow and a virtual DOM.

**How HarborFlow uses it:** The entire UI is built from React components — `App.tsx` switches between 8 views (`DashboardView`, `FleetView`, `TasksView`, `YardView`, `AnalyticsView`, `SimulationView`, `PrologView`, `SettingsView`), each composed of reusable primitives (`Card`, `StatusBadge`, `GlowButton`, `Stat`) in `components/ui/ui.tsx`. React 19's concurrent rendering and automatic batching handle the 10 Hz WebSocket-driven state updates smoothly. Components use hooks (`useStore`, `useMemo`, `useEffect`) to subscribe to specific store slices and manage the Three.js scene lifecycle.

**Why chosen:** Component composition matches the dashboard's modular layout perfectly; hooks give first-class access to external systems (WebSocket, Three.js, localStorage); the huge ecosystem means battle-tested libraries (Zustand, Framer Motion, Three.js) are all React-friendly. React 19 adds compiler-memoized rendering under the hood, which helps at 10 Hz update rates.

**Alternatives considered:** Vue and Svelte (smaller ecosystems, less team familiarity), Next.js (SSR/SSG — unnecessary overhead for a pure real-time SPA).

### TypeScript 6.0

**What it is:** A strongly-typed superset of JavaScript that compiles to plain JS.

**How HarborFlow uses it:** Every source file is `.ts/.tsx`. The types in `frontend/src/types/index.ts` mirror the backend contract exactly (AGV and crane objects, `GraphData` nodes/edges, `LogEvent`, `TaskData`, KPI payloads, WebSocket messages). API responses are typed as generics (`apiReq<T>()`), so a backend field rename or missing field fails at compile time instead of crashing at runtime.

**Why chosen:** With ~35 REST endpoints and a WebSocket protocol delivering complex nested state 10 times a second, type safety prevents entire classes of runtime bugs. It also self-documents the data flow for anyone reading the code, and powers IDE autocomplete for tricky payloads.

**Alternatives considered:** Plain JavaScript (no compile-time safety), JSDoc annotations (partial, non-enforced).

### Vite 8.1

**What it is:** A modern frontend build tool and dev server built on native ES modules and Rollup.

**How HarborFlow uses it:** `vite.config.ts` wires up the React plugin (`@vitejs/plugin-react`) and the Tailwind v4 plugin (`@tailwindcss/vite`), and proxies `/api` and `/ws` to the local FastAPI backend during development so the frontend and backend run without CORS friction. `npm run build` runs `tsc -b && vite build`, producing a tree-shaken, minified production bundle in `dist/`.

**Why chosen:** Sub-second hot module replacement massively speeds up UI iteration; Vite 8 requires no config for modern React; build output is optimized (tree-shaking, asset hashing, code splitting) with zero PostCSS config needed for Tailwind v4.

**Alternatives considered:** Webpack (10-100x slower HMR, heavy config), Create React App (deprecated), Next.js (server-side — unneeded here).

### Tailwind CSS 4.3

**What it is:** A utility-first CSS framework. Tailwind v4 uses CSS-first configuration via `@theme` and the CLI/Vite plugin instead of a `tailwind.config.js`.

**How HarborFlow uses it:** `index.css` (~1,200 lines) imports Tailwind, declares six color schemes as CSS custom properties (`--color-accent`, `--color-ink`, `--color-card`, ...) under `data-scheme` attributes, and defines design tokens (`text-ink`, `bg-accent-soft`, `border-line`). All components style with utility classes; the dark mode toggle switches a `dark` class that re-maps tokens, and the 3D scene reads the same tokens to adjust material colors.

**Why chosen:** Utility classes make the ~40 components consistent without bespoke stylesheets; custom-property tokens enable instant, reload-free theme switching across 6 color schemes and light/dark modes; the production build purges unused utilities, keeping the bundle small.

**Alternatives considered:** CSS Modules (per-component CSS with duplicated tokens), styled-components (runtime CSS injection cost), MUI/Ant (heavy component systems that fight custom theming).

### Three.js 0.185

**What it is:** The de-facto JavaScript library for WebGL 3D rendering — scene graph, cameras, materials, shaders, post-processing, and controls.

**How HarborFlow uses it:** A hand-written imperative `YardScene` class (`src/components/dashboard/yardScene.ts`, ~4,200 lines) builds the entire port: box-geometry container blocks A–F, animated quay cranes, cargo ship + tugboat with a Gerstner-wave shader for the ocean, colored AGV markers with custom shaders for motion trails and dashed routes, charging-station beacons, and post-processing (UnrealBloomPass + custom film-grain/chromatic-aberration/vignette shader). `OrbitControls` provides free orbit; `HeroScene.tsx` adds follow mode, a guided cinematic tour, and auto-rotate. A second GLSL water shader powers the login screen background. The scene is driven each frame from the Zustand store via `useFleetState.ts` motion interpolation.

**Why chosen:** Industry-standard WebGL library with performance (60 FPS hardware rendering), built-in post-processing (bloom), custom shader support, and OrbitControls. It is rendered imperatively rather than via react-three-fiber to keep tight control over frame-loop performance (manual disposal, batched updates).

**Alternatives considered:** Babylon.js (larger, less example-rich), react-three-fiber (declarative but adds a reconciler layer and abstraction cost), raw WebGL (far too low-level).

### Zustand 5.0

**What it is:** A tiny (~1KB) state-management library for React built on hooks and selector subscriptions, external to the React tree (no provider).

**How HarborFlow uses it:** `useStore.ts` holds the entire app state — graph, fleet, events, tasks, KPIs, sim time, view, dark mode, chat messages, containers. Views subscribe with fine-grained selectors (`useStore((s) => s.fleet)`), so a 10 Hz WebSocket update re-renders only components whose slice changed. `useStore.getState()` lets non-React code (the WebSocket handler, Framer Motion callbacks, the 3D render loop) read/write state. `useAuth.ts` is a second store for token/user state, persisted to `localStorage`/`sessionStorage`.

**Why chosen:** Selector subscriptions prevent the "re-render everything at 10 Hz" catastrophe that plain Context would cause; zero provider boilerplate; a complete store is ~60 lines vs. ~200+ for Redux Toolkit; external (non-React) access is first-class.

**Alternatives considered:** Redux/Redux Toolkit (boilerplate, provider overhead), MobX (magic proxies, larger mental model), React Context (whole-tree re-renders at 10 Hz if not carefully split).

### Framer Motion 12.4

**What it is:** A declarative animation library for React (springs, layout animations, and `AnimatePresence` exit animations).

**How HarborFlow uses it:** `AnimatePresence` crossfades between views in `App.tsx`; `motion.*` components animate toasts, the AI chat panel (drag, expand), buttons, stats (`CountUp` counting numbers), dashboard cards, and the 2D map's AGV dots (interpolated positions + layout). It also uses `useMotionValue`/`useTransform` in `ui.tsx` for follow-element glows and `prefers-reduced-motion` is respected across all animations.

**Why chosen:** Declarative animation keeps motion out of imperative code; spring/hover/layout animations look polished with minimal code; reduced-motion and performance hooks are built in.

**Alternatives considered:** CSS animations/transitions (no exit animations, awkward layout interpolation, verbose for interactive drag), GSAP (powerful but imperative and heavier).

### lucide-react 1.25

**What it is:** A tree-shakeable icon set of 1,000+ SVG icons exported as React components.

**How HarborFlow uses it:** Icons appear across the app — nav items in `TopNav`, stat icons (`Truck`, `Battery`, `Activity`) in the dashboard, buttons (`Printer`, `Search`, `Sun`, `Moon`), and the fleet/task views.

**Why chosen:** Consistent line-icon style, per-icon tree-shaking keeps the bundle small, zero styling friction (they accept Tailwind color classes), and the API (`<Truck />`) is simpler than raw SVG paths.

**Alternatives considered:** Font Awesome (font-based, heavier, less tree-shakeable), Heroicons (smaller set), hand-rolled SVG (tedious to maintain).

### OxLint 1.71

**What it is:** A Rust-based linter (50-100x faster than ESLint) from the Oxc tooling project.

**How HarborFlow uses it:** Run as `npm run lint` via `.oxlintrc.json`. It catches common React/TypeScript bugs (unused vars, unsafe optional chaining, incorrect hook dependencies) during development and in CI-style checks.

**Why chosen:** Linting must not slow down `tsc -b` + HMR workflows; OxLint's speed means instant feedback on large files. It covers the essential rules this codebase needs without ESLint's plugin/config overhead.

**Alternatives considered:** ESLint (much slower, plugin config weight), typescript-eslint (same speed issue), Biome (similar approach, smaller ecosystem at time of adoption).

---

## Architecture Overview

```
AppShell
├── TopNav (global nav bar, sim clock, search, theme toggle)
├── <View /> ← switched via Zustand `view` state
│   ├── DashboardView  (3D hero + KPIs + cards)
│   ├── FleetView      (AGV & crane lists + details)
│   ├── TasksView      (task creation + queues)
│   ├── YardView       (2D SVG map + A* visualiser)
│   ├── AnalyticsView  (charts + lane congestion)
│   ├── SimulationView (what-if planner)
│   ├── PrologView     (dispatch rule inspector)
│   └── SettingsView   (theme + battery threshold)
├── AIChat (floating chat panel)
└── Toasts (notification queue)
```

Communication with the backend happens via two channels:

- **REST** — for user actions (replan route, create task, run scenario, login).
- **WebSocket** — for continuous state updates pushed from the server at ~10 Hz (fleet positions, events, KPIs, container counts).

---

## Views and Features

### Dashboard

The landing page. It fills the viewport with a real-time 3D scene of the entire port facility, then floats a set of "glass" KPI cards on top.

**Key cards:**
- **Container Workload** — area occupancy (quay, blocks, yard, gate), import/export flow rates, per-block container counts, and a congestion sparkline.
- **Shift Report** — task completion rate, throughput, P95 latency, and a time-window selector (5 m / 15 m / 60 m / whole run). Printable to PDF.
- **Charging Stations** — live occupancy grid showing which of the 4 bays are busy/free.
- **Event Stream** — grouped, expandable list of recent events with severity badges; items are clickable to jump to the relevant AGV on the map.

### 3D Port Scene (`yardScene.ts`)

An isometric Three.js scene (~4,200 lines) rendered imperatively (not via react-three-fiber). It includes:

- **Ground, roads, and fences** — procedurally generated asphalt textures, road lane markings, and chain-link fencing.
- **Container blocks A–F** — six 3×3 bay grids with corrugated-siding textures, bay labels, and stock counters.
- **Quay cranes QC-1 to QC-3** — animated gantry arms with hot-ring indicators when carrying.
- **Ships, a tugboat, ocean waves** — a cargo ship with animated Gerstner-wave water, and a tugboat that bobs on the water surface.
- **AGVs** — colored dots that move along their assigned routes with speed-based motion trails and dashed route lines (custom shaders).
- **Rescue cranes** — special vehicles that can tow disabled AGVs to charging stations.
- **Charging stations** — four bays with animated beacon lights when occupied.
- **Fog, bloom, and post-processing** — UnrealBloomPass for bloom, a custom film-grain / chromatic-aberration / vignette shader pass, and PCFSoftShadowMap shadows.
- **Day/night crossfade** — a smooth transition that adjusts lighting, fog, and material colors across the entire scene.
- **Camera controls** — OrbitControls for free rotation, a "follow" mode that tracks a selected AGV, a guided 5-stop cinematic tour, and auto-rotate.
- **Dynamic labels** — node, block, gate, yard, and QC labels that adjust font size and update live with container counts.

### 2D Yard Map (`PortMap.tsx`)

A pan-and-zoom SVG map of the port layout used in the Operations view. Features include:

- All graph nodes and directed edges rendered as SVG elements.
- Animated AGV dots with Framer Motion position interpolation and speed-colored trails.
- Route visualization with animated dash-offset path drawing.
- An **A\* pathfinding visualiser** that calls the backend `/api/path/astar` and `/api/path/dijkstra` endpoints and animates the search exploration frontier step by step.
- Click-to-select AGVs; selected AGV highlights on both the 2D map and the 3D scene simultaneously.

### Fleet Management (`FleetView.tsx`)

Two side-by-side scrollable list cards (AGV list on the left, crane list on the right) and a single shared details card below:

- **AGV list** — numbered rows showing id, status badge, and a chevron. Search filters both lists simultaneously.
- **Crane list** — rows showing id, towing status or current activity, and a navy badge.
- **Details card** — displays whichever vehicle (AGV or crane) is currently selected. When both are selected, a segment switcher (AGV / Crane) lets the user toggle between them. Auto-syncs to the most recently selected vehicle.
  - **AGV details:** battery level with colour bar, speed, location, destination, route hops, "Replan Route" button, and "Send to Charge" button.
  - **Crane details:** status (idle / towing / en-route), location, destination, role label, and a "Dispatch" button.

### Task Management (`TasksView.tsx`)

- **Create task form** — pickup node selector, dropoff node selector, priority (low / normal / high / emergency), optional AGV assignment.
- **Pending queue** — scrollable list of unassigned tasks with inline assign buttons.
- **Active tasks** — tasks currently being executed by an AGV.
- **Recent completions** — finished tasks with duration and completion timestamp.

### AI Assistant (`AIChat.tsx`)

A floating, draggable chat panel that communicates with the backend's LLM-powered assistant:

- Sends user messages to `/api/ai/chat`.
- Shows a typing indicator (animated 3-dot bounce) while waiting for a response.
- Suggestion chips for common questions.
- Online status indicator via `/api/ai/health`.
- Conversation history stored in the Zustand store.

### What-If Scenario Planner (`SimulationView.tsx`)

Lets operators run parameterised what-if experiments without affecting the live simulation:

- **Parameters:** fleet size, crane count, AGV speed, battery drain rate, routing algorithm (A\* / Dijkstra), assignment policy (Prolog, first-idle, nearest, highest-battery, round-robin), task mode, and initial container stock.
- **Sweep** — vary a single parameter across a range and compare results.
- **Compare** — side-by-side comparison of saved scenarios.
- **Export** — CSV download of scenario results.
- **Apply to Live** — pushes a saved scenario spec into the running simulation.

### Prolog Dispatch Inspector (`PrologView.tsx`)

Exposes the inner workings of the Prolog-based task assignment engine:

- Live reasoning trace showing candidates, eligibility checks, rejected AGVs, and final decisions.
- Dispatch rule documentation.
- Tuning parameters for the knowledge base.

### Analytics (`AnalyticsView.tsx`)

Fleet status donut, KPI cards, lane congestion bars, and timeline area charts — all rendered with custom SVG/CSS (no external charting library).

### Settings (`SettingsView.tsx`)

- Battery threshold slider (controls when AGVs are sent to charge).
- Color scheme picker (6 schemes: Classic Harbor, Production, Deep Harbor, Dry Dock, Logistics, macOS).

---

## Theming

The app supports 6 switchable color schemes applied via a `data-scheme` attribute on `<html>`:

| Scheme | Character |
|---|---|
| Classic Harbor (default) | Icy blue / navy, clean corporate |
| Production | Gradient glass, purple accents |
| Deep Harbor | Teal / mint, dark toned |
| Dry Dock | Flat teal, minimal |
| Logistics | Strict grayscale, no colour |
| macOS | Frosted glass, black & white |

Each scheme defines custom CSS properties for ~60 tokens (ink, accent, surface, border, shadow, glow, etc.). A light/dark toggle (`dark` class on `<html>`) adjusts fog, lighting, and material properties in the 3D scene in real time.

---

## Communication with the Backend

### REST API

All state-mutating user actions go through REST endpoints under `/api`. A thin `apiReq<T>()` wrapper around `fetch()` attaches the JWT Bearer token, handles errors, and auto-logs-out on HTTP 401.

Key endpoint groups:

| Group | Endpoints | Purpose |
|---|---|---|
| Auth | `/api/auth/login`, `/api/auth/me`, `/api/auth/logout` | JWT-based login, session check |
| Fleet | `/api/fleet`, `/api/agv/:id/replan`, `/api/crane/:id/rescue` | Vehicle state, replan routes, crane dispatch |
| Tasks | `/api/tasks`, `/api/tasks/:id/assign` | Create, list, assign tasks |
| Graph | `/api/graph`, `/api/path/astar`, `/api/path/dijkstra` | Layout + routing queries |
| Simulation | `/api/sim/state`, `/api/sim/configure`, `/api/sim/kpis` | Live sim state + reconfigure |
| Scenarios | `/api/scenarios`, `/api/scenarios/sweep`, `/api/scenarios/compare` | What-if planner |
| AI | `/api/ai/chat`, `/api/ai/health` | Assistant chat + health check |
| Prolog | `/api/prolog/rules`, `/api/prolog/tuning`, `/api/prolog/history` | Dispatch rule inspection |
| Settings | `/api/settings` | Battery threshold, stuck threshold |

### WebSocket

A persistent WebSocket connection (`/ws`) receives real-time state updates from the simulation loop at approximately 10 updates per second. On connect, the server sends a full `initial_state` payload. Subsequent `state_update` messages carry only the delta (fleet positions, new events, updated KPIs, container counts). The connection auto-reconnects after a 2-second delay if dropped.

---

## Project Structure

```
frontend/
├── src/
│   ├── main.tsx                 — entry point
│   ├── App.tsx                  — view switcher + AnimatePresence
│   ├── components/
│   │   ├── layout/TopNav.tsx    — global navigation bar
│   │   ├── dashboard/           — DashboardView, HeroScene, yardScene (3D)
│   │   ├── Fleet/FleetView.tsx  — AGV + crane management
│   │   ├── Tasks/TasksView.tsx  — task queues
│   │   ├── Map/PortMap.tsx      — 2D SVG yard map
│   │   ├── Simulation/          — what-if planner
│   │   ├── Analytics/           — charts
│   │   ├── Prolog/              — dispatch inspector
│   │   ├── Settings/            — settings
│   │   ├── auth/LoginView.tsx   — login modal
│   │   └── AI/AIChat.tsx        — chat panel
│   ├── stores/useStore.ts       — main Zustand store (30+ fields)
│   ├── stores/useAuth.ts        — auth state (localStorage/sessionStorage)
│   ├── hooks/
│   │   ├── useWebSocket.ts      — WebSocket connection + state sync
│   │   ├── useFleetState.ts     — per-AGV motion interpolation
│   │   └── usePanZoom.ts        — SVG pan/zoom
│   ├── helpers/                 — utility modules (battery, time, fleet, yard, events, scheme)
│   ├── api/                     — REST wrappers (auth, sim, planner, request)
│   ├── types/                   — TypeScript interfaces
│   └── index.css                — Tailwind config + 6 color schemes (~1200 lines)
├── package.json
├── vite.config.ts
└── tsconfig.json
```

---

## Key Design Decisions

1. **Imperative Three.js over react-three-fiber** — The 3D scene is a single 4,200-line class that manages its own scene graph, materials, and animation loop. This gives full control over performance (manual disposal, batched geometry updates, LOD) but couples the scene tightly to the component lifecycle.

2. **Zustand over Redux** — A single flat store with fine-grained selectors. No action creators, no reducers, no middleware. State updates are direct `set()` calls.

3. **No React Router** — Navigation is a simple `view` string in Zustand. The URL bar doesn't change. This keeps the app simple but means deep-linking and browser back/forward don't work.

4. **Tailwind CSS v4** — Uses the new CSS-first configuration (no `tailwind.config.js`). Custom properties defined in `index.css` via `@theme` directives.

5. **Custom SVG charts** — No D3, Recharts, or Chart.js. All analytics charts are hand-built SVG elements with Tailwind classes.

6. **WebSocket for real-time, REST for actions** — Clean separation: the server pushes state, the client sends commands.
