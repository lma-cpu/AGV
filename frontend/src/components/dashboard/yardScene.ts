import * as THREE from "three";
// TODO(#24): Export a dispose() function to clean up textures/geometries on HMR.
// Module-level Three.js objects (textures, materials) are never freed on hot reload.
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { BLOCK_AREAS, toWorld } from "../../helpers/yard";
import type { GraphNode, TasksData, ContainerState } from "../../types";
import type { AgvMotionState } from "../../hooks/useFleetState";

/* ------------------------------------------------------------------ */
/* Layout constants (mirror the 2D hero / graph coordinates)            */
/* ------------------------------------------------------------------ */

const BLOCK_RACKS = [
  { bx: 100, by: 180, label: "A" },
  { bx: 350, by: 180, label: "B" },
  { bx: 600, by: 180, label: "C" },
  { bx: 100, by: 320, label: "D" },
  { bx: 350, by: 320, label: "E" },
  { bx: 600, by: 320, label: "F" },
];

const CRANE_XS = [200, 500, 800];

/* World positions for block entry nodes (where container count labels sit). */
const BLOCK_ENTRY_POSITIONS: Record<string, { x: number; z: number }> = {
  "a-entry": { x: 140, z: 175 },
  "b-entry": { x: 390, z: 175 },
  "c-entry": { x: 640, z: 175 },
  "d-entry": { x: 140, z: 415 },
  "e-entry": { x: 390, z: 415 },
  "f-entry": { x: 640, z: 415 },
};

/* Container yard stack footprint (inside the yard facility platform at
 * x 400..510, z 492..534 — 2 columns × 2 rows, 2 high). */
const YARD_CONTAINERS = [
  { x: 412, y: 503 },
  { x: 436, y: 503 },
  { x: 412, y: 524 },
  { x: 436, y: 524 },
];

/* Decorative loose stacks on the empty apron between the block rows and the
 * southern CS lane — placed clear of every road so nothing sits on traffic. */
const SCATTERED_CONTAINERS = [
  { x: 215, y: 355 },
  { x: 300, y: 355 },
  { x: 470, y: 355 },
  { x: 720, y: 355 },
];

/* Existing palette, kept in sync with the 2D renders */
const COLORS = {
  ground: 0xe2ebf6,
  road: 0xd2dfee,
  roadStroke: 0xbad0e6,
  apron: 0xd8e6f4,
  blockBase: 0xdfe9f4,
  craneLight: 0xb9cce3,
  craneMid: 0x9fb8d3,
  craneDark: 0x8aa6c6,
  charge: 0x34d399,
  gate: 0xf59e0b,
  yard: 0x6366f1,
  cab: 0x0f2744,
} as const;

const CONTAINER_COLORS = [0x94b2e0, 0xe09b73, 0x97c9a9, 0xddb57e];

/* Corrugated-siding texture shared by every container box. Drawn in grayscale
 * so per-instance `instanceColor` (and material color) tints it naturally. */
let containerTexture: THREE.CanvasTexture | null = null;
function makeContainerTexture(): THREE.CanvasTexture {
  if (containerTexture) return containerTexture;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#eef2f7";
  ctx.fillRect(0, 0, 256, 256);

  /* Vertical corrugation ribs + soft highlights. */
  for (let x = 8; x < 256; x += 20) {
    ctx.fillStyle = "rgba(90,110,135,0.35)";
    ctx.fillRect(x, 0, 5, 256);
    ctx.fillStyle = "rgba(255,255,255,0.5)";
    ctx.fillRect(x + 5, 0, 3, 256);
  }

  /* Corner posts / end-frame. */
  ctx.fillStyle = "rgba(70,85,105,0.55)";
  ctx.fillRect(0, 0, 14, 256);
  ctx.fillRect(242, 0, 14, 256);

  /* Horizontal rail lines at top and bottom. */
  ctx.fillStyle = "rgba(70,85,105,0.45)";
  ctx.fillRect(0, 0, 256, 10);
  ctx.fillRect(0, 246, 256, 10);

  /* Small label plate so the faces read as shipping containers. */
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(150, 96, 66, 56);
  ctx.fillStyle = "#c8d2de";
  ctx.fillRect(156, 104, 54, 22);
  ctx.fillRect(156, 134, 54, 12);
  ctx.strokeStyle = "rgba(70,85,105,0.4)";
  ctx.lineWidth = 3;
  ctx.strokeRect(150, 96, 66, 56);

  containerTexture = new THREE.CanvasTexture(c);
  containerTexture.colorSpace = THREE.SRGBColorSpace;
  containerTexture.anisotropy = 8;
  return containerTexture;
}

/* Painted container-bay grid drawn on top of each storage block. */
let bayTexture: THREE.CanvasTexture | null = null;
function makeBayTexture(): THREE.CanvasTexture {
  if (bayTexture) return bayTexture;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 256, 256);

  /* 3x3 bay grid, each cell ~85px, with a small row label. */
  const cell = 256 / 3;
  ctx.strokeStyle = "rgba(255,255,255,0.75)";
  ctx.lineWidth = 4;
  for (let i = 0; i <= 3; i++) {
    ctx.beginPath();
    ctx.moveTo(i * cell, 0);
    ctx.lineTo(i * cell, 256);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i * cell);
    ctx.lineTo(256, i * cell);
    ctx.stroke();
  }
  ctx.strokeStyle = "rgba(255,255,255,0.5)";
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, 252, 252);
  ctx.fillStyle = "rgba(255,255,255,0.6)";
  ctx.font = "28px monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  for (let r = 0; r < 3; r++) {
    for (let col = 0; col < 3; col++) {
      ctx.fillText(String.fromCharCode(65 + r) + (col + 1), col * cell + cell / 2, r * cell + cell / 2);
    }
  }

  bayTexture = new THREE.CanvasTexture(c);
  bayTexture.colorSpace = THREE.SRGBColorSpace;
  bayTexture.anisotropy = 8;
  return bayTexture;
}

/* Subtle asphalt noise for the main ground apron. */
let asphaltTexture: THREE.CanvasTexture | null = null;
function makeAsphaltTexture(): THREE.CanvasTexture {
  if (asphaltTexture) return asphaltTexture;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 900; i++) {
    ctx.fillStyle = `rgba(0,0,0,${(Math.random() * 0.05 + 0.02).toFixed(3)})`;
    ctx.fillRect(Math.random() * 256, Math.random() * 256, 2 + Math.random() * 3, 2 + Math.random() * 3);
  }
  asphaltTexture = new THREE.CanvasTexture(c);
  asphaltTexture.colorSpace = THREE.SRGBColorSpace;
  asphaltTexture.wrapS = asphaltTexture.wrapT = THREE.RepeatWrapping;
  asphaltTexture.repeat.set(14, 9);
  asphaltTexture.anisotropy = 8;
  return asphaltTexture;
}

/* Painted ship-name lettering was removed — bare hull looks cleaner. */

/* Soft white-foam texture (bright centre fading to transparent) for vessel
 * wakes and hull waterlines. */
let foamTexture: THREE.CanvasTexture | null = null;
function makeFoamTexture(): THREE.CanvasTexture {
  if (foamTexture) return foamTexture;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 128, 256);
  const grad = ctx.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, "rgba(255,255,255,0)");
  grad.addColorStop(0.3, "rgba(255,255,255,0.45)");
  grad.addColorStop(0.55, "rgba(255,255,255,0.95)");
  grad.addColorStop(0.75, "rgba(255,255,255,0.85)");
  grad.addColorStop(1, "rgba(255,255,255,0.35)");
  ctx.fillStyle = grad;
  for (let i = 0; i < 90; i++) {
    ctx.beginPath();
    ctx.arc(Math.random() * 128, Math.random() * 256, 2 + Math.random() * 5, 0, Math.PI * 2);
    ctx.fill();
  }
  foamTexture = new THREE.CanvasTexture(c);
  foamTexture.colorSpace = THREE.SRGBColorSpace;
  return foamTexture;
}

let glowTexture: THREE.CanvasTexture | null = null;
function makeGlowTexture(): THREE.CanvasTexture {
  if (glowTexture) return glowTexture;
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 128, 128);
  const grad = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.25, "rgba(255,255,255,0.55)");
  grad.addColorStop(0.6, "rgba(255,255,255,0.14)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  glowTexture = new THREE.CanvasTexture(c);
  glowTexture.colorSpace = THREE.SRGBColorSpace;
  return glowTexture;
}

let padTexture: THREE.CanvasTexture | null = null;
function makePadTexture(): THREE.CanvasTexture {
  if (padTexture) return padTexture;
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 192;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 256, 192);
  ctx.strokeStyle = "rgba(255,255,255,0.95)";
  ctx.lineWidth = 9;
  ctx.strokeRect(14, 14, 228, 164);
  ctx.lineWidth = 4;
  ctx.strokeRect(30, 30, 196, 132);
  ctx.fillStyle = "rgba(255,255,255,0.95)";
  ctx.font = "bold 40px Menlo, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText("CHARGE", 128, 80);
  ctx.font = "bold 24px Menlo, monospace";
  ctx.fillText("BAY", 128, 124);
  ctx.lineWidth = 7;
  const t = 24;
  const corners: [number, number, number, number][] = [
    [14, 14, 1, 1], [242, 14, -1, 1], [14, 178, 1, -1], [242, 178, -1, -1],
  ];
  for (const [sx, sy, dx, dy] of corners) {
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + dx * t, sy);
    ctx.lineTo(sx + dx * t, sy + dy * t);
    ctx.stroke();
  }
  padTexture = new THREE.CanvasTexture(c);
  padTexture.colorSpace = THREE.SRGBColorSpace;
  return padTexture;
}

/* Dark "control room" variant of the ground palette */
const COLORS_DARK = {
  /* Ground blends into the dashboard canvas (--color-canvas: #0b1424). */
  ground: 0x0b1424,
  road: 0x1a2838,
  roadStroke: 0x2c3f57,
  apron: 0x142033,
  blockBase: 0x16253b,
  craneLight: 0x2e415e,
  craneMid: 0x26384f,
  craneDark: 0x1e2e44,
} as const;

const AGV_BODY_GEO = new THREE.BoxGeometry(9, 4, 13);
const AGV_CAB_GEO = new THREE.BoxGeometry(4, 3, 3.5);
/* Container riding on an AGV: long axis along the vehicle (z), overhanging width. */
const AGV_LOAD_GEO = new THREE.BoxGeometry(10, 3, 14);
const AGV_RING_GEO = new THREE.RingGeometry(4.5, 6, 32);
const AGV_WHEEL_GEO = (() => {
  const g = new THREE.CylinderGeometry(1.6, 1.6, 1.1, 14);
  g.rotateZ(Math.PI / 2);
  return g;
})();
const LIGHT_GEO = new THREE.BoxGeometry(1.2, 0.8, 0.3);
const BRAKE_GEO = new THREE.BoxGeometry(2.2, 0.8, 0.4);
const BEAD_GEO = new THREE.SphereGeometry(2, 14, 14);
const RING_PULSE_GEO = new THREE.RingGeometry(0.9, 1.35, 32);
/* Pickup / dropoff task markers: a ground ring + a floating beacon. */
const TASK_RING_GEO = new THREE.RingGeometry(4, 5, 40);
const TASK_BEACON_GEO = new THREE.CylinderGeometry(0.9, 0.9, 6, 10);
const TASK_GLOBE_GEO = new THREE.SphereGeometry(2.2, 16, 16);
const TRAIL_POINTS = 18;
const FX_N = 14;

/* QC load-cycle animation.
 * Two-axis transfer: the trolley sweeps from over the ship deck (world z≈6)
 * to the shore-side set position over the apron/AGV lane (world z=40+), so the
 * crane can hand a container between the deck and a waiting AGV / lane stack.
 * Deck and shore positions are grounded in local (crane-group) coordinates. */
const QC_BOOM_Z = -34; /* boom local z over the ship (world z=6) */
const QC_SHORE_Z = 9;  /* boom local z over the apron set position (world z=49), clear of the rail bed */
const QC_CYCLE = 7;
const QC_DECK_X = 48; /* trolley x above the ship deck (local) */
const QC_SHORE_X = -34; /* trolley x above the shore-side set position (local) */
const QC_DECK_Y = 16; /* hook height when grabbing/placing on deck (world, pre-bob) */
const QC_SHORE_Y = 5; /* hook height when grabbing/placing on the shore stack (world) */
const QC_LIFT_Y = 40; /* hook height while carrying */
const QC_BOX_GEO = new THREE.BoxGeometry(14, 3, 10);
const QC_STACK_MAX = 3; /* max height of a grounded deck / shore transfer stack */
const QC_GANTRY_RANGE = 40; /* quay cranes reposition up to one deck bay each way (±bay pitch) */

const CRANE_BODY_GEO = new THREE.BoxGeometry(9, 4, 17);
const CRANE_MAST_GEO = new THREE.BoxGeometry(2.5, 10, 2.5);
const CRANE_BOOM_GEO = new THREE.BoxGeometry(2.2, 2.2, 14);
const CRANE_HOOK_GEO = new THREE.CylinderGeometry(1.7, 1.7, 4, 12);
const CRANE_CABLE_GEO = new THREE.BoxGeometry(0.6, 0.6, 1);

/* Backend broadcasts a snapshot every ~100 ms; interpolate across that window. */
const BROADCAST_MS = 100;
/* Where a towed/disabled AGV is drawn relative to its rescue crane (world units). */
const TOW_OFFSET = 26;

const DEFAULT_TARGET = new THREE.Vector3(500, 0, 280);
const DEFAULT_DISTANCE = 1150;
const DEFAULT_POLAR = THREE.MathUtils.degToRad(55);
const DEFAULT_AZIMUTH = THREE.MathUtils.degToRad(45);

function defaultCameraPosition(): THREE.Vector3 {
  const dir = new THREE.Vector3(
    Math.sin(DEFAULT_POLAR) * Math.cos(DEFAULT_AZIMUTH),
    Math.cos(DEFAULT_POLAR),
    Math.sin(DEFAULT_POLAR) * Math.sin(DEFAULT_AZIMUTH)
  ).multiplyScalar(DEFAULT_DISTANCE);
  return DEFAULT_TARGET.clone().add(dir);
}

/* One-shot guided camera tour across the facility. Each stop holds long
 * enough for the operator to take in that area before gliding to the next. */
const TOUR_STOPS: { pos: THREE.Vector3; target: THREE.Vector3; dwell: number }[] = [
  { pos: new THREE.Vector3(500, 330, 640), target: new THREE.Vector3(500, 0, 300), dwell: 2.4 },
  { pos: new THREE.Vector3(930, 440, -120), target: new THREE.Vector3(500, 0, 260), dwell: 2.8 },
  { pos: new THREE.Vector3(760, 250, 150), target: new THREE.Vector3(620, 0, 280), dwell: 2.2 },
  { pos: new THREE.Vector3(230, 330, 120), target: new THREE.Vector3(350, 0, 260), dwell: 2.6 },
  { pos: new THREE.Vector3(640, 300, 520), target: new THREE.Vector3(500, 0, 430), dwell: 2.2 },
];

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/* ------------------------------------------------------------------ */
/* Shaders (water waves + selective-bloom composite)                    */
/* ------------------------------------------------------------------ */

/* Four Gerstner waves drive the ocean: the vertex displacement, the analytic
 * surface normal, and the crest height all derive from the same sums, so
 * silhouettes, shading and foam stay consistent. */
const GERSTNER = /* glsl */ `
  vec2 waveDir(int i) {
    if (i == 0) return vec2(0.72, 0.69);
    if (i == 1) return vec2(-0.40, 0.92);
    if (i == 2) return vec2(0.95, -0.32);
    return vec2(0.10, -0.99);
  }
  float waveAmp(int i) {
    if (i == 0) return 0.55;
    if (i == 1) return 0.35;
    if (i == 2) return 0.75;
    return 0.22;
  }
  float waveLen(int i) {
    if (i == 0) return 55.0;
    if (i == 1) return 32.0;
    if (i == 2) return 95.0;
    return 20.0;
  }
  float waveSpeed(int i) {
    if (i == 0) return 1.1;
    if (i == 1) return 1.5;
    if (i == 2) return 0.7;
    return 1.9;
  }
  float waveSteep(int i) {
    if (i == 0) return 0.5;
    if (i == 1) return 0.4;
    if (i == 2) return 0.6;
    return 0.3;
  }
  float wavePhase(int i, vec2 p, float t) {
    vec2 d = waveDir(i);
    return (6.28318 / waveLen(i)) * dot(d, p) + waveSpeed(i) * t;
  }
  /* Displace p by the Gerstner sum; returns the surface height at that point. */
  float gerstner(inout vec2 p, float t) {
    vec2 q = p;
    float h = 0.0;
    for (int i = 0; i < 4; i++) {
      vec2 d = waveDir(i);
      float a = waveAmp(i);
      float f = wavePhase(i, q, t);
      p -= waveSteep(i) * a * d * cos(f);
      h += a * sin(f);
    }
    return h;
  }
  /* Analytic surface normal from the Gerstner derivatives. */
  vec3 gerstnerNormal(vec2 p, float t) {
    vec3 n = vec3(0.0, 1.0, 0.0);
    for (int i = 0; i < 4; i++) {
      vec2 d = waveDir(i);
      float w = 6.28318 / waveLen(i);
      float a = waveAmp(i);
      float f = wavePhase(i, p, t);
      float wa = w * a;
      n.x -= d.x * wa * cos(f);
      n.z -= d.y * wa * cos(f);
      n.y -= waveSteep(i) * wa * sin(f);
    }
    return normalize(n);
  }
  /* Undisplaced crest height, used to gate foam near wave tops. */
  float gerstnerHeight(vec2 p, float t) {
    float h = 0.0;
    for (int i = 0; i < 4; i++) {
      h += waveAmp(i) * sin(wavePhase(i, p, t));
    }
    return h;
  }
`;

const WATER_VERT = /* glsl */ `
  ${GERSTNER}
  uniform float uTime;
  varying vec3 vWorldPos;
  void main() {
    vec3 p = position;
    vec2 pxz = p.xz;
    p.y += gerstner(pxz, uTime);
    p.x = pxz.x;
    p.z = pxz.y;
    vWorldPos = (modelMatrix * vec4(p, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const WATER_FRAG = /* glsl */ `
  ${GERSTNER}
  uniform float uTime;
  uniform float uNight;
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uSunDir;
  uniform vec3 uCameraPos;
  varying vec3 vWorldPos;

  void main() {
    vec2 pxz = vWorldPos.xz;
    vec3 n = gerstnerNormal(pxz, uTime);
    vec3 v = normalize(uCameraPos - vWorldPos);
    vec3 r = reflect(-uSunDir, n);
    float spec = pow(max(dot(v, r), 0.0), 90.0) * 1.4;
    float glitter = pow(max(dot(n, uSunDir), 0.0), 42.0) * 0.5;
    float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    float shore = smoothstep(-150.0, 30.0, pxz.y);
    vec3 col = mix(uDeep, uShallow, shore);

    /* Fresnel sky reflection: the sea mirrors a procedural sky gradient plus
     * a sun streak, so it reads as lit water rather than a flat fill. */
    vec3 reflectDir = reflect(-v, n);
    float skyH = clamp(reflectDir.y, 0.0, 1.0);
    vec3 reflCol = mix(
      mix(vec3(0.20, 0.28, 0.40), vec3(0.05, 0.10, 0.24), uNight),
      mix(vec3(0.82, 0.92, 1.00), vec3(0.10, 0.20, 0.36), uNight),
      pow(skyH, 0.55)
    );
    float sunStreak = pow(max(dot(reflectDir, normalize(uSunDir)), 0.0), 260.0);
    reflCol += vec3(1.0, 0.90, 0.70) * sunStreak * 1.5 * (1.0 - uNight);
    col = mix(col, reflCol, fres * 0.55);
    col += vec3(1.0, 0.95, 0.82) * spec * (1.0 - uNight);
    col += vec3(0.7, 0.85, 1.0) * glitter * (1.0 - uNight);

    /* Crest foam: bright streaks where the Gerstner height approaches the
     * theoretical maximum. */
    float foam = smoothstep(0.95, 1.55, gerstnerHeight(pxz, uTime));
    col = mix(col, vec3(0.92, 0.96, 1.0), foam * 0.75);

    /* Fade the water out toward its far and side edges so it melts into the
     * fogged ground apron instead of ending at a sharp rectangle. */
    float edgeFade = smoothstep(-190.0, -110.0, vWorldPos.z)
                 * smoothstep(-90.0, 30.0, vWorldPos.x)
                 * (1.0 - smoothstep(990.0, 1110.0, vWorldPos.x));
    gl_FragColor = vec4(col, 0.94 * clamp(edgeFade, 0.0, 1.0));
  }
`;

/* Port sky dome. Colors are driven by uniforms so the dome always blends with
 * the dashboard canvas (#0b1424 in dark mode), with a soft sun glow that fades
 * at night via uNight. */
const SKY_VERT = /* glsl */ `
  varying vec3 vWorldPos;
  void main() {
    vWorldPos = (modelMatrix * vec4(position, 1.0)).xyz;
    gl_Position = projectionMatrix * viewMatrix * vec4(vWorldPos, 1.0);
  }
`;

const SKY_FRAG = /* glsl */ `
  uniform float uNight;
  uniform vec3 uSunDir;
  uniform vec3 uTop;
  uniform vec3 uHorizon;
  varying vec3 vWorldPos;

  void main() {
    vec3 dir = normalize(vWorldPos);
    float h = clamp(dir.y, 0.0, 1.0);
    vec3 col = mix(uHorizon, uTop, pow(h, 0.55));
    float sunAmt = pow(max(dot(dir, normalize(uSunDir)), 0.0), 90.0);
    col += sunAmt * vec3(1.0, 0.92, 0.74) * (1.0 - uNight);
    gl_FragColor = vec4(col, 1.0);
  }
`;

/* Adds the bloomed glow-layer render target on top of the main scene. */
const AddGlowShader = {
  uniforms: {
    tDiffuse: { value: null },
    tGlow: { value: null },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform sampler2D tGlow;
    varying vec2 vUv;
    void main() {
      vec4 scene = texture2D(tDiffuse, vUv);
      vec4 glow = texture2D(tGlow, vUv);
      gl_FragColor = scene + glow;
    }
  `,
};

/* Film-grain + chromatic aberration + vignette: applied last so the final
 * frame feels like camera footage rather than a sterile render. */
const CinematicShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
    }

    void main() {
      vec2 uv = vUv;
      vec2 center = uv - 0.5;
      float dist = length(center);
      vec2 dir = dist > 0.0001 ? center / dist : vec2(0.0);

      /* Chromatic aberration: red/blue shift outward from the frame center. */
      float shift = 0.0035 * dist * dist;
      float r = texture2D(tDiffuse, uv + dir * shift).r;
      float g = texture2D(tDiffuse, uv).g;
      float b = texture2D(tDiffuse, uv - dir * shift).b;
      vec3 col = vec3(r, g, b);

      /* Film grain (dithers with time so it flickers). */
      float grain = (hash(uv * 240.0 + fract(uTime) * 57.0) - 0.5) * 0.05;
      col += grain;

      /* Vignette: darken the corners. */
      col *= 1.0 - 0.35 * smoothstep(0.35, 0.9, dist);

      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

/* Route dashes with an animatable offset. three r185's LineDashedMaterial only
 * exposes `scale` (no lineDashOffset), so we roll our own with a real uniform
 * and the same fog / tonemapping handling as the built-in dashed shader. */
function makeRouteDashMaterial(color: number, opacity: number): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(color) },
      uOpacity: { value: opacity },
      uDashSize: { value: 8 },
      uGapSize: { value: 5 },
      uDashOffset: { value: 0 },
    },
    vertexShader: /* glsl */ `
      attribute float lineDistance;
      varying float vLineDistance;
      #include <common>
      #include <fog_pars_vertex>
      void main() {
        vLineDistance = lineDistance;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uOpacity;
      uniform float uDashSize;
      uniform float uGapSize;
      uniform float uDashOffset;
      varying float vLineDistance;
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        float totalSize = uDashSize + uGapSize;
        if (mod(vLineDistance - uDashOffset, totalSize) > uDashSize) discard;
        gl_FragColor = vec4(uColor, uOpacity);
        #include <fog_fragment>
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
    transparent: true,
    depthWrite: false,
    fog: true,
    toneMapped: true,
  });
}

function disposeMaterial(material: THREE.Material | THREE.Material[]): void {
  const list = Array.isArray(material) ? material : [material];
  for (const m of list) {
    if (!m) continue;
    const values = (m as unknown as Record<string, unknown>);
    for (const key of ["map", "emissiveMap", "alphaMap", "bumpMap", "normalMap", "roughnessMap", "metalnessMap"] as const) {
      const value = values[key];
      if (value && (value as THREE.Texture).dispose) (value as THREE.Texture).dispose();
    }
    m.dispose();
  }
}

interface AgvNode {
  group: THREE.Group;
  body: THREE.Mesh;
  bodyMat: THREE.MeshStandardMaterial;
  ring: THREE.Mesh;
  label: THREE.Sprite;
  target: THREE.Vector3;
  hasTarget: boolean;
  route: THREE.Line | null;
  routeKey: string;
  routeMat: THREE.LineBasicMaterial | THREE.ShaderMaterial | null;
  routePoints: THREE.Vector3[];
  from: THREE.Vector3;
  to: THREE.Vector3;
  moveStart: number;
  towed: boolean;
  towingId: string;
  cable: THREE.Mesh | null;
  baseY: number;
  heading: number;
  targetHeading: number;
  wheels: THREE.Mesh[];
  brakeMat: THREE.MeshStandardMaterial | null;
  blinkerLMat: THREE.MeshStandardMaterial | null;
  blinkerRMat: THREE.MeshStandardMaterial | null;
  headMat: THREE.MeshStandardMaterial | null;
  bead: THREE.Mesh | null;
  beadMat: THREE.MeshStandardMaterial | null;
  trail: TrailState | null;
  /* Container riding on the AGV (non-crane vehicles only). */
  load: THREE.Mesh | null;
  loaded: boolean;
  loadT0: number;
  loadMat: THREE.MeshStandardMaterial | null;
  currentTaskId: string | null;
}

interface TrailState {
  line: THREE.Line;
  geometry: THREE.BufferGeometry;
  positions: Float32Array;
  count: number;
  lastSample: number;
}

interface ChargerFx {
  points: THREE.Points;
  material: THREE.PointsMaterial;
  geometry: THREE.BufferGeometry;
  positions: Float32Array;
  t: number;
  stationPos: THREE.Vector3;
  agvPos: THREE.Vector3;
}

/* Ship funnel smoke: a small sprite pool that drifts up with wind and fades. */
interface SmokeFx {
  sprites: THREE.Sprite[];
  mats: THREE.SpriteMaterial[];
  age: number[];
  life: number[];
  vx: number[];
  vy: number[];
  vz: number[];
  next: number;
  emit: number;
  origin: THREE.Vector3;
}

interface ResetAnim {
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  t0: number;
  dur: number;
}

interface TourAnim extends ResetAnim {
  stop: number;
}

interface ArcAnim {
  mesh: THREE.Mesh;
  from: THREE.Vector3;
  to: THREE.Vector3;
  t0: number;
  dur: number;
  peakHeight: number;
  onComplete?: () => void;
}

export interface YardSceneOptions {
  nodes: GraphNode[];
  onSelectAgv: (id: string) => void;
  onHoverAgv?: (id: string | null) => void;
}

export class YardScene {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private raycaster = new THREE.Raycaster();
  private container: HTMLElement;
  private resizeObserver: ResizeObserver;
  private timer = new THREE.Timer();
  private animId = 0;
  private disposed = false;
  private onSelectAgv: (id: string) => void;

  private nodeMap = new Map<string, GraphNode>();
  private agvs = new Map<string, AgvNode>();
  private agvBodyMeshes: THREE.Mesh[] = [];
  private selectedId: string | null = null;
  private routeLayer = new THREE.Group();
  private resetAnim: ResetAnim | null = null;
  private tourAnim: TourAnim | null = null;
  private tourActive = false;
  private chargeBeaconMats = new Map<string, THREE.MeshStandardMaterial>();
  private chargeStationPos = new Map<string, THREE.Vector3>();
  private themeMats: { mat: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial; light: number; dark: number }[] = [];
  private hoveredId: string | null = null;
  private chargingStations = new Set<string>();
  private accentColor = new THREE.Color(0xf97316);
  private fadeLabels: THREE.Sprite[] = [];
  private quayBooms: THREE.Mesh[] = [];
  private quayTrolleys: THREE.Mesh[] = [];
  private quayHookCables: THREE.Mesh[] = [];
  private quayLoadContainers: THREE.Mesh[] = [];
  private quaySpreaders: THREE.Group[] = [];
  private quayGroups: THREE.Group[] = [];
  private quayGantry: { offset: number; from: number; target: number; t0: number; dur: number; nextMove: number }[] = [];
  private quayCarrying: boolean[] = [];
  private quayPrevPhase: number[] = [];
  private darkTheme = true;
  /* Night-only light fixtures: emissive heads / windows toggled by setTheme. */
  private streetLampMat: THREE.MeshStandardMaterial | null = null;
  private gatehouseWinMat: THREE.MeshStandardMaterial | null = null;
  private tugNavMat: THREE.MeshStandardMaterial | null = null;
  private quayDeckStacks: { count: number; meshes: THREE.Mesh[]; baseX: number; baseY: number; baseZ: number }[] = [];
  private quayShoreStacks: { count: number; meshes: THREE.Mesh[]; baseX: number; baseY: number; baseZ: number }[] = [];
  private ship: THREE.Group | null = null;
  private craneBeaconMats: THREE.MeshStandardMaterial[] = [];
  private tugboat: THREE.Group | null = null;
  /* Working-crane hot rings (ground ring under a QC while it carries). */
  private quayHotRings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial }[] = [];
  /* Foam wakes / hull waterlines (share one material each per vessel). */
  private tugFoamMat: THREE.MeshBasicMaterial | null = null;
  private shipFoamMat: THREE.MeshBasicMaterial | null = null;
  private tugFoamMeshes: THREE.Mesh[] = [];
  private shipFoamMeshes: THREE.Mesh[] = [];
  private onHoverAgv: ((id: string | null) => void) | null;

  /* Task bookkeeping for AGV container loads + lane accumulation. */
  private tasksById = new Map<string, { pickup: string; dropoff: string }>();
  private laneStacks = new Map<string, THREE.Mesh[]>();
  private stackPool: THREE.Mesh[] = [];
  private stackPoolMats: THREE.MeshStandardMaterial[] = [];

  /* Arc transfer animations (pickup / dropoff). */
  private arcAnims: ArcAnim[] = [];

  /* Pickup / dropoff markers for the selected AGV's task. */
  private taskMarkers: THREE.Group | null = null;
  private taskMarkerMats: THREE.MeshStandardMaterial[] = [];
  private taskMarkerGlobes: THREE.Mesh[] = [];
  private taskMarkerKey = "";

  /* Post-processing (selective bloom). */
  private composer: EffectComposer | null = null;
  private bloomComposer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private cinematicPass: ShaderPass | null = null;
  private glowMats = new Set<THREE.MeshStandardMaterial>();
  private bloomEnabled = false;

  /* Display toggles + follow camera. */
  private labelsVisible = true;
  private routesVisible = true;
  private trailsVisible = true;
  private followId: string | null = null;

  /* Per-area/block/quay container pick/drop counters shown in the 3D port. */
  private areaCounters: {
    sprite: THREE.Sprite;
    kind: "block" | "quay" | "yard" | "gate";
    id: string;
  }[] = [];

  /* Ambient FX. */
  private chargers = new Map<string, ChargerFx>();
  private pulseRings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; t: number; active: boolean }[] = [];
  private selectionBeam: THREE.Group | null = null;
  private beamConeMat: THREE.MeshBasicMaterial | null = null;
  private beamDiskMat: THREE.MeshBasicMaterial | null = null;
  /* Radar scan sweep + night starfield + recurring focus pulse. */
  private scanRing: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial } | null = null;
  /* Fading tech grid laid over the yard floor (radial fade from center). */
  private gridShaderMat: THREE.ShaderMaterial | null = null;
  /* Atmosphere FX: ship smoke. */
  private smokeFx: SmokeFx | null = null;
  private starsMat: THREE.PointsMaterial | null = null;
  private focusPulseAt = 0;
  private wasMoving = new Map<string, boolean>();
  private trailBg = new THREE.Color(0xeaf2fb);
  private sunDir = new THREE.Vector3(-200, 900, 370).normalize();
  /* Sun god-rays (sky fan + raking yard shafts), sun glow, drifting dust. */
  private sunRays: THREE.Mesh[] = [];
  private yardRays: THREE.Mesh[] = [];
  private sunGlowMat: THREE.SpriteMaterial | null = null;
  /* Idle camera drift: the rig slowly pans once the operator stops touching it. */
  private lastInput = 0;
  private driftSeed = Math.random() * Math.PI * 2;

  /* Clamped scene clock: freezes when the tab is hidden and never jumps on
   * resume, so the tour / reset animations stay smooth. */
  private now = 0;
  /* Day/night sky crossfade (0 = day, 1 = night). Sky colors track the
   * dashboard canvas (--color-canvas dark: #0b1424). */
  private skyNight = 0;
  private skyNightTarget = 0;
  private skyMat: THREE.ShaderMaterial | null = null;
  private skySunDir = this.sunDir.clone();
  private skyTop = new THREE.Color(0x0b1424);
  private skyHorizon = new THREE.Color(0x0b1424);
  private envScene: THREE.Scene | null = null;
  private envTex: THREE.Texture | null = null;
  private waterDay = [new THREE.Color(0x2f6fb8), new THREE.Color(0x7fb4e8)];
  private waterNight = [new THREE.Color(0x0d1b33), new THREE.Color(0x1f3b63)];
  private ambientLight: THREE.AmbientLight | null = null;
  private hemiLight: THREE.HemisphereLight | null = null;
  private sunLight: THREE.DirectionalLight | null = null;
  private pmrem: THREE.PMREMGenerator | null = null;
  private waterUniforms: {
    uTime: { value: number };
    uNight: { value: number };
    uDeep: { value: THREE.Color };
    uShallow: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uCameraPos: { value: THREE.Vector3 };
  } | null = null;
  private _scratch = new THREE.Vector3();

  constructor(container: HTMLElement, options: YardSceneOptions) {
    this.container = container;
    this.onSelectAgv = options.onSelectAgv;
    this.onHoverAgv = options.onHoverAgv ?? null;
    this.setNodes(options.nodes);

    const rect = container.getBoundingClientRect();
    const width = Math.max(rect.width, 1);
    const height = Math.max(rect.height, 1);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(width, height, false);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const canvas = this.renderer.domElement;
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.touchAction = "none";
    container.appendChild(canvas);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xeaf2fb);
    this.scene.fog = new THREE.Fog(0xeaf2fb, 1500, 3400);

    this.camera = new THREE.PerspectiveCamera(42, width / height, 1, 8000);
    this.camera.position.copy(defaultCameraPosition());

    this.controls = new OrbitControls(this.camera, canvas);
    this.controls.target.copy(DEFAULT_TARGET);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.enablePan = true;
    this.controls.screenSpacePanning = true;
    this.controls.minDistance = 320;
    this.controls.maxDistance = 2600;
    this.controls.minPolarAngle = 0.15;
    this.controls.maxPolarAngle = Math.PI / 2 - 0.12;
    this.controls.mouseButtons = {
      LEFT: THREE.MOUSE.ROTATE,
      MIDDLE: THREE.MOUSE.DOLLY,
      RIGHT: THREE.MOUSE.PAN,
    };
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };
    this.controls.update();

    this.scene.add(this.routeLayer);

    this.buildLights();
    this.buildGround();
    this.buildRoads();
    this.buildLighting();
    this.buildEnvironment();
    this.buildCraneRails();
    this.buildTugboat();
    this.buildBlocks();
    this.buildCranes();
    this.buildShip();
    this.buildFoam();
    this.buildFacilities();
    this.buildFence();
    this.buildYardContainers();
    this.buildContactShadows();
    this.buildZoneDecals();
    this.buildPulseRings();
    this.buildScanSweep();
    this.buildTechGrid();
    this.buildSmoke();
    this.buildStars();
    this.buildPostProcessing();
    this.setTheme(true);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    canvas.addEventListener("pointerdown", this.handlePointerDown);
    canvas.addEventListener("pointermove", this.handlePointerMove);
    canvas.addEventListener("pointerleave", this.handlePointerLeave);
    canvas.addEventListener("wheel", this.handleWheel, { passive: true });
    document.addEventListener("visibilitychange", this.handleVisibility);
    this.animate();
  }

  /* Pause the render loop while the tab is hidden. The delta clamp in
   * animate() then prevents the big time-jump on return. */
  private handleVisibility = (): void => {
    if (document.hidden) {
      cancelAnimationFrame(this.animId);
    } else {
      this.timer.update();
      this.animId = requestAnimationFrame(this.animate);
    }
  };

  private handleWheel = (): void => {
    this.lastInput = this.now;
  };

  /* ---------------------------------------------------------------- */
  /* Public API                                                         */
  /* ---------------------------------------------------------------- */

  setNodes(nodes: GraphNode[]): void {
    this.nodeMap = new Map(nodes.map((n) => [n.id, n]));
  }

  setTheme(dark: boolean): void {
    this.darkTheme = dark;
    this.skyNightTarget = dark ? 1 : 0;
    /* Viewport background blends with the page canvas (#0b1424 dark / #eef4fb light). */
    const canvas = dark ? 0x0b1424 : 0xeef4fb;
    if (this.scene.background instanceof THREE.Color) this.scene.background.setHex(canvas);
    if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.setHex(canvas);
    this.skyTop.setHex(canvas);
    this.skyHorizon.setHex(canvas);
    this.refreshEnvironment();
    if (dark) {
      this.applyLighting(dark);
      this.renderer.toneMappingExposure = 0.97;
      if (this.bloomPass) this.bloomPass.strength = 0.85;
    } else {
      this.applyLighting(dark);
      this.renderer.toneMappingExposure = 1.0;
      if (this.bloomPass) this.bloomPass.strength = 0.45;
    }
    for (const t of this.themeMats) t.mat.color.setHex(dark ? t.dark : t.light);
    /* Street lamps and lit windows are night-only: off in daylight. */
    if (this.streetLampMat) {
      this.streetLampMat.color.setHex(dark ? 0xfff2d0 : 0x33404f);
      this.streetLampMat.emissiveIntensity = dark ? 1.6 : 0;
    }
    if (this.gatehouseWinMat) {
      this.gatehouseWinMat.color.setHex(dark ? 0xfff2d0 : 0x9fb0c4);
      this.gatehouseWinMat.emissiveIntensity = dark ? 1.2 : 0;
    }
    if (this.tugNavMat) this.tugNavMat.emissiveIntensity = dark ? 1.4 : 0.03;
    if (this.scanRing) {
      this.scanRing.mat.blending = dark ? THREE.AdditiveBlending : THREE.NormalBlending;
      this.scanRing.mat.needsUpdate = true;
    }
    if (this.gridShaderMat) {
      this.gridShaderMat.uniforms.uOpacity.value = dark ? 0.22 : 0.1;
    }
    this.trailBg.setHex(dark ? 0x16283f : 0xeaf2fb);
    for (const node of this.agvs.values()) {
      if (node.trail) this.recolorTrail(node.trail);
    }
  }

  private applyLighting(dark: boolean): void {
    if (this.ambientLight) {
      this.ambientLight.color.setHex(0xffffff);
      this.ambientLight.intensity = dark ? 0.38 : 0.35;
    }
    if (this.hemiLight) {
      this.hemiLight.color.setHex(dark ? 0x93a7c4 : 0xffffff);
      this.hemiLight.groundColor.setHex(dark ? 0x17202e : 0x8ea4bd);
      this.hemiLight.intensity = dark ? 0.34 : 0.35;
    }
    if (this.sunLight) {
      this.sunLight.color.setHex(dark ? 0xfff0d6 : 0xfff4e0);
      this.sunLight.intensity = dark ? 1.3 : 1.05;
    }
    this.scene.environmentIntensity = dark ? 0.6 : 0.45;
  }

  setFleet(motion: Map<string, AgvMotionState>): void {
    this.accentColor.set(this.readAccentColor());
    this.syncAccentFx();
    const seen = new Set<string>();

    interface CraneInfo { world: THREE.Vector3; dir: THREE.Vector3; }
    const cranes = new Map<string, CraneInfo>();

    for (const [id, state] of motion) {
      if (!state.agv.is_crane) continue;
      const p = toWorld(state.agv.x, state.agv.y);
      const world = new THREE.Vector3(p.x, 0, p.z);
      const dir = this.agvFacing(state);
      cranes.set(id, { world, dir });
    }

    const reservedStations = new Set<string>();
    const occupiedStations = new Set<string>();

    for (const [id, state] of motion) {
      seen.add(id);
      let node = this.agvs.get(id);
      if (!node) {
        node = this.createAgvNode(id);
        this.agvs.set(id, node);
      }

      let target: THREE.Vector3;
      let towed = false;
      let towingId = "";

      if (state.agv.is_crane) {
        const p = toWorld(state.agv.x, state.agv.y);
        target = new THREE.Vector3(p.x, 0, p.z);
        towingId = state.agv.towing;
        node.towingId = towingId;
      } else {
        const p = toWorld(state.agv.x, state.agv.y);
        const pos = new THREE.Vector3(p.x, 0, p.z);
        // Only the AGV the backed explicitly marks as towed (agv.towing) rides
        // with a crane. No proximity heuristic — a crane passing near a queued
        // AGV must NOT drag it along.
        const crane = cranes.get(state.agv.towing);
        if (crane) {
          const back = new THREE.Vector3().copy(crane.dir)
            .multiplyScalar(-TOW_OFFSET)
            .add(crane.world);
          back.y = 0;
          target = back;
          towed = true;
        } else {
          target = pos;
          if (state.agv.status === "charging" && state.agv.charging_station_destination) {
            const st = this.nodeMap.get(state.agv.charging_station_destination);
            if (st) {
              const sp = toWorld(st.x, st.y);
              target = new THREE.Vector3(sp.x, 0, sp.z + 16);
            }
          }
        }
      }

      node.target.copy(target);
      node.hasTarget = true;
      node.towed = towed;

      const yaw = this.computeHeading(state, target, towed, cranes);
      if (yaw !== null) node.targetHeading = yaw;

      if (!node.group.userData.initialized) {
        node.group.position.copy(target);
        node.group.userData.initialized = true;
      }
      node.from.copy(node.group.position);
      node.to.copy(target);
      node.moveStart = performance.now();

      node.bodyMat.color.set(state.agv.is_crane ? 0xa78bfa : this.agvColor(state.agv.status, this.accentColor.getStyle()));
      node.bodyMat.transparent = towed;
      node.bodyMat.opacity = towed ? 0.55 : 1;
      node.label.visible = !towed;

      const key = state.path.join(">");
      if (key !== node.routeKey) {
        this.updateRoute(node, state.path);
        node.routeKey = key;
      }

      node.currentTaskId = state.agv.current_task_id;
      this.updateAgvLoad(node, state);

      if (state.agv.charging_station_destination) {
        if (state.agv.status === "charging") occupiedStations.add(state.agv.charging_station_destination);
        else reservedStations.add(state.agv.charging_station_destination);
      }
    }

    for (const id of [...this.agvs.keys()]) {
      if (!seen.has(id)) this.removeAgv(id);
    }

    for (const [station, mat] of this.chargeBeaconMats) {
      if (occupiedStations.has(station)) {
        mat.color.set(0xdc2626);
        mat.emissive.set(0xef4444);
      } else if (reservedStations.has(station)) {
        mat.color.set(0xd97706);
        mat.emissive.set(0xfbbf24);
        mat.emissiveIntensity = 0.7;
      } else {
        mat.color.set(0x059669);
        mat.emissive.set(0x10b981);
        mat.emissiveIntensity = 0.6;
      }
    }
    this.chargingStations = occupiedStations;
    this.updateChargers(motion);

    this.refreshSelection();
  }

  /** Facing direction (normalized, world XZ) for a vehicle, from its current path. */
  private agvFacing(state: AgvMotionState): THREE.Vector3 {
    const fallback = new THREE.Vector3(0, 0, -1);
    const next = state.targetNode ? this.nodeMap.get(state.targetNode) : undefined;
    const cur = this.nodeMap.get(state.currentNode);
    if (next) {
      const np = toWorld(next.x, next.y);
      if (cur) {
        const cp = toWorld(cur.x, cur.y);
        return new THREE.Vector3(np.x - cp.x, 0, np.z - cp.z).normalize();
      }
      const live = toWorld(state.agv.x, state.agv.y);
      const d = new THREE.Vector3(np.x - live.x, 0, np.z - live.z);
      return d.lengthSq() > 1e-6 ? d.normalize() : fallback;
    }
    const prev = state.currentNode ? this.nodeMap.get(state.currentNode) : undefined;
    if (prev && state.path.length > 1) {
      const last = this.nodeMap.get(state.path[state.path.length - 2]);
      if (last) {
        const pp = toWorld(prev.x, prev.y);
        const lp = toWorld(last.x, last.y);
        return new THREE.Vector3(pp.x - lp.x, 0, pp.z - lp.z).normalize();
      }
    }
    return fallback;
  }

  /**
   * Desired world-space yaw for a vehicle. Local +Z is the forward axis, so a
   * normalized direction (dx, dz) maps to `atan2(dx, dz)`.
   */
  private computeHeading(
    state: AgvMotionState,
    target: THREE.Vector3,
    towed: boolean,
    cranes: Map<string, { world: THREE.Vector3; dir: THREE.Vector3 }>
  ): number | null {
    if (towed) {
      const crane = cranes.get(state.agv.towing);
      if (crane) return Math.atan2(crane.world.x - target.x, crane.world.z - target.z);
      return null;
    }
    if (state.agv.status === "charging") return Math.PI;
    if (state.path.length >= 2) {
      const dir = this.agvFacing(state);
      return Math.atan2(dir.x, dir.z);
    }
    return null;
  }

  setSelection(id: string | null): void {
    this.selectedId = id;
    this.refreshSelection();
  }

  resetView(): void {
    this.tourActive = false;
    this.tourAnim = null;
    this.resetAnim = {
      fromPos: this.camera.position.clone(),
      toPos: defaultCameraPosition(),
      fromTarget: this.controls.target.clone(),
      toTarget: DEFAULT_TARGET.clone(),
      t0: this.now,
      dur: 0.5,
    };
    this.controls.enabled = false;
  }

  zoomIn(): void {
    this.zoomBy(0.8);
  }

  zoomOut(): void {
    this.zoomBy(1.25);
  }

  /** Animate the camera to frame a vehicle (or reset when id is null). */
  focusAgv(id: string | null): void {
    this.tourActive = false;
    this.tourAnim = null;
    const node = id ? this.agvs.get(id) : undefined;
    const toTarget = node ? node.group.position.clone() : DEFAULT_TARGET.clone();
    toTarget.y = 0;
    const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
    const dist = clamp(dir.length(), 420, 2600);
    dir.setLength(dist);
    this.resetAnim = {
      fromPos: this.camera.position.clone(),
      toPos: toTarget.clone().add(dir),
      fromTarget: this.controls.target.clone(),
      toTarget,
      t0: this.now,
      dur: 0.55,
    };
    this.controls.enabled = false;
  }

  /** Stop the guided tour if it is running. */
  stopTour(): void {
    if (this.tourActive) {
      this.tourActive = false;
      this.tourAnim = null;
      this.controls.enabled = true;
    }
  }

  /** Toggle the guided facility tour. Returns the new state. */
  toggleTour(): boolean {
    if (this.tourActive) {
      this.stopTour();
      return false;
    }
    this.resetAnim = null;
    this.tourActive = true;
    this.tourAnim = {
      fromPos: this.camera.position.clone(),
      toPos: TOUR_STOPS[0].pos.clone(),
      fromTarget: this.controls.target.clone(),
      toTarget: TOUR_STOPS[0].target.clone(),
      t0: this.now,
      dur: TOUR_STOPS[0].dwell,
      stop: 0,
    };
    this.controls.enabled = false;
    return true;
  }

  /* Advance to the next tour stop; the tour loops until toggled off. */
  private advanceTour(): void {
    const anim = this.tourAnim;
    const next = ((anim ? anim.stop : -1) + 1) % TOUR_STOPS.length;
    const stop = TOUR_STOPS[next];
    this.tourAnim = {
      fromPos: (anim ? anim.toPos : this.camera.position).clone(),
      toPos: stop.pos.clone(),
      fromTarget: (anim ? anim.toTarget : this.controls.target).clone(),
      toTarget: stop.target.clone(),
      t0: this.now,
      dur: stop.dwell,
      stop: next,
    };
  }

  /** Toggle slow auto-rotation of the camera. Returns the new state. */
  toggleAutoRotate(): boolean {
    this.controls.autoRotate = !this.controls.autoRotate;
    if (this.controls.autoRotate) this.controls.autoRotateSpeed = 1.1;
    return this.controls.autoRotate;
  }

  /* ---------------------------------------------------------------- */
  /* Scene construction                                                 */
  /* ---------------------------------------------------------------- */

  private buildLights(): void {
    const ambient = new THREE.AmbientLight(0xffffff, 0.7);
    this.scene.add(ambient);
    this.ambientLight = ambient;

    const hemi = new THREE.HemisphereLight(0xffffff, 0x556a85, 0.45);
    this.scene.add(hemi);
    this.hemiLight = hemi;

    const sun = new THREE.DirectionalLight(0xffffff, 1.9);
    sun.position.set(300, 900, 650);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    sun.shadow.camera.left = -700;
    sun.shadow.camera.right = 700;
    sun.shadow.camera.top = 700;
    sun.shadow.camera.bottom = -700;
    sun.shadow.camera.near = 100;
    sun.shadow.camera.far = 3000;
    sun.shadow.bias = -0.0004;
    sun.target.position.set(500, 0, 280);
    this.scene.add(sun);
    this.scene.add(sun.target);
    this.sunLight = sun;

    /* PBR environment reflections are baked from the sky dome itself (no
     * external assets): see refreshEnvironment() once the sky material exists. */
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
  }

  /** Bake the sky dome into a PMREM environment so PBR materials pick up
   *  reflections that match the current sky (and re-bake on theme change). */
  private refreshEnvironment(): void {
    if (!this.pmrem || !this.skyMat) return;
    if (!this.envScene) {
      this.envScene = new THREE.Scene();
      const dome = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), this.skyMat);
      dome.renderOrder = -1;
      this.envScene.add(dome);
    }
    /* The sky shader lerps uNight each frame; bake at the settled target so a
     * theme switch isn't captured mid-transition. */
    const uNight = this.skyMat.uniforms.uNight as { value: number };
    const prevNight = uNight.value;
    uNight.value = this.skyNightTarget;
    const tex = this.pmrem.fromScene(this.envScene, 0.04, 0.1, 5000).texture;
    uNight.value = prevNight;
    if (this.envTex) this.envTex.dispose();
    this.envTex = tex;
    this.scene.environment = tex;
  }

  private buildGround(): void {
    const geo = new THREE.PlaneGeometry(1060, 640);
    geo.rotateX(-Math.PI / 2);
    const tex = makeAsphaltTexture();
    const mat = new THREE.MeshStandardMaterial({ map: tex, color: COLORS.ground, roughness: 1 });
    this.themeMats.push({ mat, light: COLORS.ground, dark: COLORS_DARK.ground });
    const ground = new THREE.Mesh(geo, mat);
    ground.position.copy(DEFAULT_TARGET);
    ground.receiveShadow = true;
    this.scene.add(ground);

    /* Vast ground-colored apron underneath everything: it runs past the yard
     * and the sea plane so no platform edge is ever visible — the distant
     * parts fade into fog instead of ending at a crisp rectangle. */
    const edgeMat = new THREE.MeshStandardMaterial({ color: COLORS.ground, roughness: 1 });
    this.themeMats.push({ mat: edgeMat, light: COLORS.ground, dark: COLORS_DARK.ground });
    const edge = new THREE.Mesh(new THREE.PlaneGeometry(4000, 4000), edgeMat);
    edge.rotation.x = -Math.PI / 2;
    edge.position.set(500, -0.02, 280);
    edge.receiveShadow = true;
    this.scene.add(edge);
  }

  private buildRoads(): void {
    const roadMat = new THREE.MeshStandardMaterial({ color: COLORS.road, roughness: 1 });
    const apronMat = new THREE.MeshStandardMaterial({ color: COLORS.apron, roughness: 1 });
    this.themeMats.push(
      { mat: roadMat, light: COLORS.road, dark: COLORS_DARK.road },
      { mat: apronMat, light: COLORS.apron, dark: COLORS_DARK.apron }
    );

    const addBand = (w: number, d: number, cx: number, cz: number, material: THREE.MeshStandardMaterial) => {
      const geo = new THREE.BoxGeometry(w, 0.5, d);
      const mesh = new THREE.Mesh(geo, material);
      mesh.position.set(cx, 0.25, cz);
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    };

    /* A straight road strip between two graph nodes (crane ramps, charge bays). */
    const addDiagonal = (
      x1: number, z1: number, x2: number, z2: number,
      w: number, material: THREE.MeshStandardMaterial
    ) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      if (len < 1e-3) return;
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, 0.5, len), material);
      mesh.position.set((x1 + x2) / 2, 0.25, (z1 + z2) / 2);
      mesh.rotation.y = Math.atan2(dx, dz);
      mesh.receiveShadow = true;
      this.scene.add(mesh);
    };

    addBand(988, 7, 500, 120, roadMat);
    addBand(988, 7, 500, 460, roadMat);
    addBand(988, 5, 500, 80, roadMat);
    addBand(988, 5, 500, 490, roadMat);
    /* Block working lanes: entry nodes sit at y=142 (top) / y=437 (bottom). */
    addBand(988, 5, 500, 142, roadMat);
    addBand(988, 5, 500, 437, roadMat);
    for (const vx of [50, 250, 550, 950]) {
      addBand(4, 338, vx, 291, roadMat);
    }
    /* Counter-flow crossovers (M↔CM): the graph has them at x=50/150/450/750/950. */
    for (const vx of [50, 150, 450, 750, 950]) {
      addBand(3, 41, vx, 100, roadMat);
    }
    for (const vx of [50, 150, 450, 650, 950]) {
      addBand(3, 31, vx, 475, roadMat);
    }
    addBand(710, 44, 505, 40, apronMat);
    /* Facility apron below the CS lane: gate / yard / charge bays + their parking. */
    addBand(988, 66, 500, 523, apronMat);

    /* Quay crane → main road ramps (QC-1→M-1, QC-2→M-4, QC-3→M-7). */
    addDiagonal(200, 40, 150, 120, 6, roadMat);
    addDiagonal(500, 40, 450, 120, 6, roadMat);
    addDiagonal(800, 40, 750, 120, 6, roadMat);
    /* Charge bay → secondary road ramps. */
    addDiagonal(800, 520, 850, 460, 5, roadMat);
    addDiagonal(880, 520, 950, 460, 5, roadMat);
    addDiagonal(960, 520, 950, 460, 5, roadMat);
    /* Charge-4 sits directly below S-1 (same x=150): straight stub to the apron. */
    addBand(4, 30, 150, 475, roadMat);

    const laneMat = new THREE.MeshBasicMaterial({ color: COLORS.roadStroke });
    this.themeMats.push({ mat: laneMat, light: COLORS.roadStroke, dark: COLORS_DARK.roadStroke });
    const laneGeo = new THREE.BoxGeometry(1.2, 0.12, 6);
    const addLane = (i: number, startX: number, z: number, stepX: number) => {
      const lane = new THREE.Mesh(laneGeo, laneMat);
      lane.position.set(startX + i * stepX, 0.62, z);
      this.scene.add(lane);
    };
    for (let i = 0; i <= 9; i++) addLane(i, 50, 120, 100);
    for (let i = 0; i <= 9; i++) addLane(i, 50, 460, 100);
    for (let i = 0; i <= 9; i++) addLane(i, 50, 80, 100);
    for (let i = 0; i <= 9; i++) addLane(i, 50, 490, 100);
  }

  /* High-mast street lamps along the two main roads (emissive heads bloom). */
  private buildLighting(): void {
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x5b6b7d, roughness: 0.7, metalness: 0.5 });
    this.themeMats.push({ mat: poleMat, light: 0x5b6b7d, dark: 0x2c3f57 });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xfff2d0,
      emissive: 0xffe6a8,
      emissiveIntensity: 1.6,
      roughness: 0.4,
    });
    this.glowMats.add(headMat);
    this.streetLampMat = headMat;

    const poleGeo = new THREE.CylinderGeometry(0.45, 0.6, 12, 10);
    const headGeo = new THREE.BoxGeometry(3.4, 0.9, 1.1);
    const armGeo = new THREE.BoxGeometry(0.5, 0.5, 2.4);

    const addLamp = (x: number, z: number, side: -1 | 1) => {
      const pole = new THREE.Mesh(poleGeo, poleMat);
      pole.position.set(x, 6, z);
      pole.castShadow = true;
      this.scene.add(pole);
      const arm = new THREE.Mesh(armGeo, poleMat);
      arm.position.set(x, 11.4, z + side * 1.5);
      arm.castShadow = true;
      this.scene.add(arm);
      const head = new THREE.Mesh(headGeo, headMat);
      head.position.set(x, 11.6, z + side * 2.7);
      head.layers.enable(1);
      head.castShadow = true;
      this.scene.add(head);
    };

    /* Road at z=120: poles south of it, arm reaching over the road. */
    for (let x = 90; x <= 910; x += 120) addLamp(x, 127, -1);
    /* Road at z=460: poles north of it, arm reaching over the road. */
    for (let x = 90; x <= 910; x += 120) addLamp(x, 453, 1);
  }

  private buildEnvironment(): void {
    /* Sky dome: day/night gradient crossfaded in the animate loop. Sits just
     * past the far fog plane so the horizon stays visible. */
    const skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uNight: { value: 0 },
        uSunDir: { value: this.skySunDir },
        uTop: { value: this.skyTop },
        uHorizon: { value: this.skyHorizon },
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), skyMat);
    sky.renderOrder = -1;
    this.scene.add(sky);
    this.skyMat = skyMat;
    this.refreshEnvironment();

    /* Sea beyond the quay apron (animated wave shader). */
    const waterGeo = new THREE.PlaneGeometry(1060, 220, 160, 40);
    waterGeo.rotateX(-Math.PI / 2);
    this.waterUniforms = {
      uTime: { value: 0 },
      uNight: { value: 0 },
      uDeep: { value: new THREE.Color(0x2f6fb8) },
      uShallow: { value: new THREE.Color(0x7fb4e8) },
      uSunDir: { value: this.sunDir.clone() },
      uCameraPos: { value: this.camera.position.clone() },
    };
    const waterMat = new THREE.ShaderMaterial({
      uniforms: this.waterUniforms,
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      transparent: true,
      depthWrite: false,
    });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.position.set(500, 0.08, -90);
    this.scene.add(water);

    /* Concrete quay wall between the apron and the sea. */
    const wallMat = new THREE.MeshStandardMaterial({ color: 0xb9cce3, roughness: 0.9 });
    this.themeMats.push({ mat: wallMat, light: 0xb9cce3, dark: COLORS_DARK.craneLight });
    const wall = new THREE.Mesh(new THREE.BoxGeometry(1000, 4, 3), wallMat);
    wall.position.set(500, 2, 19.5);
    wall.castShadow = true;
    wall.receiveShadow = true;
    this.scene.add(wall);

    /* Mooring bollards along the quay edge. */
    const bollardMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.7 });
    this.themeMats.push({ mat: bollardMat, light: 0x94a3b8, dark: 0x2c3f57 });
    const bollardGeo = new THREE.CylinderGeometry(1.1, 1.1, 2.2, 10);
    for (let bx = 80; bx <= 920; bx += 70) {
      const bollard = new THREE.Mesh(bollardGeo, bollardMat);
      bollard.position.set(bx, 1.1, 17);
      bollard.castShadow = true;
      this.scene.add(bollard);
    }

    this.buildSunGlow();
    this.buildSunRays();
    this.buildYardRays();
  }

  /* Warm sun sprite at the sky-dome direction, fading out at night. */
  private buildSunGlow(): void {
    const mat = new THREE.SpriteMaterial({
      map: makeGlowTexture(),
      transparent: true,
      opacity: 0,
      depthTest: false,
      depthWrite: false,
      fog: false,
      blending: THREE.AdditiveBlending,
    });
    const sprite = new THREE.Sprite(mat);
    sprite.position.copy(this.skySunDir).multiplyScalar(3900);
    sprite.scale.setScalar(1700);
    sprite.renderOrder = 1;
    this.scene.add(sprite);
    this.sunGlowMat = mat;
  }

  /* Volumetric god-rays fanning out from the sun across the sky dome. */
  private buildSunRays(): void {
    const tex = makeGlowTexture();
    const geo = new THREE.PlaneGeometry(1, 1);
    const sunPos = this.skySunDir.clone().multiplyScalar(3900);
    const up = new THREE.Vector3(0, 1, 0);
    const perp1 = new THREE.Vector3().crossVectors(this.skySunDir, up).normalize();
    const perp2 = new THREE.Vector3().crossVectors(this.skySunDir, perp1).normalize();
    for (let i = 0; i < 6; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      const theta = (i / 5) * Math.PI;
      const spread = new THREE.Vector3()
        .copy(perp1).multiplyScalar(Math.cos(theta))
        .addScaledVector(perp2, Math.sin(theta))
        .multiplyScalar(520);
      mesh.position.copy(sunPos).add(spread).addScaledVector(this.skySunDir, -450 - i * 110);
      mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), this.skySunDir.clone().negate());
      mesh.scale.set(150, 1750, 1);
      this.scene.add(mesh);
      this.sunRays.push(mesh);
    }
  }

  /* Low raking light shafts sweeping across the yard from the sun's side. */
  private buildYardRays(): void {
    const tex = makeGlowTexture();
    const geo = new THREE.PlaneGeometry(1, 1);
    const rays: { x: number; y: number; z: number; ry: number; phase: number }[] = [
      { x: 410, y: 150, z: 300, ry: -0.55, phase: 0 },
      { x: 630, y: 195, z: 215, ry: 0.75, phase: 2.4 },
    ];
    for (const r of rays) {
      const mat = new THREE.MeshBasicMaterial({
        map: tex,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(r.x, r.y, r.z);
      mesh.rotation.set(-0.32, r.ry, 0);
      mesh.scale.set(820, 230, 1);
      mesh.userData.baseX = r.x;
      mesh.userData.phase = r.phase;
      this.scene.add(mesh);
      this.yardRays.push(mesh);
    }
  }

  /* Concrete bed + twin steel rails for the quay-crane gantry travel. */
  private buildCraneRails(): void {
    const bedMat = new THREE.MeshStandardMaterial({ color: 0x9aa8bb, roughness: 1 });
    this.themeMats.push({ mat: bedMat, light: 0x9aa8bb, dark: 0x2c3f57 });
    const steelMat = new THREE.MeshStandardMaterial({ color: 0x6b7a8e, roughness: 0.45, metalness: 0.7 });
    this.themeMats.push({ mat: steelMat, light: 0xb9c6d6, dark: 0x8a9bb0 });

    const bed = new THREE.Mesh(new THREE.BoxGeometry(880, 0.6, 7), bedMat);
    bed.position.set(500, 0.32, 40);
    bed.receiveShadow = true;
    this.scene.add(bed);

    for (const rz of [37, 43]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(880, 0.35, 0.9), steelMat);
      rail.position.set(500, 0.62, rz);
      rail.receiveShadow = true;
      this.scene.add(rail);
    }
  }

  /* Small tugboat drifting on the harbour water. */
  private buildTugboat(): void {
    const tug = new THREE.Group();
    const hullMat = new THREE.MeshStandardMaterial({ color: 0xd1363a, roughness: 0.55 });
    const cabinMat = new THREE.MeshStandardMaterial({ color: 0xf1f5f9, roughness: 0.6 });
    const darkMat = new THREE.MeshStandardMaterial({ color: 0x1e2b3a, roughness: 0.7 });
    this.themeMats.push(
      { mat: hullMat, light: 0xd1363a, dark: 0x8f2b30 },
      { mat: cabinMat, light: 0xf1f5f9, dark: 0x3a4d63 },
      { mat: darkMat, light: 0x1e2b3a, dark: 0x18222f }
    );

    const hull = new THREE.Mesh(new THREE.BoxGeometry(11, 2.6, 4.6), hullMat);
    hull.position.y = 1.3;
    hull.castShadow = true;
    hull.receiveShadow = true;
    tug.add(hull);

    const deck = new THREE.Mesh(new THREE.BoxGeometry(8, 0.8, 4.4), darkMat);
    deck.position.set(-0.5, 3, 0);
    tug.add(deck);

    const cabin = new THREE.Mesh(new THREE.BoxGeometry(4.6, 3.2, 3.6), cabinMat);
    cabin.position.set(-2, 5, 0);
    cabin.castShadow = true;
    tug.add(cabin);

    const wheel = new THREE.Mesh(new THREE.BoxGeometry(3.4, 1.4, 3), cabinMat);
    wheel.position.set(-2, 6.8, 0);
    tug.add(wheel);

    const stack = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 3.4, 12), hullMat);
    stack.position.set(2, 4.8, 0);
    tug.add(stack);

    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 3.6, 6), darkMat);
    mast.position.set(4, 6.4, 0);
    tug.add(mast);

    /* Little white nav light on the mast (blooms at night). */
    const lightMat = new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xfff3d0, emissiveIntensity: 1.4 });
    const nav = new THREE.Mesh(new THREE.SphereGeometry(0.35, 10, 10), lightMat);
    nav.position.set(4, 8.2, 0);
    nav.layers.enable(1);
    this.glowMats.add(lightMat);
    this.tugNavMat = lightMat;
    tug.add(nav);

    tug.position.set(180, 0, -140);
    tug.rotation.y = 0.8;
    this.tugboat = tug;
    this.scene.add(tug);
  }

  private buildBlocks(): void {
    const baseMat = new THREE.MeshStandardMaterial({ color: COLORS.blockBase, roughness: 1 });
    this.themeMats.push({ mat: baseMat, light: COLORS.blockBase, dark: COLORS_DARK.blockBase });
    const bayTex = makeBayTexture();
    for (const b of BLOCK_AREAS) {
      const base = new THREE.Mesh(new THREE.BoxGeometry(b.w, 3, b.h), baseMat);
      base.position.set(b.x + b.w / 2, 1.5, b.y + b.h / 2);
      base.castShadow = true;
      base.receiveShadow = true;
      this.scene.add(base);

      const markingMat = new THREE.MeshStandardMaterial({ map: bayTex, color: 0xffffff, roughness: 1, transparent: true, depthWrite: false });
      const marking = new THREE.Mesh(new THREE.PlaneGeometry(b.w - 6, b.h - 6), markingMat);
      marking.rotation.x = -Math.PI / 2;
      marking.position.set(b.x + b.w / 2, 3.05, b.y + b.h / 2);
      this.scene.add(marking);
    }

    /* 3×3 stack bays per block, 2–4 high, tinted per instance. */
    const containerGeo = new THREE.BoxGeometry(12, 7, 20);
    const containerMat = new THREE.MeshStandardMaterial({ map: makeContainerTexture(), color: 0xffffff, roughness: 0.8 });
    let total = 0;
    for (let bi = 0; bi < BLOCK_RACKS.length; bi++) {
      for (let c = 0; c < 3; c++) {
        for (let r = 0; r < 3; r++) {
          total += 2 + ((bi + c + r) % 3);
        }
      }
    }
    const instanced = new THREE.InstancedMesh(containerGeo, containerMat, total);
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    let index = 0;
    for (let bi = 0; bi < BLOCK_RACKS.length; bi++) {
      const { bx, by } = BLOCK_RACKS[bi];
      for (let c = 0; c < 3; c++) {
        for (let r = 0; r < 3; r++) {
          const h = 2 + ((bi + c + r) % 3);
          const gx = bx + 16 + c * 26;
          const gy = by + 16 + r * 28;
          for (let l = 0; l < h; l++) {
            matrix.setPosition(gx, 3 + 3.5 + l * 7, gy);
            instanced.setMatrixAt(index, matrix);
            instanced.setColorAt(index, color.setHex(CONTAINER_COLORS[(index + l) % CONTAINER_COLORS.length]));
            index++;
          }
        }
      }
    }
    instanced.instanceMatrix.needsUpdate = true;
    if (instanced.instanceColor) instanced.instanceColor.needsUpdate = true;
    instanced.castShadow = true;
    instanced.receiveShadow = true;
    this.scene.add(instanced);

    /* Per-block counters (incl. the "Block A..F" name) are built in
     * buildAreaCounters() so the readout is one prominent, accurate label. */
  }

  private buildCranes(): void {
    for (let i = 0; i < CRANE_XS.length; i++) {
      const qx = CRANE_XS[i];
      const group = new THREE.Group();
      group.position.set(qx, 0, 40);

      const dark = new THREE.MeshStandardMaterial({ color: COLORS.craneDark, roughness: 0.7 });
      const mid = new THREE.MeshStandardMaterial({ color: COLORS.craneMid, roughness: 0.7 });
      const light = new THREE.MeshStandardMaterial({ color: COLORS.craneLight, roughness: 0.7 });
      this.themeMats.push(
        { mat: dark, light: COLORS.craneDark, dark: COLORS_DARK.craneDark },
        { mat: mid, light: COLORS.craneMid, dark: COLORS_DARK.craneMid },
        { mat: light, light: COLORS.craneLight, dark: COLORS_DARK.craneLight }
      );

      const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, cast = true): THREE.Mesh => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        mesh.position.set(x, y, z);
        mesh.castShadow = cast;
        mesh.receiveShadow = true;
        group.add(mesh);
        return mesh;
      };

      addBox(46, 4, 20, 0, 2, 0, light);
      addBox(5, 54, 5, -14, 31, 0, dark);
      addBox(5, 54, 5, 14, 31, 0, dark);
      addBox(64, 7, 9, 0, 60, 0, mid);
      /* Angled boom spanning deck (over ship) ↔ shore set (over the apron) so
       * the trolley sweeps in both x and z — a true two-axis QC transfer. */
      const deckPt = new THREE.Vector3(QC_DECK_X, 50, QC_BOOM_Z);
      const shorePt = new THREE.Vector3(QC_SHORE_X, 50, QC_SHORE_Z);
      const boom = addBox(deckPt.distanceTo(shorePt), 5, 5, 0, 50, 0, mid);
      boom.position.set((deckPt.x + shorePt.x) / 2, 50, (deckPt.z + shorePt.z) / 2);
      boom.rotation.y = Math.atan2(-(shorePt.z - deckPt.z), shorePt.x - deckPt.x);
      this.quayBooms.push(boom);

      /* Container trolley + spreader riding the boom. */
      const trolleyMat = new THREE.MeshStandardMaterial({ color: COLORS.craneMid, roughness: 0.7 });
      const trolley = new THREE.Mesh(new THREE.BoxGeometry(7, 3.5, 5), trolleyMat);
      trolley.position.set(0, 51.5, 0);
      trolley.castShadow = true;
      group.add(trolley);

      const spreaderMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.5, metalness: 0.4 });
      const spreader = new THREE.Group();
      const spreaderFrame = new THREE.Mesh(new THREE.BoxGeometry(7.5, 1.4, 6.5), spreaderMat);
      spreaderFrame.castShadow = true;
      spreader.add(spreaderFrame);
      for (const [px, pz] of [[-3.4, -2.9], [3.4, -2.9], [-3.4, 2.9], [3.4, 2.9]] as const) {
        const pin = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 2.6, 10), spreaderMat);
        pin.position.set(px, -1.6, pz);
        pin.castShadow = true;
        spreader.add(pin);
      }
      group.add(spreader);

      const hookCable = new THREE.Mesh(
        CRANE_CABLE_GEO,
        new THREE.MeshBasicMaterial({ color: 0x0f2744, transparent: true, opacity: 0.85 })
      );
      group.add(hookCable);

      /* Container the spreader carries; hangs below it and sways with it. */
      const loadBoxMat = new THREE.MeshStandardMaterial({
        map: makeContainerTexture(),
        color: CONTAINER_COLORS[i % CONTAINER_COLORS.length],
        roughness: 0.8,
      });
      const loadBox = new THREE.Mesh(QC_BOX_GEO, loadBoxMat);
      loadBox.position.y = -3.5;
      loadBox.castShadow = true;
      loadBox.visible = false;
      spreader.add(loadBox);

      this.quayTrolleys.push(trolley);
      this.quaySpreaders.push(spreader);
      this.quayHookCables.push(hookCable);
      this.quayLoadContainers.push(loadBox);

      /* Working-crane hot ring: accents the shore set slot while carrying. */
      const hotRingMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color(this.readAccentColor()),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const hotRing = new THREE.Mesh(new THREE.RingGeometry(6, 7.5, 48), hotRingMat);
      hotRing.rotation.x = -Math.PI / 2;
      hotRing.position.set(QC_SHORE_X, 0.15, QC_SHORE_Z);
      hotRing.visible = false;
      group.add(hotRing);
      this.quayHotRings.push({ mesh: hotRing, mat: hotRingMat });

      /* Grounded transfer stacks: deck-slot (bobbing with the ship) and
       * shore-slot (on the apron at the AGV set position). Seeded 2 / 1. */
      const deckStack = { count: 0, meshes: [] as THREE.Mesh[], baseX: qx + QC_DECK_X, baseY: 12.5, baseZ: 40 + QC_BOOM_Z };
      const shoreStack = { count: 0, meshes: [] as THREE.Mesh[], baseX: qx + QC_SHORE_X, baseY: 1.5, baseZ: 40 + QC_SHORE_Z };
      for (let l = 0; l < 2; l++) this.pushQcStack(deckStack, QC_STACK_MAX);
      this.pushQcStack(shoreStack, QC_STACK_MAX);
      this.quayDeckStacks.push(deckStack);
      this.quayShoreStacks.push(shoreStack);
      this.quayCarrying.push(false);
      this.quayPrevPhase.push(-1);
      this.quayGroups.push(group);
      this.quayGantry.push({ offset: 0, from: 0, target: 0, t0: 0, dur: 0, nextMove: 6 + i * 11 });

      const cab = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 8, 20), light);
      cab.position.set(16, 62, 0);
      cab.castShadow = true;
      cab.receiveShadow = true;
      group.add(cab);

      /* Blinking red aviation-warning beacon on the gantry top. */
      const beaconMat = new THREE.MeshStandardMaterial({
        color: 0x7f1d1d,
        emissive: 0xff4d4d,
        emissiveIntensity: 0.3,
        roughness: 0.5,
      });
      this.craneBeaconMats.push(beaconMat);
      this.glowMats.add(beaconMat);
      const beaconBase = new THREE.Mesh(new THREE.BoxGeometry(1, 1.4, 1), dark);
      beaconBase.position.set(0, 64, 0);
      beaconBase.castShadow = true;
      group.add(beaconBase);
      const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.1, 12, 12), beaconMat);
      beacon.position.set(0, 65.8, 0);
      beacon.layers.enable(1);
      group.add(beacon);

      const label = this.makeLabel(`QC-${i + 1}`, { scale: 0.06 });
      label.position.set(0, 82, 0);
      group.add(label);
      this.fadeLabels.push(label);

      this.scene.add(group);
    }
  }

  private buildShip(): void {
    const ship = new THREE.Group();
    ship.position.set(505, 0, 4);

    const hullMat = new THREE.MeshStandardMaterial({ color: 0x274060, roughness: 0.55, metalness: 0.35 });
    const hull = new THREE.Mesh(new THREE.BoxGeometry(800, 12, 30), hullMat);
    hull.position.y = 5;
    hull.castShadow = true;
    hull.receiveShadow = true;
    ship.add(hull);

    /* Waterline boot stripe + a low bow block so the hull reads as a ship. */
    const stripe = new THREE.Mesh(new THREE.BoxGeometry(800, 1.6, 30.4), new THREE.MeshStandardMaterial({ color: 0x8f1d2c, roughness: 0.6 }));
    stripe.position.y = 1.4;
    ship.add(stripe);
    const bow = new THREE.Mesh(new THREE.BoxGeometry(26, 3.5, 30), hullMat);
    bow.position.set(390, 12.2, 0);
    ship.add(bow);

    /* Deck container stacks: two rows inside the hull beam, 1–3 high. */
    const stackMats = CONTAINER_COLORS.map(
      (c) => new THREE.MeshStandardMaterial({ map: makeContainerTexture(), color: c, roughness: 0.8 })
    );
    const placeStack = (x: number, z: number, h: number) => {
      for (let l = 0; l < h; l++) {
        const box = new THREE.Mesh(QC_BOX_GEO, stackMats[(Math.floor(x / 40) + l) % stackMats.length]);
        box.position.set(x, 11 + 1.5 + l * 3, z);
        box.castShadow = true;
        ship.add(box);
      }
    };
    /* Leave a clear band where the quay cranes reach onto the deck so their
     * grounded transfer stacks don't fight the ship's own deck stacks. The
     * band covers the full gantry travel range (bay-pitch multiples). */
    const craneDeckXs = CRANE_XS.map((qx) => qx + QC_DECK_X - 505);
    for (let x = -320; x <= 320; x += 40) {
      if (craneDeckXs.some((cdx) => Math.abs(x - cdx) < 14 + QC_GANTRY_RANGE)) continue;
      const h = ((x / 40) % 3) === 0 ? 2 : 1;
      placeStack(x, -6, h);
      placeStack(x, 8, 1);
    }

    /* Superstructure (stern) + funnel, kept well inside the hull footprint. */
    const structMat = new THREE.MeshStandardMaterial({ color: 0x8fa3bb, roughness: 0.6 });
    const struct = new THREE.Mesh(new THREE.BoxGeometry(40, 18, 24), structMat);
    struct.position.set(-355, 12 + 9, 0);
    ship.add(struct);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(32, 8, 20), structMat);
    bridge.position.set(-355, 12 + 22, 0);
    ship.add(bridge);
    const funnel = new THREE.Mesh(new THREE.BoxGeometry(8, 14, 8), hullMat);
    funnel.position.set(-355, 12 + 32, 0);
    ship.add(funnel);
    const funnelCap = new THREE.Mesh(new THREE.BoxGeometry(10, 3, 10), new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.5 }));
    funnelCap.position.set(-355, 12 + 40, 0);
    ship.add(funnelCap);

    this.scene.add(ship);
    this.ship = ship;
  }

  /* Foam wakes + hull waterlines: children of the vessel groups so they drift
   * and bob with the hulls. Additive, so they glow on the dark night water. */
  private buildFoam(): void {
    const tex = makeFoamTexture();
    this.tugFoamMat = new THREE.MeshBasicMaterial({
      map: tex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.4,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.shipFoamMat = new THREE.MeshBasicMaterial({
      map: tex,
      color: 0xffffff,
      transparent: true,
      opacity: 0.3,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    if (this.tugboat) {
      const wakeGeo = new THREE.PlaneGeometry(4.6, 15);
      for (const side of [-1, 1]) {
        const wake = new THREE.Mesh(wakeGeo, this.tugFoamMat);
        wake.rotation.x = -Math.PI / 2;
        wake.rotation.z = side * 0.24;
        wake.position.set(side * 2.1, 0.32, -10);
        wake.userData.phase = side * 0.7;
        this.tugboat.add(wake);
        this.tugFoamMeshes.push(wake);
      }
      const bow = new THREE.Mesh(new THREE.PlaneGeometry(3.6, 5), this.tugFoamMat);
      bow.rotation.x = -Math.PI / 2;
      bow.position.set(0, 0.32, 3.6);
      this.tugboat.add(bow);
      this.tugFoamMeshes.push(bow);
    }

    if (this.ship) {
      const sideGeo = new THREE.PlaneGeometry(690, 3.6);
      for (const side of [-1, 1]) {
        const line = new THREE.Mesh(sideGeo, this.shipFoamMat);
        line.rotation.x = -Math.PI / 2;
        line.position.set(0, 0.28, side * 15.8);
        this.ship.add(line);
        this.shipFoamMeshes.push(line);
      }
      const bowGeo = new THREE.PlaneGeometry(34, 15);
      const bow = new THREE.Mesh(bowGeo, this.shipFoamMat);
      bow.rotation.x = -Math.PI / 2;
      bow.position.set(391, 0.34, 0);
      this.ship.add(bow);
      this.shipFoamMeshes.push(bow);
    }
  }

  private buildFacilities(): void {
    const gateBase = new THREE.Mesh(new THREE.BoxGeometry(46, 7, 12), new THREE.MeshStandardMaterial({ color: COLORS.gate, roughness: 0.8 }));
    gateBase.position.set(50, 3.5, 520);
    gateBase.castShadow = true;
    gateBase.receiveShadow = true;
    this.scene.add(gateBase);

    const gateBarMat = new THREE.MeshStandardMaterial({ color: 0xd97706, roughness: 0.8 });
    for (const sx of [-18, 18]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(3, 16, 3), gateBarMat);
      post.position.set(50 + sx, 11, 520);
      post.castShadow = true;
      this.scene.add(post);
    }
    const gateBar = new THREE.Mesh(new THREE.BoxGeometry(46, 3, 4), gateBarMat);
    gateBar.position.set(50, 20, 520);
    gateBar.castShadow = true;
    this.scene.add(gateBar);

    const gateLabel = this.makeLabel("GATE", { scale: 0.06 });
    gateLabel.position.set(50, 27, 520);
    this.scene.add(gateLabel);
    this.fadeLabels.push(gateLabel);

    const quayLabel = this.makeLabel("QUAY", { scale: 0.055 });
    quayLabel.position.set(505, 6, 22);
    this.scene.add(quayLabel);
    this.fadeLabels.push(quayLabel);

    const yard = new THREE.Mesh(new THREE.BoxGeometry(110, 5, 42), new THREE.MeshStandardMaterial({ color: COLORS.yard, roughness: 0.8 }));
    yard.position.set(455, 2.5, 513);
    yard.castShadow = true;
    yard.receiveShadow = true;
    this.scene.add(yard);

    const yardLabel = this.makeLabel("YARD", { scale: 0.06 });
    yardLabel.position.set(455, 12, 513);
    this.scene.add(yardLabel);
    this.fadeLabels.push(yardLabel);

    this.buildAreaCounters();

    this.addChargeStation("Charge-1", 800);
    this.addChargeStation("Charge-2", 880);
    this.addChargeStation("Charge-3", 960);
    this.addChargeStation("Charge-4", 150);
  }

  private buildAreaCounters(): void {
    const blockScale = 0.08;
    const otherScale = 0.072;
    // Per-block counters float above each storage block and include the block
    // name, current stock, and cumulative pick/drop traffic.
    for (const b of BLOCK_AREAS) {
      const letter = b.label.replace("Block ", "").trim(); // "A".."F"
      const sprite = this.makeLabel(`Block ${letter}  S0  P0 D0`, { scale: blockScale });
      sprite.position.set(b.x + b.w / 2, 50, b.y + b.h / 2);
      this.scene.add(sprite);
      this.fadeLabels.push(sprite);
      this.areaCounters.push({ sprite, kind: "block", id: letter });
    }
    // Per-quay counters above each quay crane.
    for (let i = 0; i < CRANE_XS.length; i++) {
      const sprite = this.makeLabel(`QC-${i + 1}  P0 D0`, { scale: otherScale });
      sprite.position.set(CRANE_XS[i], 95, 40);
      this.scene.add(sprite);
      this.fadeLabels.push(sprite);
      this.areaCounters.push({ sprite, kind: "quay", id: `QC-${i + 1}` });
    }
    // Yard and gate counters.
    const mk = (kind: "yard" | "gate", text: string, x: number, y: number, z: number) => {
      const sprite = this.makeLabel(text, { scale: otherScale });
      sprite.position.set(x, y, z);
      this.scene.add(sprite);
      this.fadeLabels.push(sprite);
      this.areaCounters.push({ sprite, kind, id: kind });
    };
    mk("yard", "Yard  S0  P0 D0", 455, 46, 513);
    mk("gate", "Gate  S0  P0 D0", 50, 58, 520);
  }

  setContainerWorkload(cs: ContainerState | null): void {
    const stock = cs?.stock ?? {};
    const areas = cs?.areas ?? {};
    const nodePicks = cs?.node_pickups ?? {};
    const nodeDrops = cs?.node_dropoffs ?? {};
    const blockScale = 0.08;
    const otherScale = 0.072;
    for (const c of this.areaCounters) {
      let text: string;
      let scale: number;
      if (c.kind === "block") {
        const p = nodePicks[c.id] ?? 0;
        const d = nodeDrops[c.id] ?? 0;
        const s = stock[`${c.id.toLowerCase()}-entry`] ?? (c.id in areas ? areas[c.id] : 0);
        text = `Block ${c.id}  S${s}  P${p} D${d}`;
        scale = blockScale;
      } else if (c.kind === "quay") {
        const p = nodePicks[c.id] ?? 0;
        const d = nodeDrops[c.id] ?? 0;
        text = `${c.id}  P${p} D${d}`;
        scale = otherScale;
      } else if (c.kind === "yard") {
        const p = nodePicks["yard"] ?? 0;
        const d = nodeDrops["yard"] ?? 0;
        text = `Yard  S${areas["yard"] ?? 0}  P${p} D${d}`;
        scale = otherScale;
      } else {
        const p = nodePicks["gate"] ?? 0;
        const d = nodeDrops["gate"] ?? 0;
        text = `Gate  S${areas["gate"] ?? 0}  P${p} D${d}`;
        scale = otherScale;
      }
      const fresh = this.makeLabel(text, { scale });
      if (c.sprite.material) (c.sprite.material as THREE.Material).dispose();
      c.sprite.material = fresh.material;
    }
  }

  private addChargeStation(id: string, cx: number): void {
    const chargeMat = new THREE.MeshStandardMaterial({ color: COLORS.charge, roughness: 0.7 });
    const base = new THREE.Mesh(new THREE.BoxGeometry(24, 6, 14), chargeMat);
    base.position.set(cx, 3, 520);
    base.castShadow = true;
    base.receiveShadow = true;
    this.scene.add(base);

    const beaconMat = new THREE.MeshStandardMaterial({
      color: 0x059669,
      emissive: 0x10b981,
      emissiveIntensity: 0.6,
      roughness: 0.4,
    });
    const beacon = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 10, 16), beaconMat);
    beacon.position.set(cx, 12, 520);
    beacon.castShadow = true;
    this.scene.add(beacon);
    this.chargeBeaconMats.set(id, beaconMat);
    this.chargeStationPos.set(id, new THREE.Vector3(cx, 22, 520));

    const label = this.makeLabel(`CHARGE-${id.replace("Charge-", "")}`, { scale: 0.05 });
    label.position.set(cx, 18, 520);
    this.scene.add(label);
    this.fadeLabels.push(label);
  }

  private buildYardContainers(): void {
    /* The yard facility is a raised platform (top at y=5); sit stacks on it. */
    const yardMat = new THREE.MeshStandardMaterial({ map: makeContainerTexture(), color: 0xffffff, roughness: 0.8 });
    const boxGeo = new THREE.BoxGeometry(12, 7, 20);
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();

    const yard = new THREE.InstancedMesh(boxGeo, yardMat, YARD_CONTAINERS.length * 2);
    let index = 0;
    for (const c of YARD_CONTAINERS) {
      for (let l = 0; l < 2; l++) {
        matrix.setPosition(c.x, 5 + 3.5 + l * 7, c.y);
        yard.setMatrixAt(index++, matrix);
      }
    }
    yard.instanceMatrix.needsUpdate = true;
    yard.castShadow = true;
    yard.receiveShadow = true;
    this.scene.add(yard);

    /* Loose stacks on open apron ground (bottom at y=0), clear of all roads. */
    const scatterTotal = SCATTERED_CONTAINERS.reduce((sum, _, i) => sum + 1 + (i % 2), 0);
    const scatterMat = new THREE.MeshStandardMaterial({ map: makeContainerTexture(), color: 0xffffff, roughness: 0.8 });
    const scatter = new THREE.InstancedMesh(boxGeo, scatterMat, scatterTotal);
    index = 0;
    SCATTERED_CONTAINERS.forEach((c, i) => {
      const h = 1 + (i % 2);
      for (let l = 0; l < h; l++) {
        matrix.setPosition(c.x, 3.5 + l * 7, c.y);
        scatter.setMatrixAt(index, matrix);
        scatter.setColorAt(index, color.setHex(CONTAINER_COLORS[(i + l) % CONTAINER_COLORS.length]));
        index++;
      }
    });
    scatter.instanceMatrix.needsUpdate = true;
    if (scatter.instanceColor) scatter.instanceColor.needsUpdate = true;
    scatter.castShadow = true;
    scatter.receiveShadow = true;
    this.scene.add(scatter);
  }

  /* Fake ambient occlusion: soft dark radial blobs grounded at the base of
   * the big vertical structures, so they read as sitting in the scene rather
   * than floating. One instanced quad; per-instance y matches the surface. */
  private buildContactShadows(): void {
    const spots: { x: number; z: number; r: number; s: number; y: number }[] = [];
    for (const p of this.chargeStationPos.values()) spots.push({ x: p.x, z: p.z, r: 26, s: 0.5, y: 0.55 });
    spots.push({ x: 50, z: 520, r: 34, s: 0.45, y: 0.55 });
    spots.push({ x: 455, z: 513, r: 60, s: 0.35, y: 0.55 });
    for (const c of SCATTERED_CONTAINERS) spots.push({ x: c.x, z: c.y, r: 17, s: 0.6, y: 0.05 });

    const geo = new THREE.PlaneGeometry(1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({
      map: makeGlowTexture(),
      color: 0xffffff,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const inst = new THREE.InstancedMesh(geo, mat, spots.length);
    const m = new THREE.Matrix4();
    const col = new THREE.Color();
    spots.forEach((s, i) => {
      m.makeScale(s.r * 2, 1, s.r * 2);
      m.setPosition(s.x, s.y, s.z);
      inst.setMatrixAt(i, m);
      inst.setColorAt(i, col.setHex(0x0a1a30).multiplyScalar(s.s));
    });
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    this.scene.add(inst);
  }

  /* Painted charging-zone pads on the apron beneath each charge station. */
  private buildZoneDecals(): void {
    const tex = makePadTexture();
    const mat = new THREE.MeshBasicMaterial({
      map: tex,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    this.themeMats.push({ mat, light: 0xffffff, dark: 0x66788f });
    const geo = new THREE.PlaneGeometry(30, 22);
    geo.rotateX(-Math.PI / 2);
    for (const p of this.chargeStationPos.values()) {
      const d = new THREE.Mesh(geo, mat);
      d.position.set(p.x, 0.56, p.z);
      this.scene.add(d);
    }
  }

  /* Perimeter security fence around the facility + gatehouse at the gate. */
  private buildFence(): void {
    const postMat = new THREE.MeshStandardMaterial({ color: 0x45576b, roughness: 0.8, metalness: 0.4 });
    this.themeMats.push({ mat: postMat, light: 0x45576b, dark: 0x223143 });
    const railMat = new THREE.MeshStandardMaterial({ color: 0x39495b, roughness: 0.8, metalness: 0.4 });
    this.themeMats.push({ mat: railMat, light: 0x39495b, dark: 0x1c2838 });

    const postGeo = new THREE.BoxGeometry(0.7, 3.6, 0.7);
    const railGeo = new THREE.BoxGeometry(1, 0.16, 0.16);
    const addRun = (x1: number, z1: number, x2: number, z2: number) => {
      const dx = x2 - x1;
      const dz = z2 - z1;
      const len = Math.hypot(dx, dz);
      const n = Math.max(1, Math.round(len / 48));
      for (let i = 0; i <= n; i++) {
        const t = i / n;
        const post = new THREE.Mesh(postGeo, postMat);
        post.position.set(x1 + dx * t, 1.8, z1 + dz * t);
        post.castShadow = true;
        this.scene.add(post);
      }
      const midX = (x1 + x2) / 2;
      const midZ = (z1 + z2) / 2;
      const ang = Math.atan2(dz, dx);
      for (const ry of [1.2, 2.6]) {
        const rail = new THREE.Mesh(railGeo, railMat);
        rail.scale.x = len;
        rail.position.set(midX, ry, midZ);
        rail.rotation.y = ang;
        rail.castShadow = true;
        this.scene.add(rail);
      }
    };

    /* Perimeter: west, east, north edges; south opens to the quay apron.
     * Gap in the north run for the gate at x=50. */
    addRun(0, 80, 0, 560);
    addRun(1000, 80, 1000, 560);
    addRun(0, 560, 34, 560);
    addRun(66, 560, 1000, 560);

    /* Gatehouse next to the gate, sitting on the facility apron. */
    const bodyMat = new THREE.MeshStandardMaterial({ color: 0xc9d4e0, roughness: 0.85 });
    this.themeMats.push({ mat: bodyMat, light: 0xc9d4e0, dark: 0x2c3f57 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x55677c, roughness: 0.7 });
    this.themeMats.push({ mat: roofMat, light: 0x55677c, dark: 0x1c2838 });
    const winMat = new THREE.MeshStandardMaterial({
      color: 0xfff2d0,
      emissive: 0xffe6a8,
      emissiveIntensity: 1.2,
      roughness: 0.4,
    });
    this.glowMats.add(winMat);
    this.gatehouseWinMat = winMat;

    const hut = new THREE.Mesh(new THREE.BoxGeometry(14, 6, 10), bodyMat);
    hut.position.set(12, 3, 545);
    hut.castShadow = true;
    hut.receiveShadow = true;
    this.scene.add(hut);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(16, 0.8, 12), roofMat);
    roof.position.set(12, 6.4, 545);
    roof.castShadow = true;
    this.scene.add(roof);
    for (const wx of [-3, 3]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(3.4, 2, 0.3), winMat);
      win.position.set(12 + wx, 3, 540.4);
      win.layers.enable(1);
      this.scene.add(win);
    }
  }

  /* ------------------------------------------------------------------ */
  /* Effects setup                                                        */
  /* ------------------------------------------------------------------ */

  private buildPulseRings(): void {
    const accent = new THREE.Color(this.readAccentColor());
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: accent.clone(),
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(RING_PULSE_GEO, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.y = 0.1;
      mesh.visible = false;
      this.scene.add(mesh);
      this.pulseRings.push({ mesh, mat, t: 0, active: false });
    }

    /* Selection marker: soft cone of light over the selected vehicle. */
    const beam = new THREE.Group();
    const coneMat = new THREE.MeshBasicMaterial({
      color: accent.clone(),
      transparent: true,
      opacity: 0.09,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 13, 120, 24, 1, true), coneMat);
    cone.position.y = 60;
    const diskMat = new THREE.MeshBasicMaterial({
      color: accent.clone(),
      transparent: true,
      opacity: 0.25,
      depthWrite: false,
    });
    const disk = new THREE.Mesh(new THREE.CircleGeometry(11, 32), diskMat);
    disk.rotation.x = -Math.PI / 2;
    disk.position.y = 0.1;
    beam.add(cone, disk);
    beam.visible = false;
    this.scene.add(beam);
    this.selectionBeam = beam;
    this.beamConeMat = coneMat;
    this.beamDiskMat = diskMat;
  }

  /* Control-room radar sweep: a broad ring that periodically washes over the
   * whole yard, additive at night so it reads like a scan pulse. */
  private buildScanSweep(): void {
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(this.readAccentColor()),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.985, 1, 96), mat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(500, 0.6, 280);
    mesh.visible = false;
    this.scene.add(mesh);
    this.scanRing = { mesh, mat };
  }

  /* Fading tech grid laid over the yard floor. A custom shader draws the grid
   * lines in world space and fades them out radially from the yard center, so
   * the dark floor reads as an active monitoring surface instead of dead space. */
  private buildTechGrid(): void {
    const gridSize = 1120;
    const geo = new THREE.PlaneGeometry(gridSize, gridSize);
    geo.rotateX(-Math.PI / 2);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(this.readAccentColor()) },
        uCenter: { value: DEFAULT_TARGET.clone() },
        uCell: { value: 56.0 },
        uMajorStep: { value: 4.0 },
        uFadeRadius: { value: 520.0 },
        uOpacity: { value: 0.18 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vWorld;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vWorld = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }
      `,
      fragmentShader: /* glsl */ `
        #include <tonemapping_pars_fragment>
        #include <colorspace_pars_fragment>
        uniform vec3 uColor;
        uniform vec3 uCenter;
        uniform float uCell;
        uniform float uMajorStep;
        uniform float uFadeRadius;
        uniform float uOpacity;
        varying vec3 vWorld;

        void main() {
          vec2 p = vWorld.xz - uCenter.xz;
          float dist = length(p);
          float fade = 1.0 - smoothstep(uFadeRadius * 0.35, uFadeRadius, dist);

          vec2 cell = p / uCell;
          vec2 g = abs(fract(cell) - 0.5) / fwidth(cell);
          float minor = 1.0 - min(min(g.x, g.y), 1.0);

          vec2 majorCell = p / (uCell * uMajorStep);
          vec2 gm = abs(fract(majorCell) - 0.5) / fwidth(majorCell);
          float major = 1.0 - min(min(gm.x, gm.y), 1.0);

          float line = max(minor * 0.5, major);
          float alpha = line * fade * uOpacity;
          vec3 col = uColor;
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor = vec4(col, alpha);
        }
      `,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(DEFAULT_TARGET.x, 0.06, DEFAULT_TARGET.z);
    mesh.renderOrder = 1;
    this.scene.add(mesh);
    this.gridShaderMat = mat;
  }

  /* Ship funnel smoke: a pool of soft sprites that billow up, drift with the
   * wind, and fade. The funnel sits at the stern superstructure top. */
  private buildSmoke(): void {
    const tex = makeGlowTexture();
    const count = 24;
    const fx: SmokeFx = {
      sprites: [],
      mats: [],
      age: new Array(count).fill(Infinity),
      life: new Array(count).fill(1),
      vx: new Array(count).fill(0),
      vy: new Array(count).fill(0),
      vz: new Array(count).fill(0),
      next: 0,
      emit: 0,
      origin: new THREE.Vector3(505 - 355, 12 + 42, 4),
    };
    for (let i = 0; i < count; i++) {
      const mat = new THREE.SpriteMaterial({
        map: tex,
        color: 0xd8dee6,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.NormalBlending,
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.scene.add(sprite);
      fx.sprites.push(sprite);
      fx.mats.push(mat);
    }
    this.smokeFx = fx;
  }

  /* Re-tint every accent-driven FX when the theme accent changes. */
  private syncAccentFx(): void {
    const c = this.accentColor;
    if (this.scanRing) this.scanRing.mat.color.copy(c);
    for (const r of this.pulseRings) r.mat.color.copy(c);
    if (this.beamConeMat) this.beamConeMat.color.copy(c);
    if (this.beamDiskMat) this.beamDiskMat.color.copy(c);
    if (this.gridShaderMat) this.gridShaderMat.uniforms.uColor.value.copy(c);
  }

  /* Night starfield inside the sky dome; fades in with the day/night crossfade. */
  private buildStars(): void {
    const count = 600;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(THREE.MathUtils.randFloat(0, 1));
      const r = 3400;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 2.5,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
    });
    const points = new THREE.Points(geo, mat);
    points.renderOrder = -1;
    this.scene.add(points);
    this.starsMat = mat;
  }

  private buildPostProcessing(): void {
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;

    try {
      const w = Math.max(this.container.clientWidth, 1);
      const h = Math.max(this.container.clientHeight, 1);
      const size = new THREE.Vector2(w, h);

      this.bloomComposer = new EffectComposer(this.renderer);
      this.bloomComposer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(size, 0.85, 0.6, 0.12);
      this.bloomComposer.addPass(this.bloomPass);
      this.bloomComposer.renderToScreen = false;

      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      const addGlow = new ShaderPass(AddGlowShader);
      addGlow.uniforms.tGlow.value = this.bloomComposer.readBuffer.texture;
      this.composer.addPass(addGlow);
      this.cinematicPass = new ShaderPass(CinematicShader);
      this.composer.addPass(this.cinematicPass);
      this.composer.addPass(new OutputPass());

      this.bloomEnabled = true;
    } catch {
      this.bloomEnabled = false;
    }
  }

  /** Render only emissive objects (camera layer 1) and bloom them. */
  private renderGlowLayer(): void {
    const composer = this.bloomComposer;
    if (!composer) return;

    const colors: number[] = [];
    for (const mat of this.glowMats) {
      colors.push(mat.color.getHex());
      mat.color.set(0x000000);
    }
    const bg = this.scene.background;
    const clearColor = this.renderer.getClearColor(new THREE.Color()).clone();
    const clearAlpha = this.renderer.getClearAlpha();

    this.scene.background = null;
    this.renderer.setClearColor(0x000000, 0);
    this.camera.layers.set(1);
    composer.render();
    this.camera.layers.set(0);

    this.scene.background = bg;
    this.renderer.setClearColor(clearColor, clearAlpha);
    let i = 0;
    for (const mat of this.glowMats) mat.color.setHex(colors[i++]);
  }

  private triggerPulse(pos: THREE.Vector3): void {
    const ring = this.pulseRings.find((r) => !r.active);
    if (!ring) return;
    ring.active = true;
    ring.t = 0;
    ring.mesh.position.set(pos.x, 0.1, pos.z);
    ring.mesh.scale.set(1, 1, 1);
    ring.mesh.visible = true;
    ring.mat.opacity = 0.45;
  }

  /** Ground pulse at a node position (container drop-off confirmation). */
  private triggerGroundPulse(pos: THREE.Vector3, _containerDrop?: boolean): void {
    this.triggerPulse(pos);
  }

  private ensureTrail(node: AgvNode): void {
    if (node.trail) return;
    const N = TRAIL_POINTS;
    const positions = new Float32Array(N * 3);
    const colors = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const k = Math.pow(i / (N - 1), 2);
      colors[i * 3] = this.trailBg.r + (this.accentColor.r - this.trailBg.r) * k;
      colors[i * 3 + 1] = this.trailBg.g + (this.accentColor.g - this.trailBg.g) * k;
      colors[i * 3 + 2] = this.trailBg.b + (this.accentColor.b - this.trailBg.b) * k;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    geometry.setDrawRange(0, 0);
    const material = new THREE.LineBasicMaterial({
      vertexColors: true,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });
    const line = new THREE.Line(geometry, material);
    this.scene.add(line);
    node.trail = { line, geometry, positions, count: 0, lastSample: 0 };
  }

  private recolorTrail(trail: TrailState): void {
    const attr = trail.geometry.attributes.color as THREE.BufferAttribute;
    for (let i = 0; i < TRAIL_POINTS; i++) {
      const k = Math.pow(i / (TRAIL_POINTS - 1), 2);
      attr.setXYZ(
        i,
        this.trailBg.r + (this.accentColor.r - this.trailBg.r) * k,
        this.trailBg.g + (this.accentColor.g - this.trailBg.g) * k,
        this.trailBg.b + (this.accentColor.b - this.trailBg.b) * k
      );
    }
    attr.needsUpdate = true;
  }

  private updateChargers(motion: ReadonlyMap<string, AgvMotionState>): void {
    const active = new Set<string>();
    for (const state of motion.values()) {
      const agv = state.agv;
      if (agv.status !== "charging" || !agv.charging_station_destination) continue;
      const sid = agv.charging_station_destination;
      active.add(sid);
      const node = this.agvs.get(agv.id);
      if (!node) continue;
      const station = this.chargeStationPos.get(sid);
      if (!station) continue;
      const fx = this.chargers.get(sid);
      if (fx) {
        fx.agvPos.copy(node.group.position);
        fx.stationPos.copy(station);
      } else {
        const geometry = new THREE.BufferGeometry();
        const positions = new Float32Array(FX_N * 3);
        geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
        const material = new THREE.PointsMaterial({
          color: 0x67e8f9,
          size: 1.6,
          transparent: true,
          opacity: 0.9,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        });
        const points = new THREE.Points(geometry, material);
        this.scene.add(points);
        this.chargers.set(sid, {
          points,
          material,
          geometry,
          positions,
          t: 0,
          stationPos: station.clone(),
          agvPos: node.group.position.clone(),
        });
      }
    }
    for (const [sid, fx] of this.chargers) {
      if (active.has(sid)) continue;
      this.scene.remove(fx.points);
      fx.geometry.dispose();
      fx.material.dispose();
      this.chargers.delete(sid);
    }
  }

  /* ---------------------------------------------------------------- */
  /* AGVs                                                               */
  /* ---------------------------------------------------------------- */

  private createAgvNode(id: string): AgvNode {
    const group = new THREE.Group();
    const isCrane = id.startsWith("CRANE-");
    let cableMesh: THREE.Mesh | null = null;
    let loadMesh: THREE.Mesh | null = null;
    let loadMatObj: THREE.MeshStandardMaterial | null = null;
    const wheels: THREE.Mesh[] = [];
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.85 });
    const addWheels = (positions: readonly (readonly [number, number])[]) => {
      for (const [wx, wz] of positions) {
        const wheel = new THREE.Mesh(AGV_WHEEL_GEO, wheelMat);
        wheel.position.set(wx, 1.05, wz);
        wheel.castShadow = true;
        group.add(wheel);
        wheels.push(wheel);
      }
    };
    let brakeMat: THREE.MeshStandardMaterial | null = null;
    let blinkerLMat: THREE.MeshStandardMaterial | null = null;
    let blinkerRMat: THREE.MeshStandardMaterial | null = null;
    let headMat: THREE.MeshStandardMaterial | null = null;

    const bodyMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.55, metalness: 0.2 });
    const body = new THREE.Mesh(isCrane ? CRANE_BODY_GEO : AGV_BODY_GEO, bodyMat);
    body.position.y = isCrane ? 2 : 3;
    body.castShadow = true;
    body.receiveShadow = true;
    body.userData.agvId = id;
    group.add(body);

    if (isCrane) {
      const cabMat = new THREE.MeshStandardMaterial({ color: COLORS.cab, roughness: 0.5, metalness: 0.3 });
      const cab = new THREE.Mesh(AGV_CAB_GEO, cabMat);
      cab.position.set(0, 4.6, 4.5);
      cab.castShadow = true;
      group.add(cab);

      const gearMat = new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.7 });
      const mast = new THREE.Mesh(CRANE_MAST_GEO, gearMat);
      mast.position.set(0, 9, -3);
      mast.castShadow = true;
      group.add(mast);

      const boom = new THREE.Mesh(CRANE_BOOM_GEO, gearMat);
      boom.position.set(0, 13.5, -6);
      boom.castShadow = true;
      group.add(boom);

      const hookMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.5, metalness: 0.4 });
      const hook = new THREE.Mesh(CRANE_HOOK_GEO, hookMat);
      hook.position.set(0, 10.8, -12);
      hook.castShadow = true;
      group.add(hook);

      const cable = new THREE.Mesh(
        CRANE_CABLE_GEO,
        new THREE.MeshBasicMaterial({ color: 0x0f2744, transparent: true, opacity: 0.85 })
      );
      cable.visible = false;
      group.add(cable);
      cableMesh = cable;

      addWheels([
        [-3.5, 6.2],
        [3.5, 6.2],
        [-3.5, -6.2],
        [3.5, -6.2],
      ]);
    } else {
      const cabMat = new THREE.MeshStandardMaterial({ color: COLORS.cab, roughness: 0.5, metalness: 0.3 });
      const cab = new THREE.Mesh(AGV_CAB_GEO, cabMat);
      cab.position.set(0, 6.8, 0);
      cab.castShadow = true;
      cab.receiveShadow = true;
      group.add(cab);

      addWheels([
        [-3.4, 4.4],
        [3.4, 4.4],
        [-3.4, -4.4],
        [3.4, -4.4],
      ]);

      const headlightMat = new THREE.MeshStandardMaterial({
        color: 0xfff3c4,
        emissive: 0xffe29a,
        emissiveIntensity: 1.3,
        roughness: 0.4,
      });
      this.glowMats.add(headlightMat);
      const headlight = new THREE.Mesh(new THREE.BoxGeometry(1.6, 1.3, 0.4), headlightMat);
      headlight.position.set(0, 3.1, 6.7);
      headlight.layers.enable(1);
      group.add(headlight);
      headMat = headlightMat;

      brakeMat = new THREE.MeshStandardMaterial({
        color: 0x7f1d1d,
        emissive: 0xff4d4d,
        emissiveIntensity: 0.4,
        roughness: 0.6,
      });
      this.glowMats.add(brakeMat);
      const brake = new THREE.Mesh(BRAKE_GEO, brakeMat);
      brake.position.set(0, 3.1, -6.7);
      brake.layers.enable(1);
      group.add(brake);

      blinkerLMat = new THREE.MeshStandardMaterial({
        color: 0x78350f,
        emissive: 0xffb703,
        emissiveIntensity: 0,
        roughness: 0.6,
      });
      this.glowMats.add(blinkerLMat);
      blinkerRMat = blinkerLMat.clone();
      this.glowMats.add(blinkerRMat);
      const blinkerL = new THREE.Mesh(LIGHT_GEO, blinkerLMat);
      blinkerL.position.set(-2.9, 3.1, 6.7);
      blinkerL.layers.enable(1);
      const blinkerR = new THREE.Mesh(LIGHT_GEO, blinkerRMat);
      blinkerR.position.set(2.9, 3.1, 6.7);
      blinkerR.layers.enable(1);
      group.add(blinkerL, blinkerR);

      const loadMat = new THREE.MeshStandardMaterial({
        color: CONTAINER_COLORS[id.charCodeAt(id.length - 1) % CONTAINER_COLORS.length],
        map: makeContainerTexture(),
        roughness: 0.8,
      });
      const load = new THREE.Mesh(AGV_LOAD_GEO, loadMat);
      load.position.set(0, 6.5, 0);
      load.castShadow = true;
      load.visible = false;
      group.add(load);
      loadMesh = load;
      loadMatObj = loadMat;
    }

    this.glowMats.add(bodyMat);
    body.layers.enable(1);

    const ringMat = new THREE.MeshBasicMaterial({ color: 0xf97316, transparent: true, opacity: 0.75, side: THREE.DoubleSide, depthWrite: false });
    const ring = new THREE.Mesh(AGV_RING_GEO, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.08;
    ring.visible = false;
    group.add(ring);

    const label = this.makeLabel(id.replace("AGV-", ""), {
      color: "#0f2744",
      scale: 0.055,
      font: "700 42px monospace",
      border: "rgba(249,115,22,0.55)",
    });
    label.position.y = isCrane ? 18 : 10.6;
    group.add(label);
    this.fadeLabels.push(label);

    const pos = new THREE.Vector3();
    this.scene.add(group);
    this.agvBodyMeshes.push(body);

    return {
      group,
      body,
      bodyMat,
      ring,
      label,
      target: new THREE.Vector3(),
      hasTarget: false,
      route: null,
      routeKey: "",
      routeMat: null,
      routePoints: [],
      from: pos.clone(),
      to: pos.clone(),
      moveStart: 0,
      towed: false,
      towingId: "",
      cable: cableMesh,
      baseY: isCrane ? 2 : 3,
      heading: Math.PI,
      targetHeading: Math.PI,
      wheels,
      brakeMat: isCrane ? null : brakeMat,
      blinkerLMat: isCrane ? null : blinkerLMat,
      blinkerRMat: isCrane ? null : blinkerRMat,
      headMat: isCrane ? null : headMat,
      bead: null,
      beadMat: null,
      trail: null,
      load: loadMesh,
      loaded: false,
      loadT0: 0,
      loadMat: loadMatObj,
      currentTaskId: null,
    };
  }

  private removeAgv(id: string): void {
    const node = this.agvs.get(id);
    if (!node) return;
    this.scene.remove(node.group);
    this.agvBodyMeshes = this.agvBodyMeshes.filter((m) => m.userData.agvId !== id);
    this.fadeLabels = this.fadeLabels.filter((l) => l !== node.label);

    // Dispose every per-AGV material (body, cab, lights, ring, load, label
    // sprite) and un-register the glow ones. Geometries are shared module
    // assets and stay put; the label's canvas texture is per-label and is
    // disposed with its material. The shared container atlas must survive a
    // load material's disposal.
    node.group.traverse((obj) => {
      const owner = obj as THREE.Mesh;
      const mat = owner.material as THREE.Material | THREE.Material[] | undefined;
      if (!mat) return;
      const list = Array.isArray(mat) ? mat : [mat];
      for (const m of list) {
        if (!m) continue;
        this.glowMats.delete(m as THREE.MeshStandardMaterial);
        if ((m as THREE.MeshStandardMaterial).map === containerTexture) {
          m.dispose();
        } else {
          disposeMaterial(m);
        }
      }
    });

    this.wasMoving.delete(id);
    if (this.hoveredId === id) this.setHover(null);
    if (node.bead) {
      this.scene.remove(node.bead);
      if (node.beadMat) this.glowMats.delete(node.beadMat);
      node.bead.geometry.dispose();
      if (node.beadMat) node.beadMat.dispose();
    }
    if (node.trail) {
      this.scene.remove(node.trail.line);
      node.trail.geometry.dispose();
      disposeMaterial(node.trail.line.material);
    }
    if (node.route) {
      this.routeLayer.remove(node.route);
      node.route.geometry.dispose();
      disposeMaterial(node.route.material);
    }
    this.agvs.delete(id);
  }

  private setHover(id: string | null): void {
    if (this.hoveredId === id) return;
    this.hoveredId = id;
    this.onHoverAgv?.(id);
  }

  private updateRoute(node: AgvNode, path: string[]): void {
    if (node.route) {
      this.routeLayer.remove(node.route);
      node.route.geometry.dispose();
      disposeMaterial(node.route.material);
      node.route = null;
      node.routePoints = [];
    }
    if (path.length < 2) return;

    const points: THREE.Vector3[] = [];
    for (const id of path) {
      const n = this.nodeMap.get(id);
      if (!n) continue;
      const p = toWorld(n.x, n.y);
      points.push(new THREE.Vector3(p.x, 0.78, p.z));
    }
    if (points.length < 2) return;
    node.routePoints = points;

    if (!node.bead) {
      const beadMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        emissive: 0xffe29a,
        emissiveIntensity: 1.4,
        roughness: 0.3,
      });
      const bead = new THREE.Mesh(BEAD_GEO, beadMat);
      bead.layers.enable(1);
      this.scene.add(bead);
      node.bead = bead;
      node.beadMat = beadMat;
      this.glowMats.add(beadMat);
    }
    node.bead.visible = false;

    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    const material = makeRouteDashMaterial(0xb9cdea, 0.55);
    const line = new THREE.Line(geometry, material);
    line.computeLineDistances();
    this.routeLayer.add(line);
    node.route = line;
    node.routeMat = material;
  }

  private swapRouteMaterial(node: AgvNode, mat: THREE.LineBasicMaterial | THREE.ShaderMaterial): void {
    if (node.routeMat) node.routeMat.dispose();
    node.route!.material = mat;
    node.routeMat = mat;
  }

  private refreshSelection(): void {
    const accent = this.readAccentColor();
    const accentColor = new THREE.Color(accent);
    this.refreshTaskMarkers();
    for (const [id, node] of this.agvs) {
      const selected = id === this.selectedId;
      if (!node.route) continue;
      if (this.selectedId) {
        node.route.visible = selected;
        if (!selected) continue;
        if (node.routeMat instanceof THREE.ShaderMaterial) {
          this.swapRouteMaterial(node, new THREE.LineBasicMaterial({
            color: accentColor,
            transparent: true,
            opacity: 1,
            depthWrite: false,
          }));
        } else {
          (node.routeMat as THREE.LineBasicMaterial).color.set(accentColor);
        }
      } else {
        /* No selection: keep the material dashed (ready for a future swap)
         * but hide the line — routes only appear for a focused AGV. */
        node.route.visible = false;
        if (!(node.routeMat instanceof THREE.ShaderMaterial)) {
          this.swapRouteMaterial(node, makeRouteDashMaterial(0xb9cdea, 0.55));
          node.route.computeLineDistances();
        } else {
          node.routeMat.uniforms.uColor.value.set(0xb9cdea);
          node.routeMat.uniforms.uOpacity.value = 0.55;
        }
      }
      if (node.bead) node.bead.visible = selected;
      if (!this.routesVisible && node.route) node.route.visible = false;
    }
  }

  /* ---------------------------------------------------------------- */
  /* Helpers                                                            */
  /* ---------------------------------------------------------------- */

  private agvColor(status: string, accent: string): number {
    switch (status) {
      case "en_route": return new THREE.Color(accent).getHex();
      case "charging": return 0x34d399;
      case "maintenance": return 0xf43f5e;
      case "disabled": return 0x334155;
      default: return 0x94a3b8;
    }
  }

  private readAccentColor(): string {
    if (typeof document === "undefined") return "#f97316";
    const v = getComputedStyle(document.documentElement).getPropertyValue("--color-accent").trim();
    return v || "#f97316";
  }

  private makeLabel(
    text: string,
    opts: {
      color?: string;
      scale?: number;
      font?: string;
      width?: number;
      height?: number;
      bg?: string;
      border?: string;
    } = {}
  ): THREE.Sprite {
    const font = opts.font ?? "700 44px 'IBM Plex Mono', ui-monospace, monospace";
    const color = opts.color ?? "#0f2744";
    const bg = opts.bg ?? "rgba(255,255,255,0.92)";
    const border = opts.border ?? "rgba(249,115,22,0.85)";
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    let width = opts.width ?? 256;
    const height = opts.height ?? 64;
    if (ctx) {
      ctx.font = font;
      const textWidth = ctx.measureText(text).width;
      width = Math.ceil(textWidth) + 48;
      canvas.width = width;
      canvas.height = height;
      ctx.font = font;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = bg;
      this.roundRect(ctx, 1, 1, width - 2, height - 2, 16);
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = border;
      this.roundRect(ctx, 1.5, 1.5, width - 3, height - 3, 15);
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillText(text, width / 2, height / 2 + 1);
    } else {
      canvas.width = width;
      canvas.height = height;
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.anisotropy = 4;
    const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
    const sprite = new THREE.Sprite(material);
    const scale = opts.scale ?? 0.08;
    sprite.scale.set(width * scale, height * scale, 1);
    return sprite;
  }

  private roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  private zoomBy(factor: number): void {
    const dir = new THREE.Vector3().subVectors(this.camera.position, this.controls.target);
    const dist = clamp(dir.length() * factor, this.controls.minDistance, this.controls.maxDistance);
    dir.setLength(dist);
    this.camera.position.copy(this.controls.target).add(dir);
    this.controls.update();
  }

  /* ---------------------------------------------------------------- */
  /* Events / loop                                                      */
  /* ---------------------------------------------------------------- */

  private handlePointerDown = (event: PointerEvent): void => {
    this.lastInput = this.now;
    if (this.tourActive) {
      this.tourActive = false;
      this.tourAnim = null;
      this.controls.enabled = true;
    }
    if (event.button !== 0) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.agvBodyMeshes, false);
    if (hits.length > 0) {
      const id = hits[0].object.userData.agvId as string | undefined;
      if (id) this.onSelectAgv(id);
    }
  };

  private handlePointerMove = (event: PointerEvent): void => {
    if (event.buttons > 0) this.lastInput = this.now;
    if (event.pointerType !== "mouse" || event.buttons > 0) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1
    );
    this.raycaster.setFromCamera(ndc, this.camera);
    const hits = this.raycaster.intersectObjects(this.agvBodyMeshes, false);
    const id = hits.length > 0 ? (hits[0].object.userData.agvId as string | undefined) ?? null : null;
    this.renderer.domElement.style.cursor = id ? "pointer" : "";
    this.setHover(id);
  };

  private handlePointerLeave = (): void => {
    this.renderer.domElement.style.cursor = "";
    this.setHover(null);
  };

  private handleResize = (): void => {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.composer?.setSize(width, height);
    this.bloomComposer?.setSize(width, height);
  };

  private animate = (): void => {
    if (this.disposed) return;
    this.animId = requestAnimationFrame(this.animate);
    this.timer.update();
    /* Clamp delta so a hidden-tab resume (or a slow frame) never teleports
     * the wheels / bob / crane motion. */
    const delta = Math.min(this.timer.getDelta(), 0.05);
    this.now += delta;
    const now = this.now;

    /* Day/night sky crossfade: the sun glow and water ease toward the theme
     * target. The background / fog / sky colors stay on --color-navy. */
    this.skyNight += (this.skyNightTarget - this.skyNight) * Math.min(1, delta * 1.8);
    if (this.skyMat) this.skyMat.uniforms.uNight.value = this.skyNight;
    if (this.waterUniforms) {
      this.waterUniforms.uNight.value = this.skyNight;
      this.waterUniforms.uDeep.value.lerpColors(this.waterDay[0], this.waterNight[0], this.skyNight);
      this.waterUniforms.uShallow.value.lerpColors(this.waterDay[1], this.waterNight[1], this.skyNight);
    }

    /* Starfield fades in with the night crossfade. */
    if (this.starsMat) this.starsMat.opacity = this.skyNight * 0.85;

    /* Sun FX: god-rays + glow are day-only and breathe slowly; the fan slowly
     * rotates around the sun axis so the light never reads as static. */
    const day = 1 - this.skyNight;
    if (this.sunGlowMat) {
      this.sunGlowMat.opacity = day * (0.42 + 0.1 * Math.sin(now * 0.5));
    }
    const breathe = (phase: number) => 0.5 + 0.5 * Math.sin(now * 0.35 + phase);
    for (let i = 0; i < this.sunRays.length; i++) {
      const m = this.sunRays[i].material as THREE.MeshBasicMaterial;
      m.opacity = day * (0.12 + 0.05 * breathe(i * 1.9));
    }
    for (let i = 0; i < this.yardRays.length; i++) {
      const m = this.yardRays[i];
      const mat = m.material as THREE.MeshBasicMaterial;
      const ph = m.userData.phase as number;
      mat.opacity = day * (0.05 + 0.025 * breathe(ph));
      m.position.x = (m.userData.baseX as number) + Math.sin(now * 0.09 + ph) * 34;
    }

    /* Time-dependent fog: denser at night, with a slow drift so the haze
     * never reads as static. Pulled in so far rows visibly haze out and the
     * yard reads with aerial perspective (igloo-style depth layering). */
    if (this.scene.fog instanceof THREE.Fog) {
      const drift = Math.sin(now * 0.12) * 60;
      this.scene.fog.near = 1150 - this.skyNight * 320 + drift * 0.4;
      this.scene.fog.far = 3300 - this.skyNight * 1250 + drift;
    }

    for (const [id, node] of this.agvs) {
      const t = clamp((performance.now() - node.moveStart) / BROADCAST_MS, 0, 1);
      const te = easeInOutCubic(t); /* accelerate / brake at each node leg */
      node.group.position.lerpVectors(node.from, node.to, te);
      node.ring.rotation.z += delta * 2;

      /* Smoothly turn toward the travel heading (local +Z is forward). */
      let diff = node.targetHeading - node.heading;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      const turning = Math.abs(diff) > 0.04;
      node.heading += diff * Math.min(1, delta * 7);
      node.group.rotation.y = node.heading;

      /* Subtle drive bob while moving. */
      const moving = Math.hypot(node.to.x - node.from.x, node.to.z - node.from.z) > 1;
      node.body.position.y = node.baseY + (moving ? Math.abs(Math.sin(now * 16)) * 0.12 : 0);

      /* Wheels spin, brake light, turn signals. */
      if (node.wheels.length) {
        const spin = moving ? delta * 9 : 0;
        for (const w of node.wheels) w.rotation.x += spin;
      }
      if (node.brakeMat) node.brakeMat.emissiveIntensity = moving ? 0.12 : 0.85;
      if (node.blinkerLMat && node.blinkerRMat) {
        const blinkOn = Math.sin(now * 14) > 0;
        const level = turning && blinkOn ? 1.5 : 0;
        node.blinkerLMat.emissiveIntensity = turning && diff > 0 ? level : 0;
        node.blinkerRMat.emissiveIntensity = turning && diff < 0 ? level : 0;
      }
      if (node.headMat) node.headMat.emissiveIntensity = this.darkTheme ? 1.3 : 0;

      /* Departure pulse ring. */
      const wasMoving = this.wasMoving.get(id) ?? false;
      if (moving && !wasMoving) this.triggerPulse(node.group.position);
      this.wasMoving.set(id, moving);

      /* Motion trail. */
      if (node.trail) {
        const tr = node.trail;
        const ms = performance.now();
        if (moving && ms - tr.lastSample >= 30) {
          tr.lastSample = ms;
          tr.positions.copyWithin(0, 3);
          const p = node.group.position;
          tr.positions[(TRAIL_POINTS - 1) * 3] = p.x;
          tr.positions[(TRAIL_POINTS - 1) * 3 + 1] = p.y;
          tr.positions[(TRAIL_POINTS - 1) * 3 + 2] = p.z;
          if (tr.count < TRAIL_POINTS) tr.count++;
          (tr.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
          tr.geometry.setDrawRange(TRAIL_POINTS - tr.count, tr.count);
        } else if (!moving) {
          tr.count = Math.max(0, tr.count - delta * 6);
          tr.geometry.setDrawRange(TRAIL_POINTS - tr.count, tr.count);
        }
        tr.line.visible = this.trailsVisible && tr.count >= 2;
      } else if (moving) {
        this.ensureTrail(node);
      }

      /* Route bead (selected AGV): travels along its route. */
      const pts = node.routePoints;
      if (node.bead && pts.length > 1) {
        let total = 0;
        const segs: number[] = [];
        for (let i = 0; i < pts.length - 1; i++) {
          const d = pts[i].distanceTo(pts[i + 1]);
          segs.push(d);
          total += d;
        }
        if (total > 0) {
          let target = ((now * 9) % total + total) % total;
          let idx = 0;
          let acc = 0;
          while (idx < segs.length - 1 && acc + segs[idx] < target) {
            acc += segs[idx];
            idx++;
          }
          const k = segs[idx] > 0 ? (target - acc) / segs[idx] : 0;
          node.bead.position.lerpVectors(pts[idx], pts[idx + 1], k);
          node.bead.position.y = 0.8;
        }
      }

      /* Animated dashes: the dash pattern flows toward the destination so the
       * route reads as motion rather than a static marker. */
      if (node.routeMat instanceof THREE.ShaderMaterial) {
        node.routeMat.uniforms.uDashOffset.value -= delta * 9;
      }

      /* Carried container: pop in/out with a quick rise + scale on change. */
      if (node.load) {
        const lt = (performance.now() - node.loadT0) / 300;
        if (node.loaded && lt < 1) {
          const k = easeInOutCubic(clamp(lt, 0, 1));
          const s = 0.35 + 0.65 * k;
          node.load.scale.set(s, s, s);
          node.load.position.y = 6.5 + (1 - k) * 1.2;
        } else {
          node.load.scale.setScalar(1);
          node.load.position.y = 6.5;
        }
      }
    }

    /* Task marker beacons bob gently so pickup/dropoff reads as living. */
    for (let i = 0; i < this.taskMarkerGlobes.length; i++) {
      const globe = this.taskMarkerGlobes[i];
      globe.position.y = 6.5 + Math.sin(now * 2.4 + i * 1.7) * 0.6;
      globe.rotation.y += delta * 1.4;
    }

    /* Selection / hover feedback (ring + emissive), owned by the frame loop so
       it stays in sync even between 100ms fleet broadcasts. */
    const hovered = this.hoveredId;
    for (const [id, node] of this.agvs) {
      const selected = id === this.selectedId;
      const hov = !selected && id === hovered;
      node.ring.visible = selected || hov;
      if (selected) {
        node.bodyMat.emissive.set(this.accentColor);
        node.bodyMat.emissiveIntensity = 0.5;
      } else if (hov) {
        node.bodyMat.emissive.set(this.accentColor);
        node.bodyMat.emissiveIntensity = 0.35;
      } else {
        node.bodyMat.emissive.set(0x000000);
        node.bodyMat.emissiveIntensity = 0;
      }
    }

    /* Fade labels with camera distance to reduce clutter. */
    const camPos = this.camera.position;
    for (const label of this.fadeLabels) {
      label.getWorldPosition(this._scratch);
      const opacity = clamp(1.6 - this._scratch.distanceTo(camPos) / 1000, 0, 1);
      (label.material as THREE.SpriteMaterial).opacity = this.labelsVisible ? opacity : 0;
    }

    /* Ambient life: water shimmer, charging beacons, quay-boom sway. */
    if (this.waterUniforms) {
      this.waterUniforms.uTime.value = now;
      this.waterUniforms.uCameraPos.value.copy(camPos);
    }
    if (this.cinematicPass) this.cinematicPass.uniforms.uTime.value = now;
    const beaconPulse = 0.6 + 0.35 * Math.sin(now * 4);
    for (const st of this.chargingStations) {
      const mat = this.chargeBeaconMats.get(st);
      if (mat) mat.emissiveIntensity = this.darkTheme ? beaconPulse : 0.2;
    }
    for (let i = 0; i < this.quayBooms.length; i++) {
      /* Occasional gantry travel to an adjacent deck bay: slide along the rails
       * to a bay-pitch-aligned offset, dwell, then repeat. The transfer stacks
       * are synced below so the crane's grab point stays grounded. */
      const g = this.quayGantry[i];
      if (now >= g.nextMove && now >= g.t0 + g.dur) {
        const shifts = [-1, 0, 1];
        let shift = shifts[Math.floor(Math.random() * shifts.length)];
        if (shift === 0 && Math.random() < 0.35) shift = Math.random() < 0.5 ? -1 : 1;
        const target = clamp(shift * QC_GANTRY_RANGE, -QC_GANTRY_RANGE, QC_GANTRY_RANGE);
        if (Math.abs(target - g.offset) < 1) {
          g.nextMove = now + 10;
        } else {
          g.from = g.offset;
          g.target = target;
          g.t0 = now;
          g.dur = 2.6 + Math.random() * 2;
          g.nextMove = now + g.dur + 13 + Math.random() * 16;
        }
      }
      const tk = now <= g.t0 ? 0 : clamp((now - g.t0) / g.dur, 0, 1);
      g.offset = tk >= 1 ? g.target : THREE.MathUtils.lerp(g.from, g.target, easeInOutCubic(tk));
      this.quayGroups[i].position.x = CRANE_XS[i] + g.offset;

      this.quayBooms[i].rotation.z = Math.sin(now * 0.9 + i * 1.4) * 0.02;
      this.updateQcLoader(i, now);

      /* Working-crane hot ring pulses under the shore slot while carrying. */
      const hr = this.quayHotRings[i];
      if (hr) {
        const carrying = this.quayCarrying[i];
        hr.mesh.visible = carrying;
        if (carrying) {
          const pulse = 0.5 + 0.5 * Math.sin(now * 5 + i * 1.3);
          hr.mat.opacity = 0.3 + 0.3 * pulse;
          hr.mesh.scale.setScalar(1 + 0.07 * pulse);
        }
      }
    }
    /* Blinking red beacons on the crane gantries. */
    for (let i = 0; i < this.craneBeaconMats.length; i++) {
      const blink = 0.35 * (Math.sin(now * 4 + i * 2.1) > 0.3 ? 1 : 0.15);
      this.craneBeaconMats[i].emissiveIntensity = this.darkTheme ? 0.3 + blink * 2.2 : 0.15;
    }
    /* Tugboat drifting + bobbing on the harbour water. */
    if (this.tugboat) {
      const t = now * 0.0004;
      this.tugboat.position.x = 180 + Math.sin(t) * 42;
      this.tugboat.position.z = -140 + Math.cos(t * 1.4) * 26;
      this.tugboat.position.y = 0.5 * Math.sin(now * 0.5);
      this.tugboat.rotation.y = 0.8 + Math.sin(t * 0.7) * 0.4;
    }
    /* Berthed ship bobbing on the swell. */
    if (this.ship) {
      this.ship.position.y = 0.35 * Math.sin(now * 0.6);
      this.ship.rotation.z = 0.004 * Math.sin(now * 0.45);
      /* Deck transfer stacks ride the ship so the crane's grab stays grounded. */
      const bob = this.ship.position.y;
      for (const ds of this.quayDeckStacks) {
        for (const m of ds.meshes) m.position.y = m.userData.baseY + bob;
      }
    }
    /* Foam wakes breathe with the swell. */
    if (this.tugFoamMat) {
      this.tugFoamMat.opacity = 0.4 * (0.75 + 0.25 * Math.sin(now * 1.9));
      for (const m of this.tugFoamMeshes) {
        m.scale.y = 1 + 0.22 * Math.sin(now * 0.8 + (m.userData.phase ?? 0));
      }
    }
    if (this.shipFoamMat) {
      this.shipFoamMat.opacity = 0.3 * (0.8 + 0.2 * Math.sin(now * 1.3));
      for (const m of this.shipFoamMeshes) {
        m.scale.y = 1 + 0.1 * Math.sin(now * 0.7 + (m.userData.phase ?? 0));
      }
    }
    /* Transfer stacks follow the crane gantry so a travelling crane keeps its
     * grounded deck / shore grab points directly below the trolley. */
    for (let i = 0; i < this.quayShoreStacks.length; i++) {
      const ox = this.quayGantry[i].offset;
      for (const m of this.quayShoreStacks[i].meshes) m.position.x = m.userData.baseX + ox;
    }
    for (let i = 0; i < this.quayDeckStacks.length; i++) {
      const ox = this.quayGantry[i].offset;
      for (const m of this.quayDeckStacks[i].meshes) m.position.x = m.userData.baseX + ox;
    }

    /* Departure pulse rings. */
    for (const ring of this.pulseRings) {
      if (!ring.active) continue;
      ring.t += delta;
      const k = ring.t / 0.7;
      if (k >= 1) {
        ring.active = false;
        ring.mesh.visible = false;
        continue;
      }
      const s = 1 + k * 6;
      ring.mesh.scale.set(s, s, 1);
      ring.mat.opacity = 0.45 * (1 - k);
    }

    /* Radar scan sweep across the yard, one pass every few seconds. */
    if (this.scanRing) {
      const sr = this.scanRing;
      const phase = now % 9;
      if (phase < 3.2) {
        const k = phase / 3.2;
        const e = 1 - (1 - k) * (1 - k);
        const r = 1 + e * 640;
        sr.mesh.visible = true;
        sr.mesh.scale.set(r, r, 1);
        sr.mat.opacity = (this.darkTheme ? 0.5 : 0.3) * (1 - k);
      } else {
        sr.mesh.visible = false;
      }
    }

    /* Ship funnel smoke: billow up + drift with the wind, then fade out. */
    if (this.smokeFx) {
      const sm = this.smokeFx;
      sm.emit += delta * 1.6;
      while (sm.emit >= 1) {
        sm.emit -= 1;
        const idx = sm.next;
        sm.next = (sm.next + 1) % sm.sprites.length;
        const s = sm.sprites[idx];
        const m = sm.mats[idx];
        s.position.set(
          sm.origin.x + (Math.random() - 0.5) * 4,
          sm.origin.y + (Math.random() - 0.5) * 2,
          sm.origin.z + (Math.random() - 0.5) * 4
        );
        s.visible = true;
        m.opacity = 0.22;
        s.scale.setScalar(6 + Math.random() * 5);
        sm.age[idx] = 0;
        sm.life[idx] = 3.5 + Math.random() * 2;
        sm.vx[idx] = 8 + Math.random() * 6;
        sm.vy[idx] = 5 + Math.random() * 5;
        sm.vz[idx] = (Math.random() - 0.5) * 4;
      }
      for (let i = 0; i < sm.sprites.length; i++) {
        if (!isFinite(sm.age[i])) continue;
        sm.age[i] += delta;
        if (sm.age[i] >= sm.life[i]) {
          sm.sprites[i].visible = false;
          sm.mats[i].opacity = 0;
          sm.age[i] = Infinity;
          continue;
        }
        const k = sm.age[i] / sm.life[i];
        sm.sprites[i].position.x += sm.vx[i] * delta;
        sm.sprites[i].position.y += sm.vy[i] * delta;
        sm.sprites[i].position.z += sm.vz[i] * delta;
        sm.sprites[i].scale.multiplyScalar(1 + delta * 0.35);
        sm.mats[i].opacity = 0.22 * (1 - k);
      }
    }

    /* Charging energy arcs. */
    for (const fx of this.chargers.values()) {
      fx.t += delta * 0.6;
      const p0 = fx.stationPos;
      const p3 = fx.agvPos;
      const bx = p0.x + (p3.x - p0.x) * 0.33;
      const by = p0.y + 26;
      const bz = p0.z + (p3.z - p0.z) * 0.33;
      const cx = p0.x + (p3.x - p0.x) * 0.66;
      const cy = p0.y + 32;
      const cz = p0.z + (p3.z - p0.z) * 0.66;
      for (let i = 0; i < FX_N; i++) {
        const t = (fx.t + i / FX_N) % 1;
        const it = 1 - t;
        const it2 = it * it;
        const it3 = it2 * it;
        const t2 = t * t;
        const t3 = t2 * t;
        fx.positions[i * 3] = it3 * p0.x + 3 * it2 * t * bx + 3 * it * t2 * cx + t3 * p3.x;
        fx.positions[i * 3 + 1] = it3 * p0.y + 3 * it2 * t * by + 3 * it * t2 * cy + t3 * p3.y;
        fx.positions[i * 3 + 2] = it3 * p0.z + 3 * it2 * t * bz + 3 * it * t2 * cz + t3 * p3.z;
      }
      (fx.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    }

    for (const node of this.agvs.values()) {
      if (node.towingId) {
        const towed = this.agvs.get(node.towingId);
        if (towed) this.updateCable(node, towed);
        else if (node.cable) node.cable.visible = false;
      } else if (node.cable) {
        node.cable.visible = false;
      }
    }

    if (this.resetAnim) {
      const t = clamp((now - this.resetAnim.t0) / this.resetAnim.dur, 0, 1);
      const e = easeInOutCubic(t);
      this.camera.position.lerpVectors(this.resetAnim.fromPos, this.resetAnim.toPos, e);
      this.controls.target.lerpVectors(this.resetAnim.fromTarget, this.resetAnim.toTarget, e);
      this.controls.update();
      if (t >= 1) {
        this.resetAnim = null;
        this.controls.enabled = true;
      }
    } else if (this.tourAnim && this.tourActive) {
      const t = clamp((now - this.tourAnim.t0) / this.tourAnim.dur, 0, 1);
      const e = easeInOutCubic(t);
      this.camera.position.lerpVectors(this.tourAnim.fromPos, this.tourAnim.toPos, e);
      this.controls.target.lerpVectors(this.tourAnim.fromTarget, this.tourAnim.toTarget, e);
      this.controls.update();
      if (t >= 1) this.advanceTour();
    }

    /* Selection beam + follow camera. */
    if (this.selectionBeam) {
      const sel = this.selectedId ? this.agvs.get(this.selectedId) : null;
      if (sel) {
        this.selectionBeam.visible = true;
        this.selectionBeam.position.x = sel.group.position.x;
        this.selectionBeam.position.z = sel.group.position.z;
      } else {
        this.selectionBeam.visible = false;
      }
    }
    /* Recurring ground-pulse under the selected vehicle. */
    if (this.selectedId) {
      const sel = this.agvs.get(this.selectedId);
      if (sel && now - this.focusPulseAt > 1.5) {
        this.focusPulseAt = now;
        this.triggerPulse(sel.group.position);
      }
    }
    if (this.followId) {
      const fn = this.agvs.get(this.followId);
      if (fn) this.controls.target.lerp(fn.group.position, Math.min(1, delta * 4));
    }

    /* Idle breathing camera: once the operator leaves it alone for a few
     * seconds, the rig slowly drifts around the yard for a gentle parallax. */
    const idle = now - this.lastInput > 4;
    if (idle && !this.tourActive && !this.resetAnim && !this.followId && this.controls.enabled) {
      const a = now * 0.05 + this.driftSeed;
      this.controls.target.set(
        DEFAULT_TARGET.x + Math.sin(a) * 24,
        0,
        DEFAULT_TARGET.z + Math.cos(a * 0.8) * 24
      );
    }

    /* Arc transfer animations (container pickup / dropoff). */
    this.updateArcs();

    this.controls.update();
    if (this.bloomEnabled && this.composer) {
      this.renderGlowLayer();
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  };

  /** Drive one QC's alternating pick → carry → set cycle between the ship deck
   *  and the shore-side AGV lane. Phases alternate unload / load per cycle and
   *  containers come from / go to the grounded deck & shore stacks. */
  private updateQcLoader(i: number, now: number): void {
    const trolley = this.quayTrolleys[i];
    const spreader = this.quaySpreaders[i];
    const cable = this.quayHookCables[i];
    const loadBox = this.quayLoadContainers[i];
    const deckStack = this.quayDeckStacks[i];
    const shoreStack = this.quayShoreStacks[i];

    const bob = this.ship ? this.ship.position.y : 0;
    /* Trolley / spreader / cable are children of the crane group, so travel in
     * LOCAL (crane-group) coords; the grounded stacks are scene children and
     * use the corresponding world positions (qx + x, 40 + z). */
    const deckPt = new THREE.Vector3(QC_DECK_X, 0, QC_BOOM_Z);
    const shorePt = new THREE.Vector3(QC_SHORE_X, 0, QC_SHORE_Z);

    const phaseOff = i * (QC_CYCLE / 3);
    const ct = (((now + phaseOff) % QC_CYCLE) + QC_CYCLE) % QC_CYCLE;
    const dir = Math.floor((now + phaseOff) / QC_CYCLE) % 2 === 0 ? 1 : -1; /* 1 = deck→shore */
    const startPt = dir === 1 ? deckPt : shorePt;
    const endPt = dir === 1 ? shorePt : deckPt;

    /* Timeline (fractions of QC_CYCLE). */
    const p = {
      grabStart: 0.7,
      grabEnd: 1.4,
      liftEnd: 2.1,
      travelEnd: 4.2,
      lowerEnd: 4.9,
      releaseEnd: 5.6,
      riseEnd: 6.3,
    };
    const ramp = (a: number, b: number, t: number) => {
      if (t <= a) return 0;
      if (t >= b) return 1;
      return easeInOutCubic((t - a) / (b - a));
    };

    /* Discrete phase to trigger one-shot grab / release stack transitions. */
    const phase =
      ct < p.grabStart ? 0
      : ct < p.grabEnd ? 1
      : ct < p.liftEnd ? 2
      : ct < p.travelEnd ? 3
      : ct < p.lowerEnd ? 4
      : ct < p.releaseEnd ? 5
      : 6;
    const prevPhase = this.quayPrevPhase[i];
    if (prevPhase !== -1 && prevPhase < 1 && phase >= 1) {
      const source = dir === 1 ? deckStack : shoreStack;
      this.quayCarrying[i] = this.popQcStack(source);
    } else if (prevPhase < 6 && phase >= 6) {
      this.pushQcStack(dir === 1 ? shoreStack : deckStack, QC_STACK_MAX);
      this.quayCarrying[i] = false;
    }
    this.quayPrevPhase[i] = phase;

    /* Grounded surfaces: a grab sits on the top box of the source stack, a
     * place lands on the next free slot of the target stack. Counts already
     * reflect the grab (pop) / release (push) above, so the per-phase offset
     * keeps the carried box on the exact level it engaged / will occupy. */
    const srcLevel = Math.max(0, (dir === 1 ? deckStack : shoreStack).count - (phase >= 1 ? 0 : 1));
    const dstLevel = Math.max(0, (dir === 1 ? shoreStack : deckStack).count - (phase >= 6 ? 1 : 0));
    const startSurface = dir === 1 ? QC_DECK_Y + bob + srcLevel * 3 : QC_SHORE_Y + srcLevel * 3;
    const endSurface = dir === 1 ? QC_SHORE_Y + dstLevel * 3 : QC_DECK_Y + bob + dstLevel * 3;

    let hy: number;
    if (ct < p.grabStart) hy = THREE.MathUtils.lerp(QC_LIFT_Y, startSurface, ramp(0, p.grabStart, ct));
    else if (ct < p.grabEnd) hy = startSurface;
    else if (ct < p.liftEnd) hy = THREE.MathUtils.lerp(startSurface, QC_LIFT_Y, ramp(p.grabEnd, p.liftEnd, ct));
    else if (ct < p.lowerEnd) hy = THREE.MathUtils.lerp(QC_LIFT_Y, endSurface, ramp(p.travelEnd, p.lowerEnd, ct));
    else if (ct < p.releaseEnd) hy = endSurface;
    else if (ct < p.riseEnd) hy = THREE.MathUtils.lerp(endSurface, QC_LIFT_Y, ramp(p.releaseEnd, p.riseEnd, ct));
    else hy = QC_LIFT_Y;

    let tt: number;
    if (ct < p.liftEnd) tt = 0;
    else if (ct < p.travelEnd) tt = ramp(p.liftEnd, p.travelEnd, ct);
    else if (ct < p.riseEnd) tt = 1;
    else tt = 1 - ramp(p.riseEnd, QC_CYCLE, ct);

    const tlx = THREE.MathUtils.lerp(startPt.x, endPt.x, tt);
    const tlz = THREE.MathUtils.lerp(startPt.z, endPt.z, tt);
    trolley.position.set(tlx, 51.5, tlz);

    /* Pendulum sway while the spreader is travelling (not during dwells). */
    const sway = ct >= p.liftEnd && ct < p.lowerEnd
      ? Math.sin(now * 3.2 + i) * 0.55 * (0.5 + 0.5 * Math.sin(tt * Math.PI))
      : 0;
    spreader.position.set(tlx + sway, hy, tlz + sway * 0.6);

    const cableTopY = 51.5 - 1.75;
    const cableBotY = hy + 0.7;
    const len = Math.max(cableTopY - cableBotY, 2);
    cable.position.set(spreader.position.x, (cableTopY + cableBotY) / 2, spreader.position.z);
    cable.scale.y = len;

    loadBox.visible = this.quayCarrying[i];
  }

  /** Acquire a pooled container mesh, place it on top of the given stack. */
  private pushQcStack(stack: { count: number; meshes: THREE.Mesh[]; baseX: number; baseY: number; baseZ: number }, maxH: number): void {
    if (stack.count >= maxH) return;
    const mesh = this.stackMeshFromPool();
    mesh.position.set(stack.baseX, stack.baseY + stack.count * 3, stack.baseZ);
    mesh.userData.baseY = stack.baseY + stack.count * 3;
    mesh.userData.baseX = stack.baseX;
    stack.meshes.push(mesh);
    stack.count++;
  }

  /** Take the top container off a stack, returning true if one was present. */
  private popQcStack(stack: { count: number; meshes: THREE.Mesh[]; baseX: number; baseY: number; baseZ: number }): boolean {
    if (stack.count <= 0) return false;
    const mesh = stack.meshes.pop()!;
    stack.count--;
    this.releaseStackMesh(mesh);
    return true;
  }

  /** Pooled container mesh (shared geometry, tinted per material in the pool). */
  private stackMeshFromPool(): THREE.Mesh {
    const mesh = this.stackPool.pop() ?? this.makeStackMesh();
    mesh.visible = true;
    return mesh;
  }

  private makeStackMesh(): THREE.Mesh {
    if (this.stackPoolMats.length < CONTAINER_COLORS.length) {
      this.stackPoolMats.push(
        new THREE.MeshStandardMaterial({
          map: makeContainerTexture(),
          color: CONTAINER_COLORS[this.stackPoolMats.length],
          roughness: 0.8,
        })
      );
    }
    const mat = this.stackPoolMats[this.stackPoolMats.length % CONTAINER_COLORS.length];
    const mesh = new THREE.Mesh(QC_BOX_GEO, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    return mesh;
  }

  private releaseStackMesh(mesh: THREE.Mesh): void {
    mesh.visible = false;
    this.stackPool.push(mesh);
  }

  /** Drop a container onto a node's transfer lane (block drop-off). Stacks sit
   *  against the block face (offset off the road lane) so a waiting AGV doesn't
   *  clip the pile. */
  private pushLaneStack(nodeId: string): void {
    if (!nodeId || nodeId.startsWith("CRANE-")) return;
    const n = this.nodeMap.get(nodeId);
    if (!n || n.type !== "block") return;
    let stack = this.laneStacks.get(nodeId);
    if (!stack) {
      stack = [];
      this.laneStacks.set(nodeId, stack);
    }
    if (stack.length >= QC_STACK_MAX) return;
    const p = toWorld(n.x, n.y);
    /* Top rows (a/b/c, z≈142) face blocks to the +z; bottom rows (d/e/f,
     * z≈437) face blocks to the −z. Push the pile toward the block face. */
    const towardBlock = n.y < 300 ? 12 : -12;
    const mesh = this.stackMeshFromPool();
    mesh.position.set(p.x, 1.5 + stack.length * 3, p.z + towardBlock);
    mesh.userData.baseY = 1.5 + stack.length * 3;
    stack.push(mesh);
  }

  /** Take the top container off a node's transfer lane (AGV pickup). */
  private popLaneStack(nodeId: string): void {
    const stack = this.laneStacks.get(nodeId);
    if (!stack || stack.length === 0) return;
    this.releaseStackMesh(stack.pop()!);
  }

  /* -------------------------------------------------------------- */
  /* Arc transfer animations                                         */
  /* -------------------------------------------------------------- */

  private triggerArc(
    fromPos: THREE.Vector3,
    toPos: THREE.Vector3,
    peakHeight: number,
    dur: number,
    onComplete?: () => void,
  ): void {
    const mesh = this.stackMeshFromPool();
    const mid = new THREE.Vector3().lerpVectors(fromPos, toPos, 0.5);
    mid.y = peakHeight;
    mesh.position.copy(fromPos);
    mesh.visible = true;
    this.arcAnims.push({ mesh, from: fromPos.clone(), to: toPos.clone(), t0: this.now, dur, peakHeight, onComplete });
  }

  private updateArcs(): void {
    for (let i = this.arcAnims.length - 1; i >= 0; i--) {
      const a = this.arcAnims[i];
      const t = clamp((this.now - a.t0) / a.dur, 0, 1);
      const e = easeInOutCubic(t);
      const x = THREE.MathUtils.lerp(a.from.x, a.to.x, e);
      const z = THREE.MathUtils.lerp(a.from.z, a.to.z, e);
      const baseY = THREE.MathUtils.lerp(a.from.y, a.to.y, e);
      const arcY = a.peakHeight * Math.sin(e * Math.PI);
      a.mesh.position.set(x, baseY + arcY, z);
      a.mesh.rotation.y += 0.04;
      if (t >= 1) {
        a.mesh.visible = false;
        this.releaseStackMesh(a.mesh);
        a.onComplete?.();
        this.arcAnims.splice(i, 1);
      }
    }
  }

  /** Ingest the latest task list; index by task id for load derivation + markers. */
  setTasks(tasks: TasksData): void {
    this.tasksById.clear();
    for (const group of [tasks.pending, tasks.active, tasks.completed]) {
      for (const t of group) {
        if (t.pickup_node && t.dropoff_node) {
          this.tasksById.set(t.id, { pickup: t.pickup_node, dropoff: t.dropoff_node });
        }
      }
    }
    this.refreshTaskMarkers();
  }

  /** Draw green/red markers at the selected AGV's task pickup and dropoff nodes. */
  private refreshTaskMarkers(): void {
    // Rebuild only when the (selected AGV, task) pair actually changes — this
    // used to tear down and recreate geometry/materials at up to 10 Hz while
    // an AGV was selected.
    const sel = this.selectedId ? this.agvs.get(this.selectedId) : undefined;
    const task = sel?.currentTaskId ? this.tasksById.get(sel.currentTaskId) : undefined;
    const key = sel && task ? `${this.selectedId}:${sel.currentTaskId}` : "";
    if (key && key === this.taskMarkerKey && this.taskMarkers) return;

    this.taskMarkerKey = key;
    if (this.taskMarkers) {
      this.scene.remove(this.taskMarkers);
      for (const m of this.taskMarkerMats) this.glowMats.delete(m);
      // Materials are per-marker; geometries are shared module assets (and
      // sprites share a global geometry), so only materials are disposed.
      this.taskMarkers.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.material) disposeMaterial(mesh.material as THREE.Material | THREE.Material[]);
      });
      this.taskMarkers = null;
      this.taskMarkerMats = [];
      this.taskMarkerGlobes = [];
    }
    if (!key || !sel || !task) return;
    const pickup = this.nodeMap.get(task.pickup);
    const dropoff = this.nodeMap.get(task.dropoff);
    if (!pickup || !dropoff) return;

    const group = new THREE.Group();
    this.addTaskMarker(group, pickup, 0x10b981, "P");
    this.addTaskMarker(group, dropoff, 0xf43f5e, "D");
    this.scene.add(group);
    this.taskMarkers = group;
  }

  private addTaskMarker(group: THREE.Group, node: GraphNode, color: number, label: string): void {
    const p = toWorld(node.x, node.y);

    /* Ground ring. */
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x000000,
      emissive: color,
      emissiveIntensity: 0.9,
      roughness: 0.4,
    });
    this.glowMats.add(ringMat);
    this.taskMarkerMats.push(ringMat);
    const ring = new THREE.Mesh(TASK_RING_GEO, ringMat);
    ring.position.set(p.x, 0.12, p.z);
    ring.rotation.x = -Math.PI / 2;
    ring.layers.enable(1);
    group.add(ring);

    /* Floating beacon: a vertical strobe + bobbing globe. */
    const beamMat = new THREE.MeshStandardMaterial({
      color: 0x000000,
      emissive: color,
      emissiveIntensity: 1.2,
      roughness: 0.3,
    });
    this.glowMats.add(beamMat);
    this.taskMarkerMats.push(beamMat);
    const beam = new THREE.Mesh(TASK_BEACON_GEO, beamMat);
    beam.position.set(p.x, 3, p.z);
    beam.layers.enable(1);
    group.add(beam);

    const globeMat = new THREE.MeshStandardMaterial({
      color: 0x000000,
      emissive: color,
      emissiveIntensity: 1.6,
      roughness: 0.2,
    });
    this.glowMats.add(globeMat);
    this.taskMarkerMats.push(globeMat);
    const globe = new THREE.Mesh(TASK_GLOBE_GEO, globeMat);
    globe.position.set(p.x, 6.5, p.z);
    globe.layers.enable(1);
    group.add(globe);
    this.taskMarkerGlobes.push(globe);

    /* Small label under the globe. */
    const sprite = this.makeLabel(label, {
      color: "#ffffff",
      font: "700 28px 'IBM Plex Mono', ui-monospace, monospace",
      scale: 0.16,
      height: 44,
      bg: "rgba(0,0,0,0.55)",
      border: "rgba(255,255,255,0.25)",
    });
    sprite.position.set(p.x, 1.6, p.z);
    group.add(sprite);
  }

  /** Derive the carried-container state for one AGV from its task + path. */
  private updateAgvLoad(node: AgvNode, state: AgvMotionState): void {
    if (!node.load) return;
    if (state.agv.is_crane || node.towed || state.agv.status === "disabled") {
      this.setAgvLoaded(node, false);
      return;
    }
    const task = state.agv.current_task_id ? this.tasksById.get(state.agv.current_task_id) : undefined;
    let loaded = false;
    if (task && state.path.length >= 2) {
      const pi = state.path.indexOf(task.pickup);
      const di = state.path.indexOf(task.dropoff);
      if (pi !== -1 && di !== -1 && di > pi) {
        const idx = clamp(state.agv.path_index, 0, state.path.length - 1);
        loaded = idx >= pi && idx < di;
      }
    }
    if (!node.group.userData.loadInit) {
      node.group.userData.loadInit = true;
      node.loaded = loaded;
      this.setAgvLoaded(node, loaded);
      return;
    }
    const prev = node.loaded;
    this.setAgvLoaded(node, loaded);
    const agvWorld = node.group.position.clone();
    agvWorld.y = 0;
    if (loaded && !prev) {
      node.loadT0 = performance.now();
      if (task) {
        this.popLaneStack(task.pickup);
        const pickupNode = this.nodeMap.get(task.pickup);
        if (pickupNode) {
          const pp = toWorld(pickupNode.x, pickupNode.y);
          const from = new THREE.Vector3(pp.x, 10, pp.z);
          const to = new THREE.Vector3(agvWorld.x, 10, agvWorld.z);
          this.triggerArc(from, to, 20, 0.6);
        }
      }
    } else if (!loaded && prev) {
      node.loadT0 = performance.now();
      if (task) {
        this.pushLaneStack(task.dropoff);
        const dropoffNode = this.nodeMap.get(task.dropoff);
        if (dropoffNode) {
          const dp = toWorld(dropoffNode.x, dropoffNode.y);
          const from = new THREE.Vector3(agvWorld.x, 10, agvWorld.z);
          const to = new THREE.Vector3(dp.x, 10, dp.z);
          this.triggerArc(from, to, 20, 0.6, () => {
            const nodeId = task.dropoff;
            if (nodeId in BLOCK_ENTRY_POSITIONS) {
              this.triggerGroundPulse(to, true);
            }
          });
        }
      }
    }
  }

  private setAgvLoaded(node: AgvNode, loaded: boolean): void {
    node.loaded = loaded;
    if (node.load) node.load.visible = loaded;
  }

  /** Stretch the crane's tow cable between it and the towed vehicle. */
  private updateCable(craneNode: AgvNode, towedNode: AgvNode): void {
    if (!craneNode.cable) return;
    const a = craneNode.group.position;
    const b = towedNode.group.position;
    const dir = new THREE.Vector3().subVectors(b, a);
    const len = dir.length();
    if (len < 1e-4) {
      craneNode.cable.visible = false;
      return;
    }
    craneNode.cable.visible = true;
    craneNode.cable.position.copy(dir).multiplyScalar(0.5);
    craneNode.cable.scale.set(1, 1, len);
    craneNode.cable.lookAt(b);
  }

  setLabelsVisible(v: boolean): void {
    this.labelsVisible = v;
  }

  setRoutesVisible(v: boolean): void {
    this.routesVisible = v;
    this.refreshSelection();
  }

  setTrailsVisible(v: boolean): void {
    this.trailsVisible = v;
  }

  setFollowAgv(id: string | null): void {
    this.followId = id;
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.animId);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener("pointerdown", this.handlePointerDown);
    this.renderer.domElement.removeEventListener("pointermove", this.handlePointerMove);
    this.renderer.domElement.removeEventListener("pointerleave", this.handlePointerLeave);
    this.renderer.domElement.removeEventListener("wheel", this.handleWheel);
    document.removeEventListener("visibilitychange", this.handleVisibility);
    this.controls.dispose();
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) disposeMaterial(mesh.material as THREE.Material | THREE.Material[]);
    });
    for (const fx of this.chargers.values()) {
      fx.geometry.dispose();
      fx.material.dispose();
    }
    this.pmrem?.dispose();
    this.envTex?.dispose();
    // The PMREM helper scene sits outside `this.scene`, so its dome geometry
    // needs its own disposal (the sky material is shared with the main scene).
    if (this.envScene) {
      this.envScene.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
      });
      this.envScene.clear();
      this.envScene = null;
    }
    this.composer?.dispose();
    this.bloomComposer?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
