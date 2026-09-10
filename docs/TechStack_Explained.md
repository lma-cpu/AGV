# HarborFlow — Complete Technology Stack Explained

---

## Table of Contents

- [[#1. System Overview]]
- [[#2. Frontend Runtime Dependencies]]
  - [[#2.1 React]]
  - [[#2.2 React DOM]]
  - [[#2.3 Zustand]]
  - [[#2.4 Three.js]]
  - [[#2.5 Framer Motion]]
  - [[#2.6 Lucide React]]
- [[#3. Frontend Tooling]]
  - [[#3.1 Vite]]
  - [[#3.2 TypeScript]]
  - [[#3.3 Tailwind CSS]]
  - [[#3.4 @tailwindcss/vite]]
  - [[#3.5 @vitejs/plugin-react]]
  - [[#3.6 OxLint]]
  - [[#3.7 npm]]
- [[#4. Type Definition Packages]]
  - [[#4.1 @types/react]]
  - [[#4.2 @types/react-dom]]
  - [[#4.3 @types/three]]
  - [[#4.4 @types/node]]
- [[#5. Backend Dependencies]]
  - [[#5.1 Python]]
  - [[#5.2 FastAPI]]
  - [[#5.3 Uvicorn]]
  - [[#5.4 Pydantic]]
  - [[#5.5 WebSockets (python-websockets)]]
  - [[#5.6 httpx]]
  - [[#5.7 python-dotenv]]
- [[#6. Backend External Systems]]
  - [[#6.1 SWI-Prolog]]
  - [[#6.2 SQLite]]
- [[#7. Infrastructure & Deployment]]
  - [[#7.1 Docker]]
  - [[#7.2 Alpine Linux]]
  - [[#7.3 Railway]]
  - [[#7.4 Node.js 20]]
  - [[#7.5 Bash]]
- [[#8. Custom Typography]]
  - [[#8.1 NType 82]]
  - [[#8.2 NType 82 Mono]]
  - [[#8.3 Ndot 57]]
- [[#9. Browser APIs & Standards]]
  - [[#9.1 WebSocket API]]
  - [[#9.2 WebGL]]
  - [[#9.3 CSS Custom Properties]]
  - [[#9.4 ES Modules]]
  - [[#9.5 Fetch API]]
  - [[#9.6 localStorage / sessionStorage]]
- [[#10. Protocols]]
  - [[#10.1 HTTP / HTTPS]]
  - [[#10.2 WebSocket (ws / wss)]]
  - [[#10.3 ASGI]]
- [[#11. Complete Technology Summary Table]]
- [[#12. Why These Choices? — Architectural Rationale]]

---

## 1. System Overview

HarborFlow is a real-time AGV (Automated Guided Vehicle) fleet management system for port/harbor operations. The full technology stack spans three layers:

| Layer | Technologies |
|-------|-------------|
| **Frontend** | React 19, TypeScript 6, Zustand 5, Three.js, Framer Motion, Tailwind CSS 4, Vite 8 |
| **Backend** | Python 3.12, FastAPI, Uvicorn, Pydantic v2, WebSockets, httpx, SWI-Prolog, SQLite |
| **Infrastructure** | Docker (multi-stage), Alpine Linux, Railway, Node.js 20 |

The frontend is a single-page application served by the same FastAPI backend that provides the REST API and WebSocket server. Communication happens via ~35 REST endpoints and a persistent WebSocket connection broadcasting at 10 Hz.

---

## 2. Frontend Runtime Dependencies

These packages are shipped to the browser and run in production.

---

### 2.1 React

| | |
|---|---|
| **Version** | 19.2.7 |
| **Package** | `react` |
| **Category** | UI Framework |
| **Website** | https://react.dev |

#### What It Is

React is a JavaScript library for building user interfaces. It uses a declarative, component-based model where you describe *what* the UI should look like for any given state, and React efficiently updates the DOM when state changes.

#### How It's Used in HarborFlow

React is the foundation of the entire frontend. Every view, component, and UI element is a React component:

- **8 page-level views**: `DashboardView`, `FleetView`, `TasksView`, `YardView`, `AnalyticsView`, `SimulationView`, `PrologView`, `SettingsView`
- **Reusable primitives**: `Card`, `StatusBadge`, `ProgressBar`, `CountUp`, `GlowButton`, `Stat`
- **Hooks**: `useState`, `useEffect`, `useMemo`, `useRef`, `useCallback` used extensively for state, side effects, memoization, and DOM references
- **Context-free architecture**: Components read from Zustand stores via selectors, not React Context

```tsx
// Example: FleetView.tsx — selecting fleet from Zustand store
const fleet = useStore((s) => s.fleet);
const selectedAgvId = useStore((s) => s.selectedAgvId);
```

#### Why React Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Component model** | Encapsulated, reusable UI pieces with clear data flow |
| **Hooks API** | Functional components with state/lifecycle without class boilerplate |
| **Massive ecosystem** | Largest frontend ecosystem — libraries for every need |
| **Team familiarity** | Most widely used frontend framework (2024 Stack Overflow survey: 39.5% of developers) |
| **Concurrent features** | React 19 supports concurrent rendering for better responsiveness |
| **Declarative** | Describe desired state, React handles DOM updates — fewer bugs |

#### Alternatives Considered

- **Vue.js**: Simpler learning curve but smaller ecosystem and less community support for complex 3D integrations
- **Svelte**: Compile-time framework with better performance but smaller ecosystem and less mature tooling
- **Angular**: Full framework but heavy boilerplate and steeper learning curve for a dashboard application

#### Key CS Concepts

- **Virtual DOM**: React maintains a lightweight copy of the DOM and diffs changes before applying real updates
- **Reconciliation**: Algorithm that compares old and new virtual DOM trees to minimize real DOM operations
- **Component Lifecycle**: Mounting, updating, and unmounting phases managed by hooks

---

### 2.2 React DOM

| | |
|---|---|
| **Version** | 19.2.7 |
| **Package** | `react-dom` |
| **Category** | DOM Renderer |
| **Website** | https://react.dev |

#### What It Is

React DOM is the package that connects React's virtual component tree to the actual browser DOM. React itself is renderer-agnostic (it could target native mobile, VR, or terminal), and React DOM is the specific renderer for web browsers.

#### How It's Used in HarborFlow

```tsx
// main.tsx — application entry point
import { createRoot } from "react-dom/client";
import App from "./App";

createRoot(document.getElementById("root")!).render(<App />);
```

- **`createRoot`**: React 19's root API (replaces the legacy `ReactDOM.render`)
- **`<App />`**: The root component tree
- **Portal rendering**: Used by `Toasts` and `AIChat` to render outside the main tree

#### Why React DOM Was Chosen

It's the standard pairing with React for web applications. The `react-dom` package handles all browser-specific rendering concerns (DOM manipulation, event delegation, SSR support).

---

### 2.3 Zustand

| | |
|---|---|
| **Version** | 5.0.14 |
| **Package** | `zustand` |
| **Category** | State Management |
| **Website** | https://zustand-demo.pmnd.rs |

#### What It Is

Zustand is a small, fast, scalable state management library for React. It uses a flux-like pattern with a minimal API — you define a store with state and actions, and components subscribe to specific slices of state.

#### How It's Used in HarborFlow

HarborFlow uses **two Zustand stores**:

**Main Store** (`src/stores/useStore.ts`):
```typescript
export const useStore = create<AppState>((set) => ({
  graph: { nodes: [], edges: [] },
  fleet: [],
  events: [],
  tasks: { pending: [], active: [], completed: [] },
  kpis: null,
  simTime: 0,
  view: "dashboard",
  // ... 30+ state fields and setters
}));
```

**Auth Store** (`src/stores/useAuth.ts`):
```typescript
export const useAuth = create<AuthState>((set) => ({
  token: null,
  user: null,
  authRequired: null,
  booting: true,
  // ... auth actions
}));
```

**Critical Pattern — Selector Subscriptions**:
```typescript
// BAD — re-renders on EVERY state change (10 Hz = 10 re-renders/sec)
const { fleet, graph, tasks } = useStore();

// GOOD — only re-renders when 'fleet' changes
const fleet = useStore((s) => s.fleet);
```

This pattern is used in **every component** to prevent the 10 Hz WebSocket broadcasts from causing performance issues.

**Server-Side Access**:
```typescript
// Reading state outside React (e.g., in WebSocket handler)
const state = useStore.getState();
state.setFleet(data.fleet.agvs);
```

#### Why Zustand Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **No boilerplate** | ~60 lines for a full store vs ~200+ for Redux Toolkit |
| **Selector subscriptions** | Only re-renders when specific state changes — critical for 10 Hz updates |
| **No Provider** | Unlike Redux/Context, no wrapper component needed |
| **External access** | `useStore.getState()` works outside React components |
| **Tiny bundle** | ~1KB gzipped — negligible impact on bundle size |
| **TypeScript native** | First-class TypeScript support with minimal type annotations |

#### Alternatives Considered

- **Redux Toolkit**: More verbose, requires Provider wrapper, middleware setup. Better for very large apps with complex middleware needs
- **MobX**: Observable-based, more magical/implicit. Harder to debug and understand data flow
- **React Context**: Built-in but causes full-tree re-renders on any change — unusable at 10 Hz

#### Key CS Concepts

- **Flux Architecture**: Unidirectional data flow (store → view → action → store)
- **Selector Pattern**: Computing derived state to minimize re-renders (similar to Redux's `useSelector`)
- **Immutable Updates**: Zustand uses shallow comparison by default

---

### 2.4 Three.js

| | |
|---|---|
| **Version** | 0.185.1 |
| **Package** | `three` |
| **Category** | 3D Graphics Library |
| **Website** | https://threejs.org |

#### What It Is

Three.js is the most widely used JavaScript 3D graphics library. It provides a high-level API for creating and displaying 3D computer graphics in a web browser using WebGL (Web Graphics Library).

#### How It's Used in HarborFlow

Three.js powers two major 3D visualizations:

**1. Dashboard HeroScene** (`src/components/dashboard/yardScene.ts`):

A full-screen 3D port facility with:
- **Block Racks** (A-F): 3D box geometries with container stacks
- **Quay Cranes** (QC-1 to QC-3): Tall crane structures
- **AGV Vehicles**: Colored boxes moving in real-time along paths
- **Water Plane**: Animated water surface with shader-based waves
- **Sky Dome**: Gradient sky with ambient lighting
- **Post-Processing**: Bloom effect for glowing objects

```typescript
// yardScene.ts — scene setup
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, aspect, 0.1, 200);
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });

// Bloom post-processing
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(width, height),
  0.3,  // strength
  0.4,  // radius
  0.85  // threshold
);
```

**2. Login Background** (`src/components/auth/loginBackground.ts`):

A GLSL shader-based animated water backdrop:
```glsl
// Fragment shader for water animation
void main() {
  vec2 uv = vUv;
  float wave = sin(uv.x * 10.0 + uTime * 0.5) * 0.02;
  uv.y += wave;
  // Color gradient for water
  vec3 deep = vec3(0.02, 0.08, 0.18);
  vec3 surface = vec3(0.05, 0.15, 0.25);
  gl_FragColor = vec4(mix(deep, surface, uv.y), 1.0);
}
```

**Key Three.js Objects Used:**

| Object | Purpose |
|--------|---------|
| `Scene` | Container for all 3D objects |
| `PerspectiveCamera` | Camera with perspective projection |
| `WebGLRenderer` | Renders the scene to a canvas element |
| `BoxGeometry` | Rectangular shapes for AGVs, blocks, containers |
| `MeshStandardMaterial` | Physically-based materials with lighting |
| `DirectionalLight` | Sun-like light source with shadows |
| `AmbientLight` | Uniform scene illumination |
| `OrbitControls` | Mouse-driven camera orbit, zoom, pan |
| `EffectComposer` | Post-processing pipeline |
| `UnrealBloomPass` | Glow/bloom effect |
| `Raycaster` | Mouse picking (click/hover on 3D objects) |
| `Vector3` | 3D math (positions, directions) |

#### Why Three.js Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Largest ecosystem** | Most examples, most community support, most tutorials |
| **Comprehensive API** | Covers geometry, materials, lighting, post-processing, loaders, math |
| **Post-Processing** | Built-in bloom, tone mapping, anti-aliasing |
| **Camera Controls** | OrbitControls provides orbit/zoom/pan out of the box |
| **Shader Support** | Custom GLSL shaders for water and special effects |
| **Performance** | Hardware-accelerated WebGL rendering at 60 FPS |

#### Alternatives Considered

- **Babylon.js**: Full game engine with physics, audio, GUI. More features but heavier bundle and steeper learning curve
- **PlayCanvas**: Cloud-based engine, better for games. Less suitable for data visualization
- **PixiJS**: 2D-only renderer. Doesn't support 3D port facility visualization
- **Raw WebGL**: Too low-level. Three.js provides the right abstraction level

#### Key CS Concepts

- **WebGL**: JavaScript API for rendering 3D graphics via GPU hardware acceleration
- **Shader Programs**: Small programs running on the GPU (vertex + fragment shaders)
- **Scene Graph**: Hierarchical tree of 3D objects with parent-child transforms
- **Rasterization**: Converting 3D geometry to 2D pixels on screen
- **Post-Processing**: Applying effects (bloom, blur) to the rendered image
- **Raycasting**: Determining which 3D object the mouse is pointing at

---

### 2.5 Framer Motion

| | |
|---|---|
| **Version** | 12.43.0 |
| **Package** | `framer-motion` |
| **Category** | Animation Library |
| **Website** | https://www.framer.com/motion |

#### What It Is

Framer Motion is a production-ready animation library for React. It provides a declarative API for creating animations, transitions, and gestures with minimal code.

#### How It's Used in HarborFlow

**Page Transitions** (`App.tsx`):
```tsx
<AnimatePresence mode="wait" initial={false}>
  <motion.div
    key={view}
    initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
    animate={{ opacity: 1, y: 0 }}
    exit={reducedMotion ? { opacity: 0 } : { opacity: 0 }}
    transition={{ duration: 0.13, ease: "easeOut" }}
  >
    <View />
  </motion.div>
</AnimatePresence>
```

**Toast Animations** (`Toasts.tsx`):
```tsx
<motion.div
  initial={{ opacity: 0, y: 20, scale: 0.95 }}
  animate={{ opacity: 1, y: 0, scale: 1 }}
  exit={{ opacity: 0, y: -10, scale: 0.95 }}
  transition={{ duration: 0.2 }}
>
```

**AI Chat Panel** (`AIChat.tsx`):
```tsx
<motion.div
  initial={{ opacity: 0, y: 14, scale: 0.97 }}
  animate={{ opacity: 1, y: 0, scale: 1 }}
  exit={{ opacity: 0, y: 14, scale: 0.97 }}
  transition={{ duration: 0.18, ease: "easeOut" }}
>
```

**Typing Indicator Dots**:
```tsx
<motion.span
  animate={{ opacity: [0.3, 1, 0.3], y: [0, -2, 0] }}
  transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }}
/>
```

**Reduced Motion Support**:
```typescript
const reducedMotion = prefersReducedMotion();
// Animations are simplified when user prefers reduced motion
initial={reducedMotion ? { opacity: 0 } : { opacity: 0, y: 8 }}
```

#### Features Used

| Feature | Where |
|---------|-------|
| `AnimatePresence` | Page transitions, toast enter/exit, chat panel |
| `motion.div` | All animated containers |
| `initial` / `animate` / `exit` | Three-state animation lifecycle |
| `transition` | Duration, easing, spring physics |
| `repeat: Infinity` | Typing indicator dots |
| `prefers-reduced-motion` | Accessibility support |

#### Why Framer Motion Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Declarative API** | Animations described as props, not imperative code |
| **Layout Animations** | Automatic layout transition animations |
| **Gesture Support** | Built-in drag, hover, tap gestures |
| **Reduced Motion** | Built-in `prefers-reduced-motion` respect |
| **Performance** | GPU-accelerated animations via CSS transforms |
| **AnimatePresence** | Clean exit animations when components unmount |

#### Alternatives Considered

- **React Spring**: Physics-based, but more complex API and larger bundle
- **CSS Transitions/Animations**: No exit animations, no AnimatePresence equivalent, harder to coordinate
- **React-transition-group**: Lower-level, requires more boilerplate

#### Key CS Concepts

- **GPU Acceleration**: Animations use CSS transforms (translate, scale, opacity) which are handled by the GPU
- **Animation Frames**: `requestAnimationFrame` for smooth 60 FPS animations
- **Spring Physics**: Natural-feeling animations using spring equations instead of linear interpolation

---

### 2.6 Lucide React

| | |
|---|---|
| **Version** | 1.25.0 |
| **Package** | `lucide-react` |
| **Category** | Icon Library |
| **Website** | https://lucide.dev |

#### What It Is

Lucide is a community-maintained fork of Feather Icons, providing a consistent set of 1000+ open-source SVG icons as React components.

#### How It's Used in HarborFlow

Icons are used throughout the UI for visual clarity:

```tsx
import { Truck, BatteryCharging, Activity, CheckCircle2, Search } from "lucide-react";

// In FleetView
<Truck className="w-3.5 h-3.5" />

// In AnalyticsView
<Activity className="w-3.5 h-3.5" />

// In TasksView
<CheckCircle2 className="w-4 h-4" />
```

**Icons Used Across the App:**

| Icon | Where | Purpose |
|------|-------|---------|
| `Truck` | Fleet, Tasks, Dashboard | AGV representation |
| `Activity` | Dashboard KPI | Utilization metric |
| `CheckCircle2` | Tasks, Dashboard | Completed tasks |
| `BatteryCharging` | Fleet detail | Charging status |
| `Search` | Fleet, Tasks | Search/filter |
| `Send` | AI Chat, Fleet | Dispatch/send actions |
| `Bot` | AI Chat | AI assistant |
| `BrainCircuit` | Prolog | Knowledge base |
| `Palette` | Settings | Color scheme |
| `Printer` | Dashboard | Print report |
| `Plus` | Tasks | Create task |
| `RefreshCw` | Fleet | Replan route |
| `Zap` | Fleet | Send to charge |
| `ChevronDown` | Various | Expand/collapse |
| `X` | Various | Close/dismiss |
| `ZoomIn` / `ZoomOut` | HeroScene | Camera zoom |
| `Orbit` | HeroScene | Auto-rotate |
| `Target` | HeroScene | Follow AGV |
| `Route` | HeroScene | Toggle routes |
| `Tag` | HeroScene | Toggle labels |
| `Waypoints` | HeroScene | Toggle trails |

#### Why Lucide Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Consistent design** | All icons share the same 24x24 grid, stroke width, and style |
| **Tree-shakeable** | Only imported icons are bundled (no bloat) |
| **SVG-based** | Scalable, crisp at any size, styleable with CSS |
| **React components** | Native React usage, no wrapper needed |
| **Open source** | MIT licensed, community-maintained |
| **Lightweight** | Each icon is ~1KB SVG |

#### Alternatives Considered

- **Heroicons**: Similar but fewer icons, less consistent naming
- **React Icons**: Aggregates multiple icon sets — larger bundle, less consistent style
- **Font Awesome**: Requires font files, less flexible styling, licensing concerns

---

## 3. Frontend Tooling

These tools are used during development and build time only.

---

### 3.1 Vite

| | |
|---|---|
| **Version** | 8.1.1 |
| **Package** | `vite` |
| **Category** | Build Tool / Dev Server |
| **Website** | https://vitejs.dev |

#### What It Is

Vite is a next-generation frontend build tool that provides an extremely fast development server and optimized production builds. It uses native ES modules in development and Rollup for production bundling.

#### How It's Used in HarborFlow

**Development Server** (`vite.config.ts`):
```typescript
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    allowedHosts: ['.trycloudflare.com'],
    proxy: {
      '/api': 'http://localhost:8000',    // Proxy API to backend
      '/ws': {
        target: 'ws://localhost:8000',    // Proxy WebSocket to backend
        ws: true,
      },
    },
  },
});
```

**Scripts** (`package.json`):
```json
{
  "dev": "vite",                          // Start dev server
  "build": "tsc -b && vite build",       // Type-check + production build
  "lint": "oxlint",                       // Run linter
  "preview": "vite preview"               // Preview production build
}
```

**How Vite Dev Server Works:**
1. Starts a local server on port 5173
2. Serves `index.html` and intercepts `<script type="module">` imports
3. Transforms JSX/TypeScript on-the-fly using esbuild (written in Go, 10-100x faster than Babel)
4. Proxies `/api` and `/ws` requests to the FastAPI backend on port 8000
5. Hot Module Replacement (HMR) updates modules in the browser without full reload

**Production Build:**
- Uses Rollup for optimized bundling
- Tree-shakes unused code
- Code-splits into chunks
- Minifies with esbuild
- Outputs to `frontend/dist/`

#### Why Vite Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Lightning-fast HMR** | Hot Module Replacement in ~50ms regardless of app size |
| **Native ES Modules** | No bundling in development — browser loads modules directly |
| **esbuild transforms** | JSX/TypeScript compilation 10-100x faster than Babel |
| **Optimized builds** | Production builds use Rollup for tree-shaking and code splitting |
| **Zero-config** | Works out of the box for React + TypeScript |
| **Proxy support** | Built-in dev server proxy for API and WebSocket |
| **Plugin ecosystem** | Rich plugin system (Tailwind, React, etc.) |

#### Alternatives Considered

- **Webpack**: Industry standard but much slower dev server, complex configuration, outdated HMR
- **esbuild**: Extremely fast but no built-in dev server or HMR — better as a transformer within Vite
- **Turbopack**: Next.js's bundler, still maturing, less ecosystem support
- **Rollup**: Great for libraries but lacks Vite's dev server experience

#### Key CS Concepts

- **Hot Module Replacement (HMR)**: Updating individual modules in the browser without full page reload
- **Tree Shaking**: Dead code elimination — removing unused exports from the bundle
- **Code Splitting**: Breaking the bundle into smaller chunks loaded on demand
- **Source Maps**: Mapping minified production code back to original source for debugging
- **Proxy Server**: Forwarding requests from one server to another (Vite → FastAPI)

---

### 3.2 TypeScript

| | |
|---|---|
| **Version** | ~6.0.2 |
| **Package** | `typescript` |
| **Category** | Type System / Language |
| **Website** | https://www.typescriptlang.org |

#### What It Is

TypeScript is a strongly-typed programming language that builds on JavaScript by adding static type checking. It catches type errors at compile time rather than runtime.

#### How It's Used in HarborFlow

**Type Definitions** (`src/types/index.ts` — 353 lines):

```typescript
export interface AGV {
  id: string;
  x: number;
  y: number;
  battery: number;
  speed: number;
  status: "idle" | "en_route" | "charging" | "disabled" | "maintenance";
  is_crane: boolean;
  towing: string;
  path: string[];
  // ... 20+ typed fields
}

export interface ScenarioSpec {
  fleet_size: number;
  algorithm: "astar" | "dijkstra";
  assignment_policy: "first_idle" | "nearest" | "highest_battery" | "round_robin" | "prolog";
  // ... 25+ typed fields
}
```

**Type-Safe API Calls** (`src/api/request.ts`):
```typescript
export async function apiReq<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers });
  return res.json() as Promise<T>;
}

// Usage — fully typed response
const fleet = await apiReq<{ agvs: AGV[] }>("/api/fleet");
```

**Strict Type Checking**:
- Union types for status fields: `"idle" | "en_route" | "charging"`
- Generic API helper: `apiReq<T>` returns typed responses
- Null safety: `string | null` for optional fields
- Configuration objects: `SimConfig` with 25+ typed parameters

#### Why TypeScript Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Compile-time errors** | Catches type bugs before they reach production |
| **IDE support** | Autocomplete, refactoring, inline documentation |
| **Self-documenting** | Types serve as living documentation |
| **Refactoring safety** | Rename a property and TypeScript shows all broken references |
| **JavaScript compatibility** | Superset of JavaScript — any valid JS is valid TS |
| **Ecosystem adoption** | Most major libraries ship TypeScript types |

#### Key CS Concepts

- **Static Type Checking**: Types verified at compile time, not runtime
- **Type Inference**: TypeScript can often infer types without explicit annotations
- **Generics**: `apiReq<T>` — parameterized types for reusable, type-safe code
- **Union Types**: `"idle" | "en_route"` — a value must be one of several specific strings
- **Interface**: Contract defining the shape of an object

---

### 3.3 Tailwind CSS

| | |
|---|---|
| **Version** | 4.3.3 |
| **Package** | `tailwindcss` |
| **Category** | CSS Framework |
| **Website** | https://tailwindcss.com |

#### What It Is

Tailwind CSS is a utility-first CSS framework that provides low-level utility classes for building custom designs without writing traditional CSS. Instead of `.card { padding: 24px; border-radius: 16px; }`, you write `<div class="p-6 rounded-2xl">`.

#### How It's Used in HarborFlow

**Global Styles** (`src/index.css`):
```css
@import "tailwindcss";

@custom-variant dark (&:where(.dark, .dark *));

@theme {
  --font-sans: "NType 82", "Inter", ui-sans-serif, system-ui, sans-serif;
  --font-mono: "Ndot 57", "NType 82 Mono", ui-monospace, SFMono-Regular, monospace;
  --color-accent: #6d6ee8;
  --color-ink: #0f172a;
  --color-canvas: #eef4fb;
  /* ... */
}
```

**Component Styling** (every component uses Tailwind classes):
```tsx
// FleetView.tsx
<button className="w-full text-left px-3 py-3.5 rounded-xl border transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/50">
  <span className="w-8 h-8 rounded-lg flex items-center justify-center text-xs font-dot">
    {displayNum}
  </span>
</button>
```

**Dark Mode**:
```css
.dark { --color-canvas: #0b1024; }
```
```tsx
<div className="bg-white dark:bg-[var(--color-card)]">
```

**6 Color Schemes** — each scheme redefines CSS custom properties:
```css
[data-scheme="deep-harbor"] { --color-accent: #0a8f66; }
[data-scheme="production"] { --color-accent: #6d6ee8; }
[data-scheme="logistics"] { --color-accent: #0b0b0b; }
```

#### Why Tailwind CSS Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Rapid development** | Utility classes eliminate context-switching between HTML and CSS files |
| **Consistent design** | Predefined spacing, color, typography scales ensure consistency |
| **Small production bundle** | Purged CSS — only used utilities are shipped |
| **CSS Custom Properties** | Native support for dynamic theming (6 color schemes) |
| **Dark mode** | Built-in `dark:` variant for theme switching |
| **No naming conventions** | No BEM, OOCSS, or CSS module naming debates |
| **Responsive design** | `sm:`, `md:`, `lg:` prefixes for breakpoints |

#### Alternatives Considered

- **CSS Modules**: Scoped CSS but requires writing separate CSS files, no utility classes
- **Styled Components**: CSS-in-JS, runtime overhead, harder to debug
- **Plain CSS**: Full control but no consistency guarantees, harder to maintain
- **Bootstrap**: Component-based, but heavy bundle and opinionated design

#### Key CS Concepts

- **Utility-First CSS**: Composing small, single-purpose classes instead of writing custom CSS
- **Atomic CSS**: Each class does one thing (like `p-4` for padding)
- **Purging**: Removing unused CSS classes from the production build
- **CSS Custom Properties**: Dynamic variables (`--color-accent`) that can be changed at runtime

---

### 3.4 @tailwindcss/vite

| | |
|---|---|
| **Version** | 4.3.3 |
| **Package** | `@tailwindcss/vite` |
| **Category** | Build Plugin |

#### What It Is

The official Tailwind CSS plugin for Vite. It replaces the traditional PostCSS-based Tailwind setup with a native Vite plugin for faster performance.

#### How It's Used in HarborFlow

```typescript
// vite.config.ts
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],  // Registered as a Vite plugin
});
```

This plugin:
- Processes `@import "tailwindcss"` in `index.css`
- Generates utility classes on-demand during development
- Purges unused classes in production builds
- Integrates with Vite's HMR for instant style updates

#### Why It Was Chosen

Tailwind v4 moved to a Vite-native plugin, eliminating the need for PostCSS configuration. This simplifies the build pipeline and improves performance.

---

### 3.5 @vitejs/plugin-react

| | |
|---|---|
| **Version** | 6.0.3 |
| **Package** | `@vitejs/plugin-react` |
| **Category** | Build Plugin |

#### What It Is

The official Vite plugin for React. It enables JSX transformation, fast refresh (HMR for React components), and automatic React imports.

#### How It's Used in HarborFlow

```typescript
// vite.config.ts
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react(), tailwindcss()],
});
```

This plugin provides:
- **Fast Refresh**: When you edit a React component, only that component re-renders (no state loss)
- **JSX Transform**: Automatic `import React from 'react'` (no need to import React in every file)
- **Development optimizations**: Better error messages, component highlighting

---

### 3.6 OxLint

| | |
|---|---|
| **Version** | 1.71.0 |
| **Package** | `oxlint` |
| **Category** | Linter |
| **Website** | https://oxc-project.github.io |

#### What It Is

OxLint is a fast linter written in Rust. It's a drop-in replacement for ESLint that runs 50-100x faster while supporting many of the same rules.

#### How It's Used in HarborFlow

**Configuration** (`.oxlintrc.json`):
```json
{
  "$schema": "./node_modules/oxlint/configuration_schema.json",
  "plugins": ["react", "typescript", "oxc"],
  "rules": {
    "react/rules-of-hooks": "error",
    "react/only-export-components": ["warn", { "allowConstantExport": true }]
  }
}
```

**Script**:
```json
"lint": "oxlint"
```

**Enforced Rules:**
- `react/rules-of-hooks`: Error if hooks are called conditionally or outside components
- `react/only-export-components`: Warn if non-component functions are exported from component files

#### Why OxLint Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Speed** | Written in Rust — 50-100x faster than ESLint |
| **Zero config** | Works out of the box with sensible defaults |
| **ESLint compatible** | Supports many ESLint rules and plugins |
| **Small binary** | Single executable, no Node.js runtime needed |
| **React rules** | Built-in React-specific linting rules |

#### Key CS Concepts

- **Linting**: Automated code analysis to find bugs, enforce style, and prevent anti-patterns
- **Abstract Syntax Tree (AST)**: Linters parse code into ASTs and check for pattern violations

---

### 3.7 npm

| | |
|---|---|
| **Package Manager** | npm (bundled with Node.js) |
| **Category** | Package Management |

#### What It Is

npm (Node Package Manager) is the default package manager for Node.js. It manages JavaScript dependencies, runs scripts, and publishes packages.

#### How It's Used in HarborFlow

```bash
npm ci              # Install dependencies (clean install, uses lockfile)
npm run dev         # Start Vite dev server
npm run build       # Type-check + production build
npm run lint        # Run OxLint
npm run preview     # Preview production build locally
```

**Lockfile**: `package-lock.json` ensures deterministic installs across environments.

#### Why npm Was Chosen

Bundled with Node.js — no additional installation needed. For this project's scale, npm's performance is sufficient (larger monorepos might prefer pnpm or yarn).

---

## 4. Type Definition Packages

These packages provide TypeScript type definitions for JavaScript libraries that don't include them natively.

---

### 4.1 @types/react

| | |
|---|---|
| **Version** | 19.2.17 |
| **Package** | `@types/react` |

Provides TypeScript types for React's API: `Component`, `FC`, `Hook` types (`useState`, `useEffect`, etc.), JSX element types, and event handler types.

### 4.2 @types/react-dom

| | |
|---|---|
| **Version** | 19.2.3 |
| **Package** | `@types/react-dom` |

Provides TypeScript types for React DOM: `createRoot`, `render`, `hydrate`, and DOM-specific React APIs.

### 4.3 @types/three

| | |
|---|---|
| **Version** | 0.185.1 |
| **Package** | `@types/three` |

Provides TypeScript types for Three.js: `Scene`, `Camera`, `Renderer`, `Geometry`, `Material`, `Light`, `Vector3`, etc. Without this, Three.js code would have no autocomplete or type checking.

### 4.4 @types/node

| | |
|---|---|
| **Version** | 24.13.2 |
| **Package** | `@types/node` |

Provides TypeScript types for Node.js built-in modules: `process`, `Buffer`, `path`, `fs`, etc. Used for Vite config and build tooling types.

---

## 5. Backend Dependencies

These Python packages are installed via pip and run on the server.

---

### 5.1 Python

| | |
|---|---|
| **Version** | 3.12 |
| **Category** | Programming Language |
| **Website** | https://python.org |

#### What It Is

Python is a high-level, interpreted programming language known for its simplicity, readability, and extensive standard library. It's one of the most popular languages for backend web development, data science, and automation.

#### How It's Used in HarborFlow

Python is the **entire backend language**. Every backend module is written in Python:

- `main.py` — FastAPI application, REST endpoints, WebSocket server
- `simulation.py` — Core simulation engine (1100+ lines)
- `agv.py` — AGV state machine, movement, battery (954 lines)
- `graph.py` — A* and Dijkstra pathfinding (409 lines)
- `tasks.py` — Task lifecycle management (138 lines)
- `alerts.py` — Anomaly detection (160 lines)
- `scenarios.py` — What-if scenario planner (592 lines)
- `ai_assistant.py` — LLM tool-calling integration (834 lines)
- `prolog.py` — SWI-Prolog bridge (294 lines)
- `container_ledger.py` — Container tracking (371 lines)
- `auth.py` — Authentication (96 lines)

**Key Python Features Used:**

| Feature | Usage |
|---------|-------|
| `async/await` | Non-blocking I/O for WebSocket, AI calls |
| `dataclasses` | Data structures for AGV, Task, ScenarioSpec |
| `type hints` | Static type annotations throughout |
| `context managers` | Database connections, file handling |
| `subprocess` | SWI-Prolog bridge |
| `heapq` | Priority queue for pathfinding |
| `hashlib` | PBKDF2 password hashing |
| `hmac` | Constant-time token verification |
| `sqlite3` | Database access |
| `statistics` | KPI aggregation |
| `collections.deque` | Ring buffers for event logs |

#### Why Python Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Rapid development** | Concise syntax allows fast prototyping and iteration |
| **Async support** | Native `async/await` with FastAPI for WebSocket and concurrent operations |
| **Rich stdlib** | `sqlite3`, `hashlib`, `subprocess`, `heapq` — no external dependencies needed |
| **Prolog integration** | `subprocess` module easily bridges to SWI-Prolog |
| **AI ecosystem** | httpx for LLM API calls, extensive AI/ML libraries available |
| **Readability** | Python's enforced indentation makes code self-documenting |

#### Alternatives Considered

- **Node.js/TypeScript**: Would share language with frontend, but Python's stdlib is richer for this use case
- **Go**: Faster performance but slower development cycle
- **Rust**: Maximum performance but steep learning curve and slower prototyping

#### Key CS Concepts

- **Interpreted Language**: No compilation step — code runs directly via the Python interpreter
- **Garbage Collection**: Automatic memory management
- **Duck Typing**: "If it walks like a duck and quacks like a duck, it's a duck"
- **Generator Functions**: `yield` for memory-efficient iteration
- **Context Managers**: `with` statement for resource management (files, connections)

---

### 5.2 FastAPI

| | |
|---|---|
| **Version** | 0.115.6 |
| **Package** | `fastapi` |
| **Category** | Web Framework |
| **Website** | https://fastapi.tiangolo.com |

#### What It Is

FastAPI is a modern, high-performance Python web framework for building APIs. It's built on top of Starlette (for the web parts) and Pydantic (for the data parts). It provides automatic API documentation, request validation, and native async support.

#### How It's Used in HarborFlow

**Application Setup** (`main.py`):
```python
from fastapi import FastAPI, WebSocket, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

app = FastAPI(title="HarborFlow", version="0.1.0", lifespan=lifespan)

app.add_middleware(CORSMiddleware, allow_origins=["*"], allow_methods=["*"], allow_headers=["*"])
```

**REST Endpoints** (~35 total):
```python
@app.get("/api/fleet")
async def get_fleet():
    return {"agvs": [asdict(a) for a in simulation.fleet.agvs.values()]}

@app.post("/api/tasks")
async def create_task(body: CreateTaskRequest):
    task = simulation.tasks.create(body.pickup_node, body.dropoff_node, body.priority)
    return asdict(task)

@app.post("/api/sim/configure")
async def configure_sim(spec: ScenarioSpec):
    global simulation, active_spec
    simulation = Simulation(config=spec.to_config())
    active_spec = spec
    return {"status": "configured", "spec": spec}
```

**WebSocket Endpoint**:
```python
@app.websocket("/ws")
async def ws_endpoint(websocket: WebSocket):
    await websocket.accept()
    connected_clients.add(websocket)
    # ... handle messages
```

**Automatic API Documentation**:
- Swagger UI: `http://localhost:8000/docs`
- ReDoc: `http://localhost:8000/redoc`
- OpenAPI JSON: `http://localhost:8000/openapi.json`

#### Why FastAPI Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Performance** | One of the fastest Python frameworks (on par with Node.js/Go) |
| **Async native** | Built on ASGI, supports `async/await` natively |
| **Automatic docs** | Generates Swagger UI and ReDoc from type annotations |
| **Pydantic validation** | Request/response validation via type hints |
| **Type safety** | Endpoints are typed — IDE autocomplete for request bodies |
| **WebSocket support** | Native WebSocket handling without additional packages |
| **Lifespan events** | Modern startup/shutdown pattern (replaces deprecated `on_event`) |

#### Alternatives Considered

- **Flask**: Simpler but synchronous by default, no automatic docs, no native validation
- **Django**: Full framework with ORM, admin, etc. — overkill for an API-only service
- **Sanctuary/Tornado**: Older frameworks, less modern API design

#### Key CS Concepts

- **ASGI (Asynchronous Server Gateway Interface)**: Python's async web standard (successor to WSGI)
- **Dependency Injection**: FastAPI's `Depends()` system for sharing resources
- **OpenAPI Specification**: Standard for describing REST APIs (auto-generated by FastAPI)
- **Request Validation**: Automatic type checking of request bodies, query parameters, headers

---

### 5.3 Uvicorn

| | |
|---|---|
| **Version** | 0.34.0 |
| **Package** | `uvicorn[standard]` |
| **Category** | ASGI Server |
| **Website** | https://www.uvicorn.org |

#### What It Is

Uvicorn is a lightning-fast ASGI server implementation, using `uvloop` for the event loop and `httptools` for HTTP parsing. It's the standard server for running FastAPI applications.

#### How It's Used in HarborFlow

**Development** (via `start.sh`):
```bash
uvicorn backend.main:app --host 0.0.0.0 --port 8000 --reload
```

**Production** (Dockerfile):
```dockerfile
CMD ["sh", "-c", "uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
```

**Key Features Used:**
- `--host 0.0.0.0`: Listen on all network interfaces
- `--port 8000`: Listen on port 8000 (or `$PORT` in production)
- `--reload`: Auto-restart on code changes (development only)
- `[standard]` extras: Includes `uvloop` (fast event loop) and `httptools` (fast HTTP parsing)

#### Why Uvicorn Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Performance** | One of the fastest Python ASGI servers |
| **WebSocket support** | Native WebSocket handling required for 10 Hz broadcasts |
| **uvloop** | Replaces Python's default asyncio event loop with libuv — 2-4x faster |
| **httptools** | C-based HTTP parser — much faster than pure Python |
| **Production-ready** | Used by major companies (Netflix, LinkedIn) |
| **Simple CLI** | One command to start the server |

#### Key CS Concepts

- **Event Loop**: Single-threaded loop that handles async I/O operations
- **uvloop**: Python binding for libuv (Node.js's event loop library)
- **Connection Handling**: Managing thousands of concurrent WebSocket connections

---

### 5.4 Pydantic

| | |
|---|---|
| **Version** | 2.10.5 |
| **Package** | `pydantic` |
| **Category** | Data Validation |
| **Website** | https://docs.pydantic.dev |

#### What It Is

Pydantic is a Python data validation library that uses Python type annotations to define and validate data structures. It's the backbone of FastAPI's request/response validation.

#### How It's Used in HarborFlow

**ScenarioSpec** (`scenarios.py`):
```python
from pydantic import BaseModel, Field, ConfigDict

class ScenarioSpec(BaseModel):
    model_config = ConfigDict(extra="forbid", validate_assignment=True)
    
    name: str = "Live scenario"
    fleet_size: int = Field(default=12, ge=6, le=100)
    crane_count: int = Field(default=2, ge=1, le=50)
    battery_threshold: float = Field(default=20.0, ge=0, le=100)
    charge_rate: float = Field(default=8.0, ge=0.1, le=50)
    algorithm: str = Field(default="astar", pattern="^(astar|dijkstra)$")
    assignment_policy: str = Field(
        default="prolog",
        pattern="^(first_idle|nearest|highest_battery|round_robin|prolog)$"
    )
    # ... 25+ validated fields
```

**Request Validation** (`main.py`):
```python
class CreateTaskRequest(BaseModel):
    pickup_node: str
    dropoff_node: str
    priority: str = "normal"

@app.post("/api/tasks")
async def create_task(body: CreateTaskRequest):
    # body is already validated — pickup_node, dropoff_node are guaranteed strings
    task = simulation.tasks.create(body.pickup_node, body.dropoff_node, body.priority)
    return asdict(task)
```

**Validation Features Used:**

| Feature | Example |
|---------|---------|
| `Field(ge=6, le=100)` | Fleet size must be 6-100 |
| `pattern="^(astar\|dijkstra)$"` | Algorithm must be exactly "astar" or "dijkstra" |
| `extra="forbid"` | Reject unknown fields (prevents typos) |
| `validate_assignment=True` | Validate when setting attributes |
| Type annotations | `fleet_size: int` ensures integer type |

#### Why Pydantic Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Performance** | v2 is 5-50x faster than v1 (Rust core via pydantic-core) |
| **Validation** | Automatic validation from type annotations |
| **Error messages** | Clear, human-readable validation errors |
| **JSON Schema** | Generates OpenAPI/JSON Schema from models |
| **FastAPI native** | Built into FastAPI — no additional integration needed |
| **Serialization** | Automatic JSON serialization/deserialization |

#### Key CS Concepts

- **Schema Validation**: Verifying data conforms to a defined structure
- **Type Coercion**: Automatic conversion between compatible types
- **JSON Schema**: Standard for describing JSON data structures
- **Data Transfer Objects (DTOs)**: Objects that carry data between processes

---

### 5.5 WebSockets (python-websockets)

| | |
|---|---|
| **Version** | 14.2 |
| **Package** | `websockets` |
| **Category** | WebSocket Library |
| **Website** | https://websockets.readthedocs.io |

#### What It Is

The `websockets` library provides WebSocket implementation for Python. FastAPI uses it as the underlying WebSocket protocol handler.

#### How It's Used in HarborFlow

HarborFlow doesn't import `websockets` directly — it's used internally by FastAPI/Uvicorn to handle the WebSocket endpoint:

```python
@app.websocket("/ws")
async def ws_endpoint(websocket: WebSocket):
    await websocket.accept()
    connected_clients.add(websocket)
    
    try:
        # Send initial state
        await websocket.send_json({"type": "initial_state", ...})
        
        # Listen for client messages
        async for message in websocket.iter_text():
            data = json.loads(message)
            if data.get("type") == "ping":
                await websocket.send_json({"type": "pong"})
    
    except WebSocketDisconnect:
        connected_clients.discard(websocket)
```

**WebSocket Protocol Flow:**
1. Client sends HTTP upgrade request
2. Server upgrades connection to WebSocket
3. Bidirectional JSON messages at 10 Hz (server → client)
4. Client can send ping messages
5. Server broadcasts state updates to all connected clients

#### Why WebSockets Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Full-duplex** | Both client and server can send messages at any time |
| **Low latency** | No HTTP overhead per message (unlike polling) |
| **Persistent connection** | Single connection for all updates (no reconnect overhead) |
| **Standard protocol** | Widely supported by browsers and libraries |

#### Key CS Concepts

- **WebSocket Protocol**: Full-duplex communication over a single TCP connection
- **HTTP Upgrade**: Initial handshake uses HTTP, then upgrades to WebSocket
- **Connection Lifecycle**: Open → communicating → close (with status codes)

---

### 5.6 httpx

| | |
|---|---|
| **Version** | 0.28.1 |
| **Package** | `httpx` |
| **Category** | Async HTTP Client |
| **Website** | https://www.python-httpx.org |

#### What It Is

httpx is a fully-featured HTTP client for Python 3, supporting both synchronous and asynchronous requests. It's the async equivalent of the `requests` library.

#### How It's Used in HarborFlow

**AI Provider Calls** (`ai_assistant.py`):
```python
import httpx

async def call_llm(messages: list, tools: list) -> dict:
    async with httpx.AsyncClient(timeout=30.0) as client:
        response = await client.post(
            f"{provider_base_url}/chat/completions",
            headers={"Authorization": f"Bearer {api_key}"},
            json={
                "model": model,
                "messages": messages,
                "tools": tools,
            },
        )
        return response.json()
```

**Multi-Provider Support:**
- Groq: `https://api.groq.com/openai/v1`
- Gemini: `https://generativelanguage.googleapis.com/v1beta/openai`
- OpenRouter: `https://openrouter.ai/api/v1`
- OpenAI: `https://api.openai.com/v1`

#### Why httpx Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Async native** | `httpx.AsyncClient` works with `async/await` |
| **FastAPI ecosystem** | Standard HTTP client in the FastAPI community |
| **Connection pooling** | Reuses TCP connections for multiple requests |
| **Timeout support** | Configurable per-request timeouts |
| **HTTP/2 support** | Can use HTTP/2 for multiplexed connections |

#### Alternatives Considered

- **requests**: Synchronous only — would block the event loop
- **aiohttp**: Async but more complex API, less maintained than httpx
- **urllib3**: Low-level, no async support

---

### 5.7 python-dotenv

| | |
|---|---|
| **Version** | 1.2.2 |
| **Package** | `python-dotenv` |
| **Category** | Environment Configuration |
| **Website** | https://github.com/theskumar/python-dotenv |

#### What It Is

python-dotenv reads key-value pairs from a `.env` file and sets them as environment variables in Python. This follows the Twelve-Factor App methodology for configuration.

#### How It's Used in HarborFlow

**Backend `.env` file** (`backend/.env`):
```bash
AUTH_REQUIRED=false
AUTH_ADMIN_USER=admin
AUTH_ADMIN_PASSWORD=changeme
AUTH_SECRET=your-secret-key-here

GROQ_API_KEY=gsk_...
GEMINI_API_KEY=AI...
OPENAI_API_KEY=sk-...

CORS_ORIGINS=*
PORT=8000
```

**Loading** (`main.py`):
```python
from dotenv import load_dotenv
load_dotenv()  # Loads backend/.env into os.environ
```

**Usage**:
```python
import os

AUTH_REQUIRED = os.getenv("AUTH_REQUIRED", "false").lower() == "true"
AUTH_SECRET = os.getenv("AUTH_SECRET", "change-me-in-production")
GROQ_API_KEY = os.getenv("GROQ_API_KEY")
```

#### Why python-dotenv Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Security** | Secrets stay in `.env` files, not in code |
| **Simplicity** | One line to load all config |
| **12-Factor App** | Configuration via environment variables is a best practice |
| **No config files** | No YAML/TOML/JSON config files to manage |
| **Git-friendly** | `.env` is in `.gitignore` — never committed |

#### Key CS Concepts

- **Environment Variables**: OS-level key-value pairs for configuration
- **12-Factor App**: Methodology for building modern, scalable applications
- **Secrets Management**: Keeping sensitive data out of source code

---

## 6. Backend External Systems

These are not Python packages but external software the backend depends on.

---

### 6.1 SWI-Prolog

| | |
|---|---|
| **Version** | System package (`swipl`) |
| **Category** | Logic Programming Language |
| **Website** | https://www.swi-prolog.org |

#### What It Is

SWI-Prolog is a free, open-source implementation of the Prolog programming language. Prolog is a logic programming language used for artificial intelligence, expert systems, and symbolic reasoning.

#### How It's Used in HarborFlow

The Prolog dispatch knowledge base (`backend/prolog_kb/dispatch.pl`, 185 lines) defines rules for task-to-AGV assignment:

```prolog
% Which AGVs may take a task
eligible(agv) :-
    agv_status(agv, idle),
    agv_battery(agv, B),
    B > battery_threshold.

% Effective distance + congestion penalty
cost(agv, Task, EffectiveCost) :-
    agv_node(agv, Node),
    task_pickup(Task, Pickup),
    graph_distance(Node, Pickup, Dist),
    edge_congestion(Node, Pickup, Congestion),
    EffectiveCost is Dist + Congestion * congestion_penalty_per.

% Find the best AGV for a task
best_agv(Task, Winner, Reason) :-
    findall(Cost-AGV, (eligible(AGV), cost(AGV, Task, Cost)), Candidates),
    sort(Candidates, [BestCost-Winner | _]),
    % Tie-break by battery
    (   candidates_with_same_cost(BestCost, Candidates, Multiple)
    ->  highest_battery(Multiple, Winner),
        Reason = tie_break_battery
    ;   Reason = nearest
    ).
```

**Python Bridge** (`backend/prolog.py`):
```python
class PrologDispatcher:
    def dispatch_round(self) -> dict:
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

**Explainability**: Every dispatch decision carries a grounded rule chain:
```json
{
  "task_id": "T-001",
  "agv_id": "AGV-3",
  "effective_cost": 15.2,
  "why": "nearest",
  "reasoning": "AGV-3 was the closest idle AGV to pickup node QC-1"
}
```

#### Why SWI-Prolog Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Declarative** | Rules express "what" not "how" — easier to reason about |
| **Explainable AI** | Every decision carries a proof tree |
| **Tunable** | Runtime-adjustable parameters (congestion penalty) |
| **Separate concerns** | Dispatch logic isolated from simulation code |
| **Academic value** | Demonstrates logic programming in a modern system |
| **Graceful degradation** | Falls back to Python if `swipl` unavailable |

#### Alternatives Considered

- **Python rules engine**: Less expressive, no built-in explainability
- **Drools**: Java-based, heavyweight for this use case
- **ML-based dispatch**: Black-box, no explainability, requires training data

#### Key CS Concepts

- **Logic Programming**: Declarative paradigm where programs are expressed as logical rules
- **Unification**: Pattern matching and variable binding in Prolog
- **Backtracking**: Prolog's search strategy for finding solutions
- **SLD Resolution**: The inference engine that Prolog uses to prove queries
- **Explainable AI (XAI)**: AI systems that provide human-interpretable explanations

---

### 6.2 SQLite

| | |
|---|---|
| **Version** | stdlib (`sqlite3` module) |
| **Category** | Embedded Database |
| **Website** | https://sqlite.org |

#### What It Is

SQLite is a C-language library that implements a small, fast, self-contained, high-reliability, full-featured SQL database engine. It's the most used database engine in the world (built into every smartphone, browser, and OS).

#### How It's Used in HarborFlow

**Database File**: `backend/scenario_data/scenarios.db`

**Schema**:
```sql
CREATE TABLE scenarios (
    id TEXT PRIMARY KEY,
    name TEXT,
    spec_json TEXT,         -- JSON serialized ScenarioSpec
    created_at REAL         -- Unix timestamp
);

CREATE TABLE results (
    id TEXT PRIMARY KEY,
    scenario_id TEXT,        -- FK to scenarios
    result_json TEXT,        -- JSON serialized ScenarioResult
    created_at REAL,
    FOREIGN KEY (scenario_id) REFERENCES scenarios(id) ON DELETE CASCADE
);
```

**Configuration**:
```python
conn.execute("PRAGMA journal_mode=WAL")       # Write-Ahead Logging
conn.execute("PRAGMA foreign_keys=ON")         # Enable FK enforcement
conn.execute("PRAGMA busy_timeout=5000")       # 5s wait on lock
```

**Thread Safety**:
```python
import threading
_db_lock = threading.Lock()

class _ConnProxy:
    def __enter__(self):
        self._lock.acquire()
        self._conn = get_db()
        return self._conn
    
    def __exit__(self, *args):
        self._conn.close()
        self._lock.release()
```

#### Why SQLite Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Zero config** | No server to install, configure, or manage |
| **File-based** | Single file (`scenarios.db`) — easy to backup, copy, version |
| **WAL mode** | Concurrent reads while writing — good for web servers |
| **Embedded** | Runs in the same process as the application |
| **Reliable** | ACID compliant, crash-safe |
| **Performance** | Very fast for single-server workloads |
| **Portability** | Works on any OS, any architecture |

#### Alternatives Considered

- **PostgreSQL**: More features but requires separate server, overkill for 2 tables
- **MySQL**: Similar to PostgreSQL — unnecessary operational overhead
- **Redis**: In-memory, fast but no SQL support, data loss on restart
- **MongoDB**: Document store but requires separate server, no ACID

#### Key CS Concepts

- **ACID**: Atomicity, Consistency, Isolation, Durability — database transaction properties
- **WAL (Write-Ahead Logging)**: Allows concurrent reads during writes
- **Foreign Keys**: Referential integrity between tables
- **SQL**: Structured Query Language for data manipulation

---

## 7. Infrastructure & Deployment

---

### 7.1 Docker

| | |
|---|---|
| **Category** | Containerization Platform |
| **Website** | https://docker.com |

#### What It Is

Docker is a platform for developing, shipping, and running applications in isolated containers. A container bundles the application with all its dependencies, ensuring it runs consistently across environments.

#### How It's Used in HarborFlow

**Multi-Stage Dockerfile**:
```dockerfile
# Stage 1: Build frontend
FROM node:20-alpine AS frontend
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Backend runtime
FROM python:3.12-slim

# Install SWI-Prolog
RUN apt-get update \
    && apt-get install -y --no-install-recommends swi-prolog \
    && rm -rf /var/lib/apt/lists/*

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1

WORKDIR /app
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt
COPY backend/ ./backend/
COPY --from=frontend /app/frontend/dist ./frontend/dist

ENV PORT=8000
EXPOSE 8000
CMD ["sh", "-c", "uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
```

**Multi-Stage Build Benefits:**
- **Stage 1**: Node.js 20 Alpine — small image for building frontend (~150MB)
- **Stage 2**: Python 3.12 Slim — production image with only runtime dependencies
- **Final image**: No Node.js, no npm, no build tools — just Python + FastAPI + built frontend

#### Why Docker Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Consistency** | "Works on my machine" → works everywhere |
| **Isolation** | App dependencies don't conflict with host |
| **Reproducibility** | Same image in dev, staging, production |
| **Multi-stage** | Small production images by excluding build tools |
| **Industry standard** | Supported by all cloud platforms |

---

### 7.2 Alpine Linux

| | |
|---|---|
| **Version** | Used in `node:20-alpine` |
| **Category** | Minimal Linux Distribution |

#### What It Is

Alpine Linux is a security-oriented, lightweight Linux distribution. The Docker `node:20-alpine` image uses Alpine as the base, resulting in a much smaller image (~50MB vs ~350MB for full Debian).

#### How It's Used in HarborFlow

```dockerfile
FROM node:20-alpine AS frontend  # ~50MB base image
```

Used only in Stage 1 (frontend build) to minimize the build image size.

---

### 7.3 Railway

| | |
|---|---|
| **Category** | Cloud Deployment Platform |
| **Website** | https://railway.app |

#### What It Is

Railway is a cloud platform for deploying applications. It supports Docker deployments, auto-scaling, custom domains, and environment variables.

#### How It's Used in HarborFlow

**Configuration** (`railway.json`):
```json
{
  "$schema": "https://railway.app/railway.schema.json",
  "build": {
    "builder": "DOCKERFILE",
    "dockerfilePath": "Dockerfile"
  },
  "deploy": {
    "restartPolicyType": "ON_FAILURE",
    "restartPolicyMaxRetries": 10,
    "healthcheckPath": "/api/health",
    "healthcheckTimeout": 120
  }
}
```

**Features Used:**
- Docker-based deployment
- Health checks (`/api/health`)
- Auto-restart on failure (max 10 retries)
- `$PORT` injection (Railway assigns the port)

#### Why Railway Was Chosen

| Advantage | Explanation |
|-----------|-------------|
| **Simplicity** | Deploy with one command or git push |
| **Docker support** | Uses our existing Dockerfile |
| **Free tier** | Sufficient for development and demos |
| **Auto-scaling** | Handles traffic spikes automatically |
| **Environment variables** | Easy configuration management |

---

### 7.4 Node.js 20

| | |
|---|---|
| **Version** | 20 (Alpine variant) |
| **Category** | JavaScript Runtime |
| **Website** | https://nodejs.org |

#### What It Is

Node.js is a JavaScript runtime built on Chrome's V8 engine. In HarborFlow, it's used **only** in Docker Stage 1 to build the React frontend.

#### How It's Used in HarborFlow

```dockerfile
FROM node:20-alpine AS frontend
RUN npm ci          # Install frontend dependencies
RUN npm run build   # Build production bundle
```

Node.js is **not** part of the production runtime — it's only needed for the build step.

---

### 7.5 Bash

| | |
|---|---|
| **Category** | Shell Scripting |

#### How It's Used in HarborFlow

**`start.sh`** — Development startup script:
```bash
#!/bin/bash
set -e

# Start backend
source backend/.venv/bin/activate
uvicorn backend.main:app --host 0.0.0.0 --port 8000 --reload &
BACKEND_PID=$!

# Start frontend
npm run dev --prefix frontend &
FRONTEND_PID=$!

# Cleanup on Ctrl+C
trap "kill $BACKEND_PID $FRONTEND_PID 2>/dev; exit" SIGINT SIGTERM
wait
```

Starts both backend and frontend concurrently, with cleanup on exit.

---

## 8. Custom Typography

HarborFlow uses three custom font families for a distinctive visual identity.

---

### 8.1 NType 82

| | |
|---|---|
| **File** | `NType82-Regular.otf`, `NType82-Headline.otf` |
| **Type** | Sans-serif (Neue Haas Grotesk revival) |
| **Weights** | 400 (Regular), 700 (Headline) |
| **CSS Variable** | `--font-sans` |

A geometric sans-serif typeface inspired by Neue Haas Grotesk (the precursor to Helvetica). Used for body text and headings throughout the application.

### 8.2 NType 82 Mono

| | |
|---|---|
| **File** | `NType82Mono-Regular.otf` |
| **Type** | Monospace |
| **CSS Variable** | `--font-mono` |

The monospaced variant of NType 82. Used for technical data, code, IDs, timestamps, and status labels.

### 8.3 Ndot 57

| | |
|---|---|
| **File** | `Ndot57-Regular.otf` |
| **Type** | Dot matrix display font |
| **CSS Variable** | `--font-dot` |

A dot-matrix style font inspired by retro digital displays. Used for large numbers, KPI values, and prominent display text. Gives the dashboard a "control room" aesthetic.

```css
/* Font application */
--font-sans: "NType 82", "Inter", ui-sans-serif, system-ui, sans-serif;
--font-mono: "Ndot 57", "NType 82 Mono", ui-monospace, SFMono-Regular, monospace;
--font-dot: "Ndot 57", "NType 82 Mono", monospace;
```

---

## 9. Browser APIs & Standards

---

### 9.1 WebSocket API

| | |
|---|---|
| **Standard** | W3C WebSocket API |
| **Used In** | `src/hooks/useWebSocket.ts` |

#### How It's Used

```typescript
const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
const ws = new WebSocket(`${protocol}//${window.location.host}/ws${authQuery}`);

ws.onmessage = (event) => {
  const data = JSON.parse(event.data);
  if (data.type === "state_update") {
    useStore.getState().setFleet(data.fleet.agvs);
  }
};

ws.onclose = (event) => {
  if (event.code === 4401) {
    useAuth.getState().logout(); // Token expired
  } else {
    setTimeout(connect, 2000); // Auto-reconnect
  }
};
```

The WebSocket API is the browser's native interface for real-time bidirectional communication.

---

### 9.2 WebGL

| | |
|---|---|
| **Standard** | WebGL 1.0 / 2.0 (Khronos Group) |
| **Used Via** | Three.js |

WebGL provides hardware-accelerated 3D graphics in the browser without plugins. Three.js abstracts the raw WebGL API into a higher-level scene graph.

**In HarborFlow**: Powers the 3D port facility visualization (AGVs, cranes, water, sky, bloom effects).

---

### 9.3 CSS Custom Properties

| | |
|---|---|
| **Standard** | CSS Variables (W3C CSS Custom Properties) |
| **Used In** | `src/index.css`, all components |

#### How It's Used

```css
/* Define variables */
:root {
  --color-accent: #6d6ee8;
  --color-ink: #0f172a;
  --color-canvas: #eef4fb;
}

/* Use variables */
.card {
  background: var(--color-card);
  border-color: var(--color-line);
}

/* Override per scheme */
[data-scheme="deep-harbor"] {
  --color-accent: #0a8f66;
}

/* Dark mode overrides */
.dark {
  --color-canvas: #0b1024;
  --color-ink: #e6edf7;
}
```

CSS Custom Properties enable **runtime theming** — switching color schemes doesn't require page reload, just changing attribute values on `<html>`.

---

### 9.4 ES Modules

| | |
|---|---|
| **Standard** | ECMAScript Modules (ESM) |
| **Used In** | All frontend JavaScript/TypeScript files |

#### How It's Used

```typescript
// Import syntax
import { useStore } from "./stores/useStore";
import { apiReq } from "./api/request";
import type { AGV } from "./types";

// Export syntax
export default function FleetView() { ... }
export { apiReq };
```

**`"type": "module"`** in `package.json` enables native ES module support in Node.js and the browser.

---

### 9.5 Fetch API

| | |
|---|---|
| **Standard** | Fetch Living Standard (WHATWG) |
| **Used In** | `src/api/request.ts` |

#### How It's Used

```typescript
export async function apiReq<T>(url: string, init?: RequestInit): Promise<T> {
  const token = useAuth.getState().token;
  const headers = new Headers(init?.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  
  const res = await fetch(url, { ...init, headers });
  
  if (res.status === 401) {
    useAuth.getState().logout();
    throw new Error("Unauthorized");
  }
  
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}
```

The Fetch API is the browser's built-in HTTP client, replacing the older `XMLHttpRequest`.

---

### 9.6 localStorage / sessionStorage

| | |
|---|---|
| **Standard** | Web Storage API (W3C) |
| **Used In** | `src/stores/useAuth.ts`, `src/helpers/scheme.ts` |

#### How It's Used

**Auth Token Persistence**:
```typescript
// Save token
localStorage.setItem("harborflow-token", token);

// Load token on startup
const token = localStorage.getItem("harborflow-token");
```

**Color Scheme Persistence**:
```typescript
localStorage.setItem("harborflow-scheme", scheme);
const saved = localStorage.getItem("harborflow-scheme");
```

**localStorage** persists across browser sessions. **sessionStorage** is cleared when the tab closes.

---

## 10. Protocols

---

### 10.1 HTTP / HTTPS

| | |
|---|---|
| **Ports** | 8000 (backend), 5173 (dev frontend) |
| **Used For** | REST API calls, SPA serving |

All REST API communication uses HTTP/HTTPS. In production, the backend serves both the API (`/api/*`) and the built React frontend (`/`).

---

### 10.2 WebSocket (ws / wss)

| | |
|---|---|
| **Endpoint** | `/ws` |
| **Used For** | Real-time state updates (10 Hz) |

WebSocket connections use `ws://` (development) or `wss://` (production/HTTPS). The protocol upgrades from HTTP and maintains a persistent bidirectional connection.

---

### 10.3 ASGI

| | |
|---|---|
| **Standard** | Asynchronous Server Gateway Interface |
| **Used By** | FastAPI + Uvicorn |

ASGI is Python's standard for async web servers. It extends WSGI (synchronous) to support:
- WebSocket connections
- Long-lived connections
- Async request handling

FastAPI is an ASGI framework; Uvicorn is an ASGI server.

---

## 11. Complete Technology Summary Table

| # | Technology | Version | Category | Layer |
|---|-----------|---------|----------|-------|
| 1 | React | 19.2.7 | UI Framework | Frontend |
| 2 | React DOM | 19.2.7 | DOM Renderer | Frontend |
| 3 | Zustand | 5.0.14 | State Management | Frontend |
| 4 | Three.js | 0.185.1 | 3D Graphics | Frontend |
| 5 | Framer Motion | 12.43.0 | Animation | Frontend |
| 6 | Lucide React | 1.25.0 | Icons | Frontend |
| 7 | Vite | 8.1.1 | Build Tool | Frontend Tooling |
| 8 | TypeScript | ~6.0.2 | Type System | Frontend Tooling |
| 9 | Tailwind CSS | 4.3.3 | CSS Framework | Frontend Tooling |
| 10 | @tailwindcss/vite | 4.3.3 | Build Plugin | Frontend Tooling |
| 11 | @vitejs/plugin-react | 6.0.3 | Build Plugin | Frontend Tooling |
| 12 | OxLint | 1.71.0 | Linter | Frontend Tooling |
| 13 | npm | (bundled) | Package Manager | Frontend Tooling |
| 14 | Python | 3.12 | Programming Language | Backend |
| 15 | FastAPI | 0.115.6 | Web Framework | Backend |
| 16 | Uvicorn | 0.34.0 | ASGI Server | Backend |
| 17 | Pydantic | 2.10.5 | Data Validation | Backend |
| 18 | WebSockets | 14.2 | WebSocket Library | Backend |
| 19 | httpx | 0.28.1 | Async HTTP Client | Backend |
| 20 | python-dotenv | 1.2.2 | Environment Config | Backend |
| 21 | SWI-Prolog | (system) | Logic Programming | Backend External |
| 22 | SQLite | (stdlib) | Database | Backend External |
| 23 | Docker | (latest) | Containerization | Infrastructure |
| 24 | Alpine Linux | (latest) | Minimal Linux | Infrastructure |
| 25 | Railway | (latest) | Cloud Platform | Infrastructure |
| 26 | Node.js | 20 | JS Runtime (build) | Infrastructure |
| 27 | Bash | (system) | Shell Scripting | Infrastructure |
| 28 | NType 82 | — | Sans-serif Font | Typography |
| 29 | NType 82 Mono | — | Monospace Font | Typography |
| 30 | Ndot 57 | — | Dot Matrix Font | Typography |

---

## 12. Why These Choices? — Architectural Rationale

### Overall Design Philosophy

HarborFlow's technology choices reflect three core principles:

1. **Developer Experience**: Fast iteration cycles (Vite HMR, FastAPI auto-docs, TypeScript autocomplete)
2. **Performance at Scale**: 10 Hz real-time updates require efficient state management (Zustand selectors) and non-blocking I/O (async Python)
3. **Academic Value**: Demonstrates diverse CS concepts — logic programming (Prolog), graph algorithms (A*), 3D graphics (Three.js), real-time systems (WebSocket)

### Frontend Architecture Decisions

| Decision | Rationale |
|----------|-----------|
| **React over Vue/Svelte** | Largest ecosystem, most community support for 3D integration |
| **Zustand over Redux** | 10 Hz updates require selector subscriptions — Zustand's API makes this natural |
| **No Router** | Single-page dashboard with no URL-routable pages |
| **Three.js over Babylon.js** | Larger ecosystem, more examples, better documentation |
| **Tailwind over CSS Modules** | Faster development, consistent design system, CSS custom properties for 6 themes |
| **Vite over Webpack** | 10-100x faster HMR, simpler configuration, native ES modules |
| **OxLint over ESLint** | 50-100x faster linting, Rust-based |

### Backend Architecture Decisions

| Decision | Rationale |
|----------|-----------|
| **FastAPI over Flask** | Native async, automatic docs, Pydantic validation |
| **Python over Node.js** | Richer stdlib (sqlite3, hashlib, subprocess, heapq) |
| **SQLite over PostgreSQL** | Zero-config, sufficient for 2 tables, WAL mode for concurrency |
| **Custom JWT over PyJWT** | No external dependency, sufficient for single-admin system |
| **Prolog over Python rules** | Declarative, explainable, academically interesting |
| **In-memory simulation** | 10 Hz updates require sub-100ms latency |
| **No ORM** | Only 2 tables, simple queries, minimal dependencies |

### Infrastructure Decisions

| Decision | Rationale |
|----------|-----------|
| **Docker multi-stage** | Small production image (~200MB) by excluding build tools |
| **Railway** | Simple deployment, Docker support, free tier for demos |
| **Single-service** | Frontend served by FastAPI — no separate hosting needed |

---

*Last updated: September 2026*
*HarborFlow v0.1.0*
