import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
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

const YARD_CONTAINERS = [
  { x: 405, y: 496 },
  { x: 427, y: 496 },
  { x: 449, y: 496 },
  { x: 471, y: 496 },
];

const SCATTERED_CONTAINERS = [
  { x: 250, y: 200 },
  { x: 690, y: 205 },
  { x: 130, y: 360 },
  { x: 620, y: 370 },
];

/* Existing palette, kept in sync with the 2D renders */
const COLORS = {
  ground: 0xf4f8fd,
  road: 0xe5eef9,
  roadStroke: 0xcfdfef,
  apron: 0xeaf2fc,
  blockBase: 0xeef4fb,
  craneLight: 0xc9d9ec,
  craneMid: 0xb0c6dd,
  craneDark: 0x9cb6d1,
  charge: 0x34d399,
  gate: 0xf59e0b,
  yard: 0x6366f1,
  cab: 0x0f2744,
} as const;

const CONTAINER_COLORS = [0x94b2e0, 0xe09b73, 0x97c9a9, 0xddb57e];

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
  from: THREE.Vector3;
  to: THREE.Vector3;
  moveStart: number;
  towed: boolean;
  towingId: string;
  cable: THREE.Mesh | null;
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
}

export class YardScene {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private raycaster = new THREE.Raycaster();
  private container: HTMLElement;
  private resizeObserver: ResizeObserver;
  private clock = new THREE.Clock();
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
  private themeMats: { mat: THREE.MeshStandardMaterial | THREE.MeshBasicMaterial; light: number; dark: number }[] = [];

  constructor(container: HTMLElement, options: YardSceneOptions) {
    this.container = container;
    this.onSelectAgv = options.onSelectAgv;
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
    this.buildBlocks();
    this.buildCranes();
    this.buildFacilities();
    this.buildYardContainers();
    this.setTheme(true);

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(container);

    canvas.addEventListener("pointerdown", this.handlePointerDown);
    this.animate();
  }

  /* ---------------------------------------------------------------- */
  /* Public API                                                         */
  /* ---------------------------------------------------------------- */

  setNodes(nodes: GraphNode[]): void {
    this.nodeMap = new Map(nodes.map((n) => [n.id, n]));
  }

  setTheme(dark: boolean): void {
    this.scene.background = new THREE.Color(dark ? 0x0b1424 : 0xeaf2fb);
    for (const t of this.themeMats) t.mat.color.setHex(dark ? t.dark : t.light);
  }

  setFleet(motion: Map<string, AgvMotionState>): void {
    const accent = this.readAccentColor();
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

      if (!node.group.userData.initialized) {
        node.group.position.copy(target);
        node.group.userData.initialized = true;
      }
      node.from.copy(node.group.position);
      node.to.copy(target);
      node.moveStart = performance.now();

      node.bodyMat.color.set(state.agv.is_crane ? 0xa78bfa : this.agvColor(state.agv.status, accent));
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
        mat.emissiveIntensity = 0.8;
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
      t0: this.clock.elapsedTime,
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

  /* ---------------------------------------------------------------- */
  /* Scene construction                                                 */
  /* ---------------------------------------------------------------- */

  private buildLights(): void {
    const ambient = new THREE.AmbientLight(0xffffff, 0.75);
    this.scene.add(ambient);

    const sun = new THREE.DirectionalLight(0xffffff, 2.0);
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
  }

  private buildGround(): void {
    const geo = new THREE.PlaneGeometry(1060, 640);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({ color: COLORS.ground, roughness: 1 });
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

    addBand(988, 7, 500, 120, roadMat);
    addBand(988, 7, 500, 460, roadMat);
    addBand(988, 5, 500, 80, roadMat);
    addBand(988, 5, 500, 490, roadMat);
    for (const vx of [50, 250, 550, 950]) {
      addBand(4, 338, vx, 291, roadMat);
    }
    for (const vx of [50, 200, 500, 800, 950]) {
      addBand(3, 41, vx, 100, roadMat);
    }
    for (const vx of [50, 150, 450, 650, 950]) {
      addBand(3, 31, vx, 475, roadMat);
    }
    addBand(710, 44, 505, 40, apronMat);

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

  private buildBlocks(): void {
    const baseMat = new THREE.MeshStandardMaterial({ color: COLORS.blockBase, roughness: 1 });
    this.themeMats.push({ mat: baseMat, light: COLORS.blockBase, dark: COLORS_DARK.blockBase });
    for (const b of BLOCK_AREAS) {
      const base = new THREE.Mesh(new THREE.BoxGeometry(b.w, 3, b.h), baseMat);
      base.position.set(b.x + b.w / 2, 1.5, b.y + b.h / 2);
      base.castShadow = true;
      base.receiveShadow = true;
      this.scene.add(base);
    }

    const containerGeo = new THREE.BoxGeometry(16, 18, 22);
    const containerMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.85 });
    const total = BLOCK_RACKS.length * 3 * 4;
    const instanced = new THREE.InstancedMesh(containerGeo, containerMat, total);
    const matrix = new THREE.Matrix4();
    const color = new THREE.Color();
    let index = 0;
    for (let bi = 0; bi < BLOCK_RACKS.length; bi++) {
      const { bx, by } = BLOCK_RACKS[bi];
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 4; c++) {
          const gx = bx + 10 + c * 23;
          const gy = by + 14 + r * 30;
          matrix.setPosition(gx, 12, gy);
          instanced.setMatrixAt(index, matrix);
          instanced.setColorAt(index, color.setHex(CONTAINER_COLORS[(bi * 12 + r * 4 + c) % CONTAINER_COLORS.length]));
          index++;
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
      label.position.set(b.x + b.w / 2, 30, b.y + b.h / 2);
      this.scene.add(label);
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

      const addBox = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, cast = true) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
        mesh.position.set(x, y, z);
        mesh.castShadow = cast;
        mesh.receiveShadow = true;
        group.add(mesh);
      };

      addBox(46, 4, 20, 0, 2, 0, light);
      addBox(5, 54, 5, -14, 31, 0, dark);
      addBox(5, 54, 5, 14, 31, 0, dark);
      addBox(64, 7, 9, 0, 60, 0, mid);
      addBox(100, 5, 5, 0, 50, 34, mid);

      const cab = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.2, 8, 20), light);
      cab.position.set(16, 62, 0);
      cab.castShadow = true;
      cab.receiveShadow = true;
      group.add(cab);

      const label = this.makeLabel(`QC-${i + 1}`, { scale: 0.06 });
      label.position.set(0, 82, 0);
      group.add(label);

      this.scene.add(group);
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

    const quayLabel = this.makeLabel("QUAY", { scale: 0.055 });
    quayLabel.position.set(505, 6, 22);
    this.scene.add(quayLabel);

    const yard = new THREE.Mesh(new THREE.BoxGeometry(110, 5, 42), new THREE.MeshStandardMaterial({ color: COLORS.yard, roughness: 0.8 }));
    yard.position.set(455, 2.5, 513);
    yard.castShadow = true;
    yard.receiveShadow = true;
    this.scene.add(yard);

    const yardLabel = this.makeLabel("YARD", { scale: 0.06 });
    yardLabel.position.set(455, 12, 513);
    this.scene.add(yardLabel);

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

    const label = this.makeLabel(`CHARGE-${id.replace("Charge-", "")}`, { scale: 0.05 });
    label.position.set(cx, 18, 520);
    this.scene.add(label);
  }

  private buildYardContainers(): void {
    const addStack = (list: { x: number; y: number }[], w: number, d: number, h: number, yCenter: number) => {
      const geo = new THREE.BoxGeometry(w, h, d);
      list.forEach((c, i) => {
        const mat = new THREE.MeshStandardMaterial({ color: CONTAINER_COLORS[i % CONTAINER_COLORS.length], roughness: 0.85 });
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.set(c.x + w / 2, yCenter, c.y + d / 2);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.scene.add(mesh);
      });
    };
    addStack(YARD_CONTAINERS, 16, 26, 16, 8);
    addStack(SCATTERED_CONTAINERS, 16, 26, 12, 6);
  }

  /* ---------------------------------------------------------------- */
  /* AGVs                                                               */
  /* ---------------------------------------------------------------- */

  private createAgvNode(id: string): AgvNode {
    const group = new THREE.Group();
    const isCrane = id.startsWith("CRANE-");
    let cableMesh: THREE.Mesh | null = null;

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
    } else {
      const cabMat = new THREE.MeshStandardMaterial({ color: COLORS.cab, roughness: 0.5, metalness: 0.3 });
      const cab = new THREE.Mesh(AGV_CAB_GEO, cabMat);
      cab.position.set(0, 6.8, 0);
      cab.castShadow = true;
      cab.receiveShadow = true;
      group.add(cab);
    }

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
      from: pos.clone(),
      to: pos.clone(),
      moveStart: 0,
      towed: false,
      towingId: "",
      cable: cableMesh,
    };
  }

  private removeAgv(id: string): void {
    const node = this.agvs.get(id);
    if (!node) return;
    this.scene.remove(node.group);
    this.agvBodyMeshes = this.agvBodyMeshes.filter((m) => m.userData.agvId !== id);
    if (node.route) {
      this.routeLayer.remove(node.route);
      node.route.geometry.dispose();
      disposeMaterial(node.route.material);
    }
    this.agvs.delete(id);
  }

  private updateRoute(node: AgvNode, path: string[]): void {
    if (node.route) {
      this.routeLayer.remove(node.route);
      node.route.geometry.dispose();
      disposeMaterial(node.route.material);
      node.route = null;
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
  }

  private refreshSelection(): void {
    const accent = this.readAccentColor();
    const accentColor = new THREE.Color(accent);
    for (const [id, node] of this.agvs) {
      const selected = id === this.selectedId;
      node.bodyMat.emissive.set(selected ? accentColor : 0x000000);
      node.bodyMat.emissiveIntensity = selected ? 0.5 : 0;
      node.ring.visible = selected;
      if (node.route) {
        const mat = node.route.material as THREE.LineDashedMaterial;
        mat.color.set(selected ? accentColor : 0xb9cdea);
        mat.opacity = selected ? 0.95 : 0.55;
      }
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

  private handleResize = (): void => {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
  };

  private animate = (): void => {
    if (this.disposed) return;
    this.animId = requestAnimationFrame(this.animate);
    const delta = this.clock.getDelta();
    const now = this.clock.elapsedTime;

    for (const node of this.agvs.values()) {
      const t = clamp((performance.now() - node.moveStart) / BROADCAST_MS, 0, 1);
      node.group.position.lerpVectors(node.from, node.to, t);
      node.ring.rotation.z += delta * 2;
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

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  };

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

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.animId);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener("pointerdown", this.handlePointerDown);
    this.controls.dispose();
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) disposeMaterial(mesh.material as THREE.Material | THREE.Material[]);
    });
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
