import * as THREE from "three";

/* Lightweight 3D harbor backdrop for the login screen.
 *
 * Night-to-dawn crossfade (reuses the yard scene's sky/water shader style),
 * a starfield, quay-crane silhouettes with blinking beacons, drifting embers
 * and a tugboat gliding across the water. On boot the scene "raises the
 * harbor lights": the night brightens into day while a pulse ring washes
 * out across the water and the camera dollies from a wide establishing shot
 * toward the port. */
const CAM_IDLE = new THREE.Vector3(0, 26, 74);
const CAM_ENTER = new THREE.Vector3(0, 13, 30);
const LOOK_IDLE = new THREE.Vector3(0, 9, -20);
const LOOK_ENTER = new THREE.Vector3(0, 4, 0);
const SUN_DIR = new THREE.Vector3(0.45, 0.3, -0.6).normalize();

const BOOT_DURATION = 1.9;
const CAM_KIN = 1.6;
const PULSE_KIN = 1.25;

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
  uniform float uNight;
  uniform vec3 uDeep;
  uniform vec3 uShallow;
  uniform vec3 uSunDir;
  uniform vec3 uCameraPos;
  uniform vec3 uHorizon;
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
    float shore = smoothstep(-320.0, 40.0, pxz.y);
    vec3 col = mix(uDeep, uShallow, shore);
    col = mix(col, mix(vec3(0.8, 0.92, 1.0), vec3(0.08, 0.18, 0.32), uNight), fres * 0.55);
    col += vec3(1.0, 0.95, 0.82) * spec * (1.0 - uNight);
    col += vec3(0.7, 0.85, 1.0) * glitter * (1.0 - uNight);
    float dist = length(pxz - uCameraPos.xz);
    col = mix(col, uHorizon, smoothstep(240.0, 600.0, dist));
    gl_FragColor = vec4(col, 0.95);
  }
`;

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
  const grad = ctx.createRadialGradient(64, 64, 2, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,1)");
  grad.addColorStop(0.25, "rgba(255,255,255,0.5)");
  grad.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  glowTexture = new THREE.CanvasTexture(c);
  glowTexture.colorSpace = THREE.SRGBColorSpace;
  return glowTexture;
}

let rayTexture: THREE.CanvasTexture | null = null;
function makeRayTexture(): THREE.CanvasTexture {
  if (rayTexture) return rayTexture;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 256;
  const ctx = c.getContext("2d")!;
  const pool = ctx.createRadialGradient(32, 26, 4, 32, 26, 118);
  pool.addColorStop(0, "rgba(255,244,224,0.9)");
  pool.addColorStop(0.35, "rgba(255,244,224,0.32)");
  pool.addColorStop(1, "rgba(255,244,224,0)");
  ctx.fillStyle = pool;
  ctx.fillRect(0, 0, 64, 256);
  const taper = ctx.createLinearGradient(0, 0, 0, 256);
  taper.addColorStop(0, "rgba(255,255,255,1)");
  taper.addColorStop(0.5, "rgba(255,255,255,0.4)");
  taper.addColorStop(1, "rgba(255,255,255,0)");
  ctx.globalCompositeOperation = "destination-in";
  ctx.fillStyle = taper;
  ctx.fillRect(0, 0, 64, 256);
  rayTexture = new THREE.CanvasTexture(c);
  rayTexture.colorSpace = THREE.SRGBColorSpace;
  return rayTexture;
}

function easeOutCubic(x: number): number {
  return 1 - Math.pow(1 - x, 3);
}

interface Themed {
  mat: THREE.MeshStandardMaterial;
  day: THREE.Color;
  night: THREE.Color;
}

const DAY_SKY_TOP = new THREE.Color(0x6fb1e8);
const NIGHT_SKY_TOP = new THREE.Color(0x0a0c26);
const DAY_SKY_HOR = new THREE.Color(0xd3e7f7);
const NIGHT_SKY_HOR = new THREE.Color(0x131831);
const DAY_FOG = new THREE.Color(0xc9def2);
const NIGHT_FOG = new THREE.Color(0x0c1022);
const DAY_WATER = new THREE.Color(0x2f6fb8);
const NIGHT_WATER = new THREE.Color(0x0c1430);
const DAY_SHALLOW = new THREE.Color(0x7fb4e8);
const NIGHT_SHALLOW = new THREE.Color(0x131f46);

export class LoginScene {
  private container: HTMLElement;
  private onBootComplete: () => void;

  private renderer: THREE.WebGLRenderer;
  private camera: THREE.PerspectiveCamera;
  private scene: THREE.Scene;
  private clock = new THREE.Clock();
  private animId = 0;
  private disposed = false;

  private resizeObserver: ResizeObserver;
  private par = { x: 0, y: 0 };

  private skyMat!: THREE.ShaderMaterial;
  private waterUniforms!: Record<string, { value: unknown }>;
  private starsMat!: THREE.PointsMaterial;
  private moonMat!: THREE.MeshBasicMaterial;
  private fogColor = new THREE.Color(DAY_FOG);
  private themeMats: Themed[] = [];
  private beacons: { mat: THREE.MeshBasicMaterial }[] = [];
  private rayMeshes: THREE.Mesh[] = [];
  private rayMats: THREE.MeshBasicMaterial[] = [];
  private emberGeo!: THREE.BufferGeometry;
  private emberVel!: Float32Array;
  private pulse!: THREE.Mesh;
  private pulseMat!: THREE.MeshBasicMaterial;
  private tug = new THREE.Group();
  private wakeMats: THREE.MeshBasicMaterial[] = [];

  private hemi: THREE.HemisphereLight;
  private sun: THREE.DirectionalLight;

  private nightTarget: number;
  private skyNight = 0;
  private booted = false;
  private bootDone = false;
  private bootT = 0;

  constructor(container: HTMLElement, opts: { booted: boolean; dark: boolean; onBootComplete: () => void }) {
    this.container = container;
    this.onBootComplete = opts.onBootComplete;
    this.nightTarget = opts.dark ? 1 : 0;
    this.skyNight = this.nightTarget;
    this.booted = opts.booted;

    const w = Math.max(container.clientWidth, 1);
    const h = Math.max(container.clientHeight, 1);

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 3000);
    this.camera.position.copy(CAM_IDLE);
    this.camera.lookAt(LOOK_IDLE);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.Fog(this.fogColor, 140, 700);

    this.hemi = new THREE.HemisphereLight(0xdfe9f5, 0x0c1626, 1.0);
    this.scene.add(this.hemi);
    this.sun = new THREE.DirectionalLight(0xfff2df, 1.15);
    this.sun.position.copy(SUN_DIR).multiplyScalar(200);
    this.scene.add(this.sun);

    this.buildSky();
    this.buildStars();
    this.buildMoon();
    this.buildWater();
    this.buildApron();
    this.buildCranes();
    this.buildRays();
    this.buildTugboat();
    this.buildEmbers();
    this.buildPulse();

    const onPointer = (e: PointerEvent) => {
      this.par.x = (e.clientX / window.innerWidth) * 2 - 1;
      this.par.y = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener("pointermove", onPointer, { passive: true });

    this.resizeObserver = new ResizeObserver(() => {
      const nw = Math.max(this.container.clientWidth, 1);
      const nh = Math.max(this.container.clientHeight, 1);
      this.camera.aspect = nw / nh;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(nw, nh);
    });
    this.resizeObserver.observe(container);

    const removePointer = () => window.removeEventListener("pointermove", onPointer);
    this._cleanup = removePointer;

    this.animate();
  }

  private _cleanup: () => void = () => {};

  setBooted(v: boolean): void {
    if (v && !this.booted) {
      this.booted = true;
      this.bootT = 0;
    }
  }

  setDark(v: boolean): void {
    if (!this.booted) this.nightTarget = v ? 1 : 0;
  }

  private buildSky(): void {
    const skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uNight: { value: 0 },
        uSunDir: { value: SUN_DIR.clone() },
        uTop: { value: DAY_SKY_TOP.clone() },
        uHorizon: { value: DAY_SKY_HOR.clone() },
      },
      vertexShader: SKY_VERT,
      fragmentShader: SKY_FRAG,
      side: THREE.BackSide,
      depthWrite: false,
    });
    const sky = new THREE.Mesh(new THREE.SphereGeometry(800, 32, 16), skyMat);
    sky.renderOrder = -1;
    this.scene.add(sky);
    this.skyMat = skyMat;
  }

  private buildStars(): void {
    const count = 350;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(THREE.MathUtils.randFloat(0.08, 0.9));
      const r = 700;
      positions[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      positions[i * 3 + 1] = r * Math.cos(phi);
      positions[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xffffff,
      size: 2,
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

  private buildMoon(): void {
    const mat = new THREE.MeshBasicMaterial({
      map: makeGlowTexture(),
      color: 0xdfdcff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const moon = new THREE.Mesh(new THREE.PlaneGeometry(110, 110), mat);
    moon.position.set(170, 230, -520);
    this.scene.add(moon);
    this.moonMat = mat;
  }

  private buildWater(): void {
    const geo = new THREE.PlaneGeometry(1100, 540, 110, 36);
    geo.rotateX(-Math.PI / 2);
    this.waterUniforms = {
      uTime: { value: 0 },
      uNight: { value: 0 },
      uDeep: { value: DAY_WATER.clone() },
      uShallow: { value: DAY_SHALLOW.clone() },
      uSunDir: { value: SUN_DIR.clone() },
      uCameraPos: { value: this.camera.position.clone() },
      uHorizon: { value: DAY_SKY_HOR.clone() },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.waterUniforms,
      vertexShader: WATER_VERT,
      fragmentShader: WATER_FRAG,
      transparent: true,
      depthWrite: false,
    });
    const water = new THREE.Mesh(geo, mat);
    water.position.set(0, -1, -120);
    this.scene.add(water);
  }

  private themed(day: number, night: number, roughness = 0.9): THREE.MeshStandardMaterial {
    const mat = new THREE.MeshStandardMaterial({ color: day, roughness });
    this.themeMats.push({ mat, day: new THREE.Color(day), night: new THREE.Color(night) });
    return mat;
  }

  private buildApron(): void {
    const apron = new THREE.Mesh(
      new THREE.PlaneGeometry(660, 26, 1, 1),
      this.themed(0xc7d3e2, 0x141f33, 1),
    );
    apron.rotation.x = -Math.PI / 2;
    apron.position.set(0, 0.05, -40);
    this.scene.add(apron);

    const wall = new THREE.Mesh(
      new THREE.BoxGeometry(660, 5, 4),
      this.themed(0xb9cce3, 0x12203a, 1),
    );
    wall.position.set(0, 0.5, -53);
    this.scene.add(wall);
  }

  private buildCrane(x: number): void {
    const g = new THREE.Group();
    const steel = this.themed(0xaebfcf, 0x101d33, 0.7);
    const darkSteel = this.themed(0x8fa3b8, 0x0c1728, 0.85);

    const legs = new THREE.Mesh(new THREE.BoxGeometry(12, 24, 3), steel);
    legs.position.set(0, 12, 0);
    g.add(legs);

    const portal = new THREE.Mesh(new THREE.BoxGeometry(15, 3, 4), steel);
    portal.position.set(0, 25, 0);
    g.add(portal);

    const mast = new THREE.Mesh(new THREE.BoxGeometry(3, 18, 3), darkSteel);
    mast.position.set(0, 34, -6);
    g.add(mast);

    const boom = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 46), steel);
    boom.position.set(0, 43, -31);
    g.add(boom);

    const jib = new THREE.Mesh(new THREE.BoxGeometry(3, 3, 14), darkSteel);
    jib.position.set(0, 43, 3);
    g.add(jib);

    const trolley = new THREE.Mesh(new THREE.BoxGeometry(3, 2, 3), darkSteel);
    trolley.position.set(0, 41, -38);
    g.add(trolley);

    const beaconMat = new THREE.MeshBasicMaterial({
      color: 0xff4a3d,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const beacon = new THREE.Mesh(new THREE.SphereGeometry(1.4, 10, 10), beaconMat);
    beacon.position.set(0, 46, -56);
    g.add(beacon);
    this.beacons.push({ mat: beaconMat });

    g.position.set(x, 0, -46);
    this.scene.add(g);
  }

  private buildCranes(): void {
    for (const x of [-210, -105, 0, 105, 210]) this.buildCrane(x);
    const containerGeo = new THREE.BoxGeometry(7, 3, 5);
    const containerMat = this.themed(0xb7c2cf, 0x0f1a2c, 0.95);
    for (const x of [-160, -55, 55, 160]) {
      const stack = 2 + Math.floor(Math.random() * 2);
      for (let i = 0; i < stack; i++) {
        const c = new THREE.Mesh(containerGeo, containerMat);
        c.position.set(x, 1.5 + i * 3.1, -40);
        this.scene.add(c);
      }
    }
  }

  /* Volumetric god-rays: soft light pillars rising from each crane beacon
   * at night. Billboards the camera, shimmers, and fades out at daybreak. */
  private buildRays(): void {
    const tex = makeRayTexture();
    const geo = new THREE.PlaneGeometry(1, 1);
    for (const x of [-210, -105, 0, 105, 210]) {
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
      mesh.position.set(x, 48, -44);
      mesh.scale.set(17, 95, 1);
      this.scene.add(mesh);
      this.rayMats.push(mat);
      this.rayMeshes.push(mesh);
    }
  }

  private buildTugboat(): void {
    const hull = new THREE.Mesh(
      new THREE.BoxGeometry(5, 2.6, 13),
      this.themed(0xb04232, 0x26101a, 0.6),
    );
    hull.position.y = -0.2;
    this.tug.add(hull);

    const cabin = new THREE.Mesh(
      new THREE.BoxGeometry(3.4, 2.6, 5),
      this.themed(0xe8eef5, 0x182236, 0.4),
    );
    cabin.position.set(0, 1.6, 2.5);
    this.tug.add(cabin);

    const funnel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.7, 0.9, 1.6, 12),
      this.themed(0x39424e, 0x0c1420, 0.6),
    );
    funnel.position.set(0, 3.6, 2.5);
    this.tug.add(funnel);

    const wakeGeo = new THREE.PlaneGeometry(3.2, 13);
    const foam = makeFoamTexture();
    for (const side of [-1, 1]) {
      const wakeMat = new THREE.MeshBasicMaterial({
        map: foam,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      });
      const wake = new THREE.Mesh(wakeGeo, wakeMat);
      wake.rotation.x = -Math.PI / 2;
      wake.rotation.z = side * 0.22;
      wake.position.set(side * 1.7, 0.4, -8);
      this.tug.add(wake);
      this.wakeMats.push(wakeMat);
    }

    this.tug.position.set(-320, -0.6, -70);
    this.tug.rotation.y = Math.PI / 2;
    this.scene.add(this.tug);
  }

  private buildEmbers(): void {
    const count = 70;
    const positions = new Float32Array(count * 3);
    const colors = new Float32Array(count * 3);
    const warm = new THREE.Color(0xffb066);
    const cool = new THREE.Color(0xb9adff);
    const acc = new THREE.Color();
    this.emberVel = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      positions[i * 3] = THREE.MathUtils.randFloat(-420, 420);
      positions[i * 3 + 1] = THREE.MathUtils.randFloat(2, 16);
      positions[i * 3 + 2] = THREE.MathUtils.randFloat(-340, 40);
      this.emberVel[i] = THREE.MathUtils.randFloat(4, 14);
      acc.copy(warm).lerp(cool, Math.random());
      colors[i * 3] = acc.r;
      colors[i * 3 + 1] = acc.g;
      colors[i * 3 + 2] = acc.b;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.PointsMaterial({
      size: 2.4,
      sizeAttenuation: true,
      vertexColors: true,
      transparent: true,
      opacity: 0.8,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
    });
    const points = new THREE.Points(geo, mat);
    this.scene.add(points);
    this.emberGeo = geo;
  }

  private buildPulse(): void {
    this.pulseMat = new THREE.MeshBasicMaterial({
      color: 0x6d6ee8,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.98, 1, 64), this.pulseMat);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(0, 0.6, -6);
    mesh.visible = false;
    this.scene.add(mesh);
    this.pulse = mesh;
  }

  private animate = (): void => {
    if (this.disposed) return;
    this.animId = requestAnimationFrame(this.animate);
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const t = this.clock.elapsedTime;

    if (this.booted) {
      this.bootT += dt;
      if (!this.bootDone && this.bootT >= BOOT_DURATION) {
        this.bootDone = true;
        this.onBootComplete();
      }
    }

    this.skyNight += (this.nightTarget - this.skyNight) * Math.min(1, dt * 1.6);
    const k = this.booted ? easeOutCubic(Math.min(1, this.bootT / CAM_KIN)) : 0;

    const basePos = new THREE.Vector3().lerpVectors(CAM_IDLE, CAM_ENTER, k);
    const look = new THREE.Vector3().lerpVectors(LOOK_IDLE, LOOK_ENTER, k);
    const par = 1 - k * 0.9;
    const sway = Math.sin(t * 0.35) * 0.5 * (1 - k);
    this.camera.position.x = basePos.x + this.par.x * 3.2 * par;
    this.camera.position.y = basePos.y + this.par.y * 1.6 * par + sway;
    this.camera.position.z = basePos.z;
    this.camera.lookAt(look);
    this.renderer.toneMappingExposure = 1.0 + k * 0.18;

    this.waterUniforms.uTime.value = t;
    this.waterUniforms.uNight.value = this.skyNight;
    (this.waterUniforms.uCameraPos.value as THREE.Vector3).copy(this.camera.position);
    (this.waterUniforms.uHorizon.value as THREE.Color).lerpColors(DAY_SKY_HOR, NIGHT_SKY_HOR, this.skyNight);
    (this.waterUniforms.uDeep.value as THREE.Color).lerpColors(DAY_WATER, NIGHT_WATER, this.skyNight);
    (this.waterUniforms.uShallow.value as THREE.Color).lerpColors(DAY_SHALLOW, NIGHT_SHALLOW, this.skyNight);

    this.skyMat.uniforms.uNight.value = this.skyNight;
    (this.skyMat.uniforms.uTop.value as THREE.Color).lerpColors(DAY_SKY_TOP, NIGHT_SKY_TOP, this.skyNight);
    (this.skyMat.uniforms.uHorizon.value as THREE.Color).lerpColors(DAY_SKY_HOR, NIGHT_SKY_HOR, this.skyNight);

    this.starsMat.opacity = this.skyNight * 0.85;
    this.moonMat.opacity = this.skyNight * 0.7;

    this.fogColor.lerpColors(DAY_FOG, NIGHT_FOG, this.skyNight);
    (this.scene.fog as THREE.Fog).color.copy(this.fogColor);
    this.renderer.setClearColor(this.fogColor, 1);

    this.hemi.intensity = 1.0 - this.skyNight * 0.55;
    this.sun.intensity = 1.15 - this.skyNight * 0.75;

    for (const m of this.themeMats) m.mat.color.lerpColors(m.day, m.night, this.skyNight);

    for (let i = 0; i < this.beacons.length; i++) {
      const blink = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(t * 3 + i * 0.9));
      this.beacons[i].mat.opacity = blink * (0.2 + 0.8 * this.skyNight);
      const rayMat = this.rayMats[i];
      if (rayMat) {
        rayMat.opacity = blink * (0.05 + 0.5 * this.skyNight) * (1 - k) * (0.85 + 0.15 * Math.sin(t * 0.7 + i * 1.3));
      }
      const rayMesh = this.rayMeshes[i];
      if (rayMesh) rayMesh.quaternion.copy(this.camera.quaternion);
    }

    if (this.booted) {
      const p = Math.min(1, this.bootT / PULSE_KIN);
      this.pulse.visible = p < 1;
      if (p < 1) {
        this.pulse.scale.setScalar(1 + easeOutCubic(p) * 500);
        this.pulseMat.opacity = (1 - p) * 0.85;
      }
    }

    const tugX = ((t * 30) % 640) - 320;
    this.tug.position.x = tugX;
    this.tug.position.y = Math.sin(t * 1.2) * 0.15 - 0.6;
    this.tug.rotation.z = Math.sin(t * 0.9) * 0.02;
    for (let i = 0; i < this.wakeMats.length; i++) {
      this.wakeMats[i].opacity = 0.32 + 0.1 * Math.sin(t * 1.5 + i * 0.7);
    }

    const posAttr = this.emberGeo.attributes.position as THREE.BufferAttribute;
    const arr = posAttr.array as Float32Array;
    for (let i = 0; i < this.emberVel.length; i++) {
      arr[i * 3] += this.emberVel[i] * dt;
      arr[i * 3 + 1] += Math.sin(t * 0.5 + i * 0.9) * dt * 0.6;
      if (arr[i * 3] > 420) arr[i * 3] = -420;
    }
    posAttr.needsUpdate = true;

    this.renderer.render(this.scene, this.camera);
  };

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.animId);
    this._cleanup();
    this.resizeObserver.disconnect();
    this.scene.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      const material = mesh.material as THREE.Material | THREE.Material[] | undefined;
      if (material) {
        const list = Array.isArray(material) ? material : [material];
        for (const m of list) {
          const values = m as unknown as Record<string, unknown>;
          if (values.map) (values.map as THREE.Texture).dispose();
          m.dispose();
        }
      }
    });
    if (foamTexture) foamTexture.dispose();
    if (glowTexture) glowTexture.dispose();
    if (rayTexture) rayTexture.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
