import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { ShaderPass } from "three/examples/jsm/postprocessing/ShaderPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { BLOCK_AREAS, toWorld } from "../../helpers/yard";
import type { GraphNode } from "../../types";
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

/* Painted ship-name lettering (white on transparent, applied to the hull side). */
let shipNameTexture: THREE.CanvasTexture | null = null;
function makeShipNameTexture(): THREE.CanvasTexture {
  if (shipNameTexture) return shipNameTexture;
  const c = document.createElement("canvas");
  c.width = 1024;
  c.height = 96;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, 1024, 96);
  ctx.font = "700 64px 'IBM Plex Mono', ui-monospace, monospace";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillStyle = "#ffffff";
  ctx.fillText("AURORA PACIFIC", 512, 48);
  shipNameTexture = new THREE.CanvasTexture(c);
  shipNameTexture.colorSpace = THREE.SRGBColorSpace;
  shipNameTexture.anisotropy = 8;
  return shipNameTexture;
}

/* Dark "control room" variant of the ground palette */
const COLORS_DARK = {
  ground: 0x0f1826,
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
const TRAIL_POINTS = 18;
const FX_N = 14;

/* QC load-cycle animation. */
const QC_BOOM_Z = -34; /* boom/trolley/hook local z → world z=6 (over the ship) */
const QC_CYCLE = 6.5;
const QC_DECK_X = 48; /* trolley x above the ship deck (local) */
const QC_YARD_X = -34; /* trolley x above the shore-side set position (local) */
const QC_DECK_Y = 16; /* hook height when grabbing/placing on deck */
const QC_LIFT_Y = 40; /* hook height while carrying */
const QC_BOX_GEO = new THREE.BoxGeometry(14, 3, 10);

const CRANE_BODY_GEO = new THREE.BoxGeometry(9, 4, 17);
const CRANE_MAST_GEO = new THREE.BoxGeometry(2.5, 10, 2.5);
const CRANE_BOOM_GEO = new THREE.BoxGeometry(2.2, 2.2, 14);
const CRANE_HOOK_GEO = new THREE.CylinderGeometry(1.7, 1.7, 4, 12);
const CRANE_CABLE_GEO = new THREE.BoxGeometry(0.6, 0.6, 1);

/* Backend broadcasts a snapshot every ~100 ms; interpolate across that window. */
const BROADCAST_MS = 100;
/* Where a towed/disabled AGV is drawn relative to its rescue crane (world units). */
const TOW_OFFSET = 26;
/* Distance under which a crane parked at a disabled AGV counts as "with it". */
const CRANE_PROX = 22;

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

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/* ------------------------------------------------------------------ */
/* Shaders (water waves + selective-bloom composite)                    */
/* ------------------------------------------------------------------ */

const WATER_VERT = /* glsl */ `
  uniform float uTime;
  varying vec3 vWorldPos;
  void main() {
    vec3 p = position;
    float w1 = sin(p.x * 0.08 + uTime * 0.9) * cos(p.z * 0.07 + uTime * 0.6);
    float w2 = sin(p.x * 0.13 + p.z * 0.1 + uTime * 1.3);
    p.y += w1 * 0.6 + w2 * 0.5;
    vWorldPos = (modelMatrix * vec4(p, 1.0)).xyz;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
  }
`;

const WATER_FRAG = /* glsl */ `
  uniform float uTime;
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uSunDir;
  uniform vec3 uCameraPos;
  varying vec3 vWorldPos;

  float heightAt(vec2 p) {
    float w1 = sin(p.x * 0.08 + uTime * 0.9) * cos(p.y * 0.07 + uTime * 0.6);
    float w2 = sin(p.x * 0.13 + p.y * 0.1 + uTime * 1.3);
    return 0.6 * w1 + 0.5 * w2;
  }

  vec3 waterNormal(vec2 p) {
    float e = 0.7;
    float hx = heightAt(p + vec2(e, 0.0)) - heightAt(p - vec2(e, 0.0));
    float hz = heightAt(p + vec2(0.0, e)) - heightAt(p - vec2(0.0, e));
    return normalize(vec3(-hx / (2.0 * e), 1.0, -hz / (2.0 * e)));
  }

  void main() {
    vec2 pxz = vWorldPos.xz;
    vec3 n = waterNormal(pxz);
    vec3 v = normalize(uCameraPos - vWorldPos);
    vec3 r = reflect(-uSunDir, n);
    float spec = pow(max(dot(v, r), 0.0), 90.0) * 1.4;
    float glitter = pow(max(dot(n, uSunDir), 0.0), 42.0) * 0.5;
    float fres = pow(1.0 - max(dot(n, v), 0.0), 3.0);
    float shore = smoothstep(-150.0, 30.0, pxz.y);
    vec3 col = mix(uDeep, uShallow, shore);
    col = mix(col, vec3(0.8, 0.92, 1.0), fres * 0.55);
    col += vec3(1.0, 0.95, 0.82) * spec;
    col += vec3(0.7, 0.85, 1.0) * glitter;
    gl_FragColor = vec4(col, 0.94);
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
  routeMat: THREE.LineBasicMaterial | THREE.LineDashedMaterial | null;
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
  bead: THREE.Mesh | null;
  beadMat: THREE.MeshStandardMaterial | null;
  trail: TrailState | null;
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

interface ResetAnim {
  fromPos: THREE.Vector3;
  toPos: THREE.Vector3;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  t0: number;
  dur: number;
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
  private chargeBeaconMats = new Map<string, THREE.MeshStandardMaterial>();
  private chargeStationPos = new Map<string, THREE.Vector3>();
  private themeMats: { mat: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial; light: number; dark: number }[] = [];
  private hoveredId: string | null = null;
  private chargingStations = new Set<string>();
  private accentColor = new THREE.Color(0xf97316);
  private fadeLabels: THREE.Sprite[] = [];
  private quayBooms: THREE.Mesh[] = [];
  private quayTrolleys: THREE.Mesh[] = [];
  private quayHooks: THREE.Mesh[] = [];
  private quayHookCables: THREE.Mesh[] = [];
  private quayLoadContainers: THREE.Mesh[] = [];
  private ship: THREE.Group | null = null;
  private craneBeaconMats: THREE.MeshStandardMaterial[] = [];
  private tugboat: THREE.Group | null = null;
  private onHoverAgv: ((id: string | null) => void) | null;

  /* Post-processing (selective bloom). */
  private composer: EffectComposer | null = null;
  private bloomComposer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private glowMats = new Set<THREE.MeshStandardMaterial>();
  private bloomEnabled = false;

  /* Display toggles + follow camera. */
  private labelsVisible = true;
  private routesVisible = true;
  private trailsVisible = true;
  private followId: string | null = null;

  /* Ambient FX. */
  private chargers = new Map<string, ChargerFx>();
  private pulseRings: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; t: number; active: boolean }[] = [];
  private selectionBeam: THREE.Group | null = null;
  private wasMoving = new Map<string, boolean>();
  private trailBg = new THREE.Color(0xeaf2fb);
  private sunDir = new THREE.Vector3(-200, 900, 370).normalize();
  private ambientLight: THREE.AmbientLight | null = null;
  private hemiLight: THREE.HemisphereLight | null = null;
  private sunLight: THREE.DirectionalLight | null = null;
  private pmrem: THREE.PMREMGenerator | null = null;
  private waterUniforms: {
    uTime: { value: number };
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
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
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
    this.buildFacilities();
    this.buildFence();
    this.buildYardContainers();
    this.buildPulseRings();
    this.buildPostProcessing();
    this.setTheme(true);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    canvas.addEventListener("pointerdown", this.handlePointerDown);
    canvas.addEventListener("pointermove", this.handlePointerMove);
    canvas.addEventListener("pointerleave", this.handlePointerLeave);
    this.animate();
  }

  /* ---------------------------------------------------------------- */
  /* Public API                                                         */
  /* ---------------------------------------------------------------- */

  setNodes(nodes: GraphNode[]): void {
    this.nodeMap = new Map(nodes.map((n) => [n.id, n]));
  }

  setTheme(dark: boolean): void {
    if (dark) {
      this.scene.background = new THREE.Color(0x0b1424);
      if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.setHex(0x0b1424);
      this.applyLighting(dark);
      this.renderer.toneMappingExposure = 1.08;
      if (this.bloomPass) this.bloomPass.strength = 0.85;
    } else {
      this.scene.background = new THREE.Color(0xcdd9ec);
      if (this.scene.fog instanceof THREE.Fog) this.scene.fog.color.setHex(0xcdd9ec);
      this.applyLighting(dark);
      this.renderer.toneMappingExposure = 1.0;
      if (this.bloomPass) this.bloomPass.strength = 0.45;
    }
    for (const t of this.themeMats) t.mat.color.setHex(dark ? t.dark : t.light);
    if (this.waterUniforms) {
      this.waterUniforms.uDeep.value.setHex(dark ? 0x0d1b33 : 0x2f6fb8);
      this.waterUniforms.uShallow.value.setHex(dark ? 0x1f3b63 : 0x7fb4e8);
    }
    this.trailBg.setHex(dark ? 0x16283f : 0xeaf2fb);
    for (const node of this.agvs.values()) {
      if (node.trail) this.recolorTrail(node.trail);
    }
  }

  private applyLighting(dark: boolean): void {
    if (this.ambientLight) {
      this.ambientLight.color.setHex(0xffffff);
      this.ambientLight.intensity = dark ? 0.55 : 0.35;
    }
    if (this.hemiLight) {
      this.hemiLight.color.setHex(dark ? 0x93a7c4 : 0xffffff);
      this.hemiLight.groundColor.setHex(dark ? 0x17202e : 0x8ea4bd);
      this.hemiLight.intensity = dark ? 0.5 : 0.35;
    }
    if (this.sunLight) {
      this.sunLight.color.setHex(dark ? 0xfff0d6 : 0xfff4e0);
      this.sunLight.intensity = dark ? 1.5 : 1.05;
    }
    this.scene.environmentIntensity = dark ? 0.8 : 0.45;
  }

  setFleet(motion: Map<string, AgvMotionState>): void {
    this.accentColor.set(this.readAccentColor());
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
        const crane = cranes.get(state.agv.towing)
          ?? this.nearestCraneWithin(pos, cranes);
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

  /** Nearest crane parked close enough to be considered "working" a vehicle. */
  private nearestCraneWithin(pos: THREE.Vector3, cranes: Map<string, { world: THREE.Vector3; dir: THREE.Vector3 }>): { world: THREE.Vector3; dir: THREE.Vector3 } | null {
    let best: { world: THREE.Vector3; dir: THREE.Vector3 } | null = null;
    let bestDist = CRANE_PROX;
    for (const info of cranes.values()) {
      const dist = Math.hypot(info.world.x - pos.x, info.world.z - pos.z);
      if (dist < bestDist) {
        bestDist = dist;
        best = info;
      }
    }
    return best;
  }

  setSelection(id: string | null): void {
    this.selectedId = id;
    this.refreshSelection();
  }

  resetView(): void {
    this.resetAnim = {
      fromPos: this.camera.position.clone(),
      toPos: defaultCameraPosition(),
      fromTarget: this.controls.target.clone(),
      toTarget: DEFAULT_TARGET.clone(),
      t0: this.timer.getElapsed(),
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
      t0: this.timer.getElapsed(),
      dur: 0.55,
    };
    this.controls.enabled = false;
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
    sun.shadow.mapSize.set(2048, 2048);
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

    /* PBR environment reflections (no external assets). */
    this.pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = this.pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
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
    /* Sea beyond the quay apron (animated wave shader). */
    const waterGeo = new THREE.PlaneGeometry(1060, 220, 80, 20);
    waterGeo.rotateX(-Math.PI / 2);
    this.waterUniforms = {
      uTime: { value: 0 },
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

    for (const b of BLOCK_AREAS) {
      const label = this.makeLabel(b.label, { scale: 0.055 });
      label.position.set(b.x + b.w / 2, 36, b.y + b.h / 2);
      this.scene.add(label);
      this.fadeLabels.push(label);
    }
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
      const boom = addBox(100, 5, 5, 0, 50, QC_BOOM_Z, mid);
      this.quayBooms.push(boom);

      /* Container trolley + spreader hook riding the boom (over the ship). */
      const trolleyMat = new THREE.MeshStandardMaterial({ color: COLORS.craneMid, roughness: 0.7 });
      const trolley = new THREE.Mesh(new THREE.BoxGeometry(7, 3.5, 5), trolleyMat);
      trolley.position.set(0, 51.5, QC_BOOM_Z);
      trolley.castShadow = true;
      group.add(trolley);
      const hookMat = new THREE.MeshStandardMaterial({ color: 0xea580c, roughness: 0.5, metalness: 0.4 });
      const hook = new THREE.Mesh(CRANE_HOOK_GEO, hookMat);
      hook.position.set(0, 38, QC_BOOM_Z);
      hook.castShadow = true;
      group.add(hook);
      const hookCable = new THREE.Mesh(
        CRANE_CABLE_GEO,
        new THREE.MeshBasicMaterial({ color: 0x0f2744, transparent: true, opacity: 0.85 })
      );
      hookCable.position.set(0, 43, QC_BOOM_Z);
      group.add(hookCable);
      this.quayTrolleys.push(trolley);
      this.quayHooks.push(hook);
      this.quayHookCables.push(hookCable);

      /* Container prop the hook carries through the load cycle. */
      const loadBoxMat = new THREE.MeshStandardMaterial({
        map: makeContainerTexture(),
        color: CONTAINER_COLORS[i % CONTAINER_COLORS.length],
        roughness: 0.8,
      });
      const loadBox = new THREE.Mesh(QC_BOX_GEO, loadBoxMat);
      loadBox.castShadow = true;
      loadBox.visible = false;
      group.add(loadBox);
      this.quayLoadContainers.push(loadBox);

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
    for (let x = -320; x <= 320; x += 40) {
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

    /* Painted name on both hull sides, near the bow. */
    const nameMat = new THREE.MeshStandardMaterial({
      map: makeShipNameTexture(),
      transparent: true,
      emissive: 0xffffff,
      emissiveIntensity: 0.35,
      roughness: 0.5,
    });
    for (const nz of [15.05, -15.05]) {
      const namePlate = new THREE.Mesh(new THREE.PlaneGeometry(220, 26), nameMat);
      namePlate.position.set(300, 5.5, nz);
      namePlate.rotation.y = nz > 0 ? 0 : Math.PI;
      ship.add(namePlate);
    }

    this.scene.add(ship);
    this.ship = ship;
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

    this.addChargeStation("Charge-1", 800);
    this.addChargeStation("Charge-2", 880);
    this.addChargeStation("Charge-3", 960);
    this.addChargeStation("Charge-4", 150);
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
    for (const c of YARD_CONTAINERS) {
      for (let l = 0; l < 2; l++) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(12, 7, 20), yardMat);
        mesh.position.set(c.x, 5 + 3.5 + l * 7, c.y);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.scene.add(mesh);
      }
    }

    /* Loose stacks on open apron ground (bottom at y=0), clear of all roads. */
    const scatterMats = CONTAINER_COLORS.map(
      (c) => new THREE.MeshStandardMaterial({ map: makeContainerTexture(), color: c, roughness: 0.8 })
    );
    SCATTERED_CONTAINERS.forEach((c, i) => {
      const h = 1 + (i % 2);
      for (let l = 0; l < h; l++) {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(12, 7, 20), scatterMats[(i + l) % scatterMats.length]);
        mesh.position.set(c.x, 3.5 + l * 7, c.y);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.scene.add(mesh);
      }
    });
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
    for (let i = 0; i < 8; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: this.accentColor.clone(),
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
      color: 0xfb923c,
      transparent: true,
      opacity: 0.09,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const cone = new THREE.Mesh(new THREE.CylinderGeometry(2.5, 13, 120, 24, 1, true), coneMat);
    cone.position.y = 60;
    const diskMat = new THREE.MeshBasicMaterial({
      color: 0xfb923c,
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
      bead: null,
      beadMat: null,
      trail: null,
    };
  }

  private removeAgv(id: string): void {
    const node = this.agvs.get(id);
    if (!node) return;
    this.scene.remove(node.group);
    this.agvBodyMeshes = this.agvBodyMeshes.filter((m) => m.userData.agvId !== id);
    this.fadeLabels = this.fadeLabels.filter((l) => l !== node.label);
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
      points.push(new THREE.Vector3(p.x, 0.15, p.z));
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
    const material = new THREE.LineDashedMaterial({
      color: 0xb9cdea,
      dashSize: 8,
      gapSize: 5,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    });
    const line = new THREE.Line(geometry, material);
    line.computeLineDistances();
    this.routeLayer.add(line);
    node.route = line;
    node.routeMat = material;
  }

  private swapRouteMaterial(node: AgvNode, mat: THREE.LineBasicMaterial | THREE.LineDashedMaterial): void {
    if (node.routeMat) node.routeMat.dispose();
    node.route!.material = mat;
    node.routeMat = mat;
  }

  private refreshSelection(): void {
    const accent = this.readAccentColor();
    const accentColor = new THREE.Color(accent);
    for (const [id, node] of this.agvs) {
      const selected = id === this.selectedId;
      if (!node.route) continue;
      if (this.selectedId) {
        node.route.visible = selected;
        if (!selected) continue;
        if (node.routeMat instanceof THREE.LineDashedMaterial) {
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
        node.route.visible = true;
        if (node.routeMat instanceof THREE.LineBasicMaterial) {
          this.swapRouteMaterial(node, new THREE.LineDashedMaterial({
            color: 0xb9cdea,
            dashSize: 8,
            gapSize: 5,
            transparent: true,
            opacity: 0.55,
            depthWrite: false,
          }));
          node.route.computeLineDistances();
        } else {
          const mat = node.routeMat!;
          mat.color.set(0xb9cdea);
          mat.opacity = 0.55;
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
    const delta = this.timer.getDelta();
    const now = this.timer.getElapsed();

    for (const [id, node] of this.agvs) {
      const t = clamp((performance.now() - node.moveStart) / BROADCAST_MS, 0, 1);
      node.group.position.lerpVectors(node.from, node.to, t);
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
    const beaconPulse = 0.6 + 0.35 * Math.sin(now * 4);
    for (const st of this.chargingStations) {
      const mat = this.chargeBeaconMats.get(st);
      if (mat) mat.emissiveIntensity = beaconPulse;
    }
    for (let i = 0; i < this.quayBooms.length; i++) {
      this.quayBooms[i].rotation.z = Math.sin(now * 0.9 + i * 1.4) * 0.02;
      this.updateQcLoader(i, now);
    }
    /* Blinking red beacons on the crane gantries. */
    for (let i = 0; i < this.craneBeaconMats.length; i++) {
      const blink = 0.35 * (Math.sin(now * 4 + i * 2.1) > 0.3 ? 1 : 0.15);
      this.craneBeaconMats[i].emissiveIntensity = 0.3 + blink * 2.2;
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
    if (this.followId) {
      const fn = this.agvs.get(this.followId);
      if (fn) this.controls.target.lerp(fn.group.position, Math.min(1, delta * 4));
    }

    this.controls.update();
    if (this.bloomEnabled && this.composer) {
      this.renderGlowLayer();
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }
  };

  /** Drive one QC's pick → carry → set load cycle over the berthed ship. */
  private updateQcLoader(i: number, now: number): void {
    const trolley = this.quayTrolleys[i];
    const hook = this.quayHooks[i];
    const cable = this.quayHookCables[i];
    const loadBox = this.quayLoadContainers[i];

    const ct = ((now + i * (QC_CYCLE / 3)) % QC_CYCLE + QC_CYCLE) % QC_CYCLE;
    const p = {
      descendEnd: 0.8, /* hook reaches deck */
      liftStart: 1.6, /* container grabbed */
      liftEnd: 2.4,
      travelEnd: 4.2, /* trolley reaches set position */
      lowerEnd: 5.0, /* container placed on deck */
      riseEnd: 5.6, /* hook empty again */
      returnEnd: 6.3, /* trolley back over the deck */
    };
    const ramp = (a: number, b: number, t: number) => {
      if (t <= a) return 0;
      if (t >= b) return 1;
      return easeInOutCubic((t - a) / (b - a));
    };

    const carrying = ct >= p.liftStart && ct < p.lowerEnd;

    let tx: number;
    if (ct < p.liftStart) tx = QC_DECK_X;
    else if (ct < p.travelEnd) tx = THREE.MathUtils.lerp(QC_DECK_X, QC_YARD_X, ramp(p.liftEnd, p.travelEnd, ct));
    else if (ct < p.returnEnd) tx = THREE.MathUtils.lerp(QC_YARD_X, QC_DECK_X, ramp(p.lowerEnd, p.returnEnd, ct));
    else tx = QC_DECK_X;

    let hy: number;
    if (ct < p.descendEnd) hy = THREE.MathUtils.lerp(QC_LIFT_Y, QC_DECK_Y, ramp(0, p.descendEnd, ct));
    else if (ct < p.liftStart) hy = QC_DECK_Y;
    else if (ct < p.liftEnd) hy = THREE.MathUtils.lerp(QC_DECK_Y, QC_LIFT_Y, ramp(p.liftStart, p.liftEnd, ct));
    else if (ct < p.lowerEnd) hy = THREE.MathUtils.lerp(QC_LIFT_Y, QC_DECK_Y, ramp(p.travelEnd, p.lowerEnd, ct));
    else if (ct < p.riseEnd) hy = THREE.MathUtils.lerp(QC_DECK_Y, QC_LIFT_Y, ramp(p.lowerEnd, p.riseEnd, ct));
    else if (ct < p.returnEnd) hy = QC_LIFT_Y;
    else hy = THREE.MathUtils.lerp(QC_LIFT_Y, QC_DECK_Y, ramp(p.returnEnd, QC_CYCLE, ct));

    trolley.position.x = tx;
    hook.position.set(tx, hy, QC_BOOM_Z);

    const cableTopY = trolley.position.y - 1.75;
    const hookTopY = hy + 2;
    const len = Math.max(cableTopY - hookTopY, 2);
    cable.position.set(tx, (cableTopY + hookTopY) / 2, QC_BOOM_Z);
    cable.scale.y = len;

    if (loadBox) {
      loadBox.visible = carrying;
      if (carrying) loadBox.position.set(tx, hy - 3.5, QC_BOOM_Z);
    }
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
    this.composer?.dispose();
    this.bloomComposer?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
