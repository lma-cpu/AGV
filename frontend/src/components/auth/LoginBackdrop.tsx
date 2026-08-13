import { useEffect, useRef } from "react";
import { useStore } from "../../stores/useStore";

/* Interactive night/day harbor backdrop for the login screen.
 *
 * A stylized 2D port scene rendered on a single canvas: quay gantry cranes
 * with beacon lights, stacked containers, a container ship gliding across the
 * water with a wake, twinkling stars, a moon (night) or sun (day), drifting
 * embers. The palette crossfades between day and night to match the app theme.
 *
 * Interaction: the crane nearest the pointer tracks it — its trolley glides
 * along the boom to follow your x, and the hook raises its container as you
 * get close. Water ripples spread wherever the pointer moves, a soft spotlight
 * trails the cursor, and everything stays gently in motion when idle.
 * Honors prefers-reduced-motion with a static frame. */

type RGB = [number, number, number];
type Palette = {
  skyTop: RGB;
  skyMid: RGB;
  skyHorizon: RGB;
  far: RGB;
  crane: RGB;
  craneLine: RGB;
  waterTop: RGB;
  waterDeep: RGB;
  boxCols: RGB[];
  shipHull: RGB;
  shipDeck: RGB[];
  shipCabin: RGB;
  line: string;
  star: string;
  shimmer: string;
};

const NIGHT: Palette = {
  skyTop: [7, 10, 22],
  skyMid: [12, 18, 38],
  skyHorizon: [22, 32, 60],
  far: [16, 26, 48],
  crane: [28, 42, 74],
  craneLine: [37, 54, 94],
  waterTop: [14, 23, 48],
  waterDeep: [8, 13, 29],
  boxCols: [
    [30, 48, 82],
    [35, 54, 92],
    [26, 42, 72],
  ],
  shipHull: [21, 36, 62],
  shipDeck: [
    [37, 64, 110],
    [44, 77, 122],
    [31, 51, 87],
  ],
  shipCabin: [27, 44, 78],
  line: "rgba(140,170,255,0.22)",
  star: "200,215,255",
  shimmer: "rgba(120,150,220,0.10)",
};

const DAY: Palette = {
  skyTop: [150, 209, 240],
  skyMid: [196, 228, 248],
  skyHorizon: [224, 241, 252],
  far: [176, 201, 226],
  crane: [150, 176, 204],
  craneLine: [128, 158, 192],
  waterTop: [54, 112, 168],
  waterDeep: [34, 84, 138],
  boxCols: [
    [168, 186, 208],
    [150, 172, 199],
    [182, 198, 218],
  ],
  shipHull: [86, 118, 154],
  shipDeck: [
    [120, 152, 186],
    [134, 164, 196],
    [104, 136, 172],
  ],
  shipCabin: [98, 130, 164],
  line: "rgba(255,255,255,0.35)",
  star: "255,255,255",
  shimmer: "rgba(120,170,220,0.14)",
};

const mix3 = (a: RGB, b: RGB, t: number): string => {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `rgb(${r},${g},${bl})`;
};

interface Crane {
  x: number;
  boomLen: number;
  trolley: number;
  trolleyTarget: number;
  lift: number;
  liftTarget: number;
  phase: number;
}

interface Stack {
  x: number;
  w: number;
  h: number;
  hue: number;
}

interface Ember {
  x: number;
  y: number;
  vx: number;
  vy: number;
  r: number;
  phase: number;
}

interface Ripple {
  x: number;
  y: number;
  t: number;
}

const TRAIL_LEN = 22;

export default function LoginBackdrop() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const dark = useStore((s) => s.dark);
  const darkRef = useRef(dark);
  darkRef.current = dark;

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const DPR = Math.min(window.devicePixelRatio || 1, 2);
    let W = window.innerWidth;
    let H = window.innerHeight;
    let raf = 0;
    const t0 = performance.now();
    const pointer = { x: W / 2, y: H / 2, tx: W / 2, ty: H / 2 };
    let horizonY = 0;
    let waterTop = 0;
    let craneBaseY = 0;
    let dayMix = dark ? 0 : 1;

    let cranes: Crane[] = [];
    let stacks: Stack[] = [];
    let stars: { x: number; y: number; r: number; p: number }[] = [];
    let embers: Ember[] = [];
    let ship = { x: 0, y: 0 };
    const trail: { x: number; y: number }[] = [];
    const ripples: Ripple[] = [];

    const layout = () => {
      horizonY = Math.round(H * 0.56);
      waterTop = Math.round(H * 0.66);
      craneBaseY = waterTop;
    };

    const build = () => {
      W = window.innerWidth;
      H = window.innerHeight;
      canvas.width = W * DPR;
      canvas.height = H * DPR;
      canvas.style.width = W + "px";
      canvas.style.height = H + "px";
      ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
      layout();

      const nCranes = W < 640 ? 2 : 3;
      const boomLen = Math.min(200, W * 0.15);
      const margin = Math.max(80, W * 0.1);
      const span = (W - margin * 2) / nCranes;
      cranes = [];
      for (let i = 0; i < nCranes; i++) {
        cranes.push({
          x: margin + span * (i + 0.5),
          boomLen,
          trolley: 0,
          trolleyTarget: 0,
          lift: 0,
          liftTarget: 0,
          phase: Math.random() * Math.PI * 2,
        });
      }

      stacks = [];
      const nStack = W < 640 ? 4 : 6;
      for (let i = 0; i < nStack; i++) {
        stacks.push({
          x: W * 0.05 + (W * 0.9 * i) / nStack,
          w: 14 + Math.random() * 10,
          h: 2 + Math.floor(Math.random() * 2),
          hue: Math.floor(Math.random() * 3),
        });
      }

      stars = [];
      for (let i = 0; i < 90; i++) {
        stars.push({
          x: Math.random() * W,
          y: Math.random() * horizonY * 0.9,
          r: 0.6 + Math.random() * 1.1,
          p: Math.random() * Math.PI * 2,
        });
      }

      embers = [];
      for (let i = 0; i < 26; i++) {
        embers.push({
          x: Math.random() * W,
          y: Math.random() * H,
          vx: (Math.random() - 0.5) * 0.25,
          vy: -0.2 - Math.random() * 0.5,
          r: 0.8 + Math.random() * 1.4,
          phase: Math.random() * Math.PI * 2,
        });
      }

      ship = { x: -80, y: 0 };
    };

    const onMove = (e: PointerEvent) => {
      pointer.tx = e.clientX;
      pointer.ty = e.clientY;
      trail.push({ x: e.clientX, y: e.clientY });
      if (trail.length > TRAIL_LEN) trail.shift();
      if (e.clientY > waterTop) {
        ripples.push({ x: e.clientX, y: e.clientY, t: 0 });
      }
    };
    const onOut = () => {
      pointer.tx = -3000;
      pointer.ty = -3000;
    };
    const onDown = (e: PointerEvent) => {
      ripples.push({ x: e.clientX, y: e.clientY, t: 0 });
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    window.addEventListener("pointerout", onOut, { passive: true });
    window.addEventListener("pointerdown", onDown, { passive: true });

    const draw = () => {
      const t = (performance.now() - t0) / 1000;
      ctx.clearRect(0, 0, W, H);

      const target = darkRef.current ? 0 : 1;
      dayMix += (target - dayMix) * Math.min(1, 0.03);
      const k = dayMix;

      pointer.x += (pointer.tx - pointer.x) * 0.1;
      pointer.y += (pointer.ty - pointer.y) * 0.1;
      const onscreen = pointer.tx > -1000;

      /* ----- crane targeting: nearest crane tracks the pointer ----- */
      let focus: Crane | null = null;
      let focusDist = 1e9;
      for (const c of cranes) {
        c.phase += 0.01;
        const cx = c.x;
        const reach = c.boomLen + 60;
        if (Math.abs(pointer.x - cx) < reach) {
          const d = Math.abs(pointer.y - (craneBaseY - 30));
          if (d < focusDist) {
            focusDist = d;
            focus = c;
          }
        }
        c.trolleyTarget = Math.max(-6, Math.min(c.boomLen - 14, pointer.x - cx));
        c.liftTarget = Math.abs(pointer.x - cx) < 60 && onscreen ? 1 : 0;
        c.trolley += (c.trolleyTarget - c.trolley) * (onscreen ? 0.06 : 0.02);
        c.lift += (c.liftTarget - c.lift) * 0.08;
      }

      /* ----- sky ----- */
      const sky = ctx.createLinearGradient(0, 0, 0, waterTop);
      sky.addColorStop(0, mix3(NIGHT.skyTop, DAY.skyTop, k));
      sky.addColorStop(0.7, mix3(NIGHT.skyMid, DAY.skyMid, k));
      sky.addColorStop(1, mix3(NIGHT.skyHorizon, DAY.skyHorizon, k));
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, W, waterTop);

      /* stars (night only) */
      for (const s of stars) {
        const tw = 0.25 + 0.55 * (0.5 + 0.5 * Math.sin(t * 1.4 + s.p));
        ctx.fillStyle = `rgba(${NIGHT.star},${tw * (1 - k)})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }

      /* moon (night) / sun (day) */
      ctx.globalCompositeOperation = "lighter";
      if (k < 1) {
        const g = ctx.createRadialGradient(W * 0.82, horizonY * 0.22, 0, W * 0.82, horizonY * 0.22, 90);
        g.addColorStop(0, `rgba(220,224,255,${0.55 * (1 - k)})`);
        g.addColorStop(0.12, `rgba(200,206,255,${0.28 * (1 - k)})`);
        g.addColorStop(1, "rgba(200,206,255,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(W * 0.82, horizonY * 0.22, 90, 0, Math.PI * 2);
        ctx.fill();
      }
      if (k > 0) {
        const sx2 = W * 0.15;
        const sy2 = horizonY * 0.24;
        const g = ctx.createRadialGradient(sx2, sy2, 0, sx2, sy2, 100);
        g.addColorStop(0, `rgba(255,250,230,${0.85 * k})`);
        g.addColorStop(0.12, `rgba(255,244,210,${0.4 * k})`);
        g.addColorStop(1, "rgba(255,244,210,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(sx2, sy2, 100, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";

      /* far skyline */
      ctx.fillStyle = mix3(NIGHT.far, DAY.far, k);
      ctx.beginPath();
      ctx.moveTo(0, waterTop);
      for (let x = 0; x <= W; x += 40) {
        const h = 16 + Math.sin(x * 0.05 + 1.3) * 9 + Math.sin(x * 0.13) * 5;
        ctx.lineTo(x, waterTop - h);
      }
      ctx.lineTo(W, waterTop);
      ctx.closePath();
      ctx.fill();

      /* ----- water ----- */
      const wg = ctx.createLinearGradient(0, waterTop, 0, H);
      wg.addColorStop(0, mix3(NIGHT.waterTop, DAY.waterTop, k));
      wg.addColorStop(1, mix3(NIGHT.waterDeep, DAY.waterDeep, k));
      ctx.fillStyle = wg;
      ctx.fillRect(0, waterTop, W, H - waterTop);

      /* water shimmer */
      ctx.strokeStyle = k < 0.5 ? NIGHT.shimmer : DAY.shimmer;
      ctx.lineWidth = 1;
      for (let i = 0; i < 46; i++) {
        const y = waterTop + 8 + i * ((H - waterTop - 16) / 46);
        const drift = (t * 18 + i * 47) % W;
        const len = 26 + (i % 5) * 14;
        ctx.beginPath();
        ctx.moveTo(((drift - W) % W) + W * 0.1, y);
        ctx.lineTo(((drift - W) % W) + W * 0.1 + len, y);
        ctx.stroke();
      }

      /* pointer light on the water */
      if (onscreen && pointer.y > waterTop) {
        ctx.globalCompositeOperation = "lighter";
        const g = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, 120);
        g.addColorStop(0, `rgba(120,150,255,${0.16 - 0.08 * k})`);
        g.addColorStop(1, "rgba(120,150,255,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, 120, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalCompositeOperation = "source-over";
      }

      /* ----- container stacks on the quay ----- */
      const qy = waterTop - 4;
      const boxCols = [0, 1, 2].map((i) => mix3(NIGHT.boxCols[i], DAY.boxCols[i], k));
      for (const s of stacks) {
        const col = boxCols[s.hue];
        for (let i = 0; i < s.h; i++) {
          ctx.fillStyle = col;
          ctx.fillRect(s.x, qy - (i + 1) * 7, s.w, 6.4);
          ctx.strokeStyle = mix3([140, 170, 255], [255, 255, 255], k).replace("rgb", "rgba").replace(")", `,${0.1 + 0.15 * k})`);
          ctx.lineWidth = 1;
          ctx.strokeRect(s.x, qy - (i + 1) * 7, s.w, 6.4);
        }
      }

      /* ----- quay line ----- */
      ctx.fillStyle = mix3([30, 45, 80], [120, 150, 190], k).replace("rgb", "rgba").replace(")", `,${0.6 - 0.3 * k})`);
      ctx.fillRect(0, qy, W, 4);

      /* ----- cranes ----- */
      const craneC = mix3(NIGHT.crane, DAY.crane, k);
      const craneLineC = mix3(NIGHT.craneLine, DAY.craneLine, k);
      for (const c of cranes) {
        const cx = c.x;
        const cy = craneBaseY;
        const boomY = cy - 46;
        const near = focus === c;
        const glow = near ? 1 : 0;

        /* legs */
        ctx.fillStyle = craneC;
        ctx.fillRect(cx - 7, cy - 24, 3.2, 24);
        ctx.fillRect(cx + 3.8, cy - 24, 3.2, 24);

        /* portal beam */
        ctx.fillRect(cx - 8, boomY + 4, 16, 3.4);

        /* mast */
        ctx.fillRect(cx - 1.5, boomY - 12, 3, 16);

        /* boom (extends over the water) */
        const boomLen = c.boomLen;
        ctx.fillStyle = near ? craneLineC : craneC;
        ctx.fillRect(cx - 6, boomY - 1.6, boomLen + 10, 3);

        /* trolley gliding along the boom */
        const trx = cx - 6 + c.trolley;
        ctx.fillStyle = craneLineC;
        ctx.fillRect(trx, boomY - 5, 5, 6);

        /* hook + cable */
        ctx.strokeStyle = near ? "rgba(170,190,255,0.8)" : "rgba(150,170,220,0.55)";
        ctx.lineWidth = 1;
        const hookY = boomY + 4;
        ctx.beginPath();
        ctx.moveTo(trx + 2.5, boomY + 1);
        ctx.lineTo(trx + 2.5, hookY + 34 - c.lift * 26);
        ctx.stroke();

        /* suspended container */
        const scY = hookY + 40 - c.lift * 26;
        ctx.fillStyle = near ? mix3([49, 71, 122], [140, 165, 200], k) : mix3([34, 52, 92], [120, 148, 186], k);
        ctx.fillRect(trx - 4, scY, 13, 7);
        ctx.strokeStyle = near ? "rgba(180,200,255,0.5)" : "rgba(150,170,255,0.22)";
        ctx.strokeRect(trx - 4, scY, 13, 7);

        /* beacon at boom tip */
        const blink = 0.4 + 0.6 * (0.5 + 0.5 * Math.sin(t * 3 + c.phase));
        const bx = cx - 6 + boomLen + 6;
        const by = boomY - 4;
        ctx.globalCompositeOperation = "lighter";
        const g = ctx.createRadialGradient(bx, by, 0, bx, by, 16 + glow * 10);
        g.addColorStop(0, `rgba(255,90,70,${(0.35 + glow * 0.4) * (1 - k * 0.55)})`);
        g.addColorStop(1, "rgba(255,90,70,0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(bx, by, 26 + glow * 10, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = `rgba(255,120,90,${blink * (1 - k * 0.4)})`;
        ctx.beginPath();
        ctx.arc(bx, by, 2.2 + glow, 0, Math.PI * 2);
        ctx.fill();
      }

      /* ----- container ship ----- */
      const sp = (t * 16) % (W + 220);
      ship.x = sp - 110;
      ship.y = waterTop + (H - waterTop) * 0.34 + Math.sin(t * 1.2) * 1.6;
      const sx = ship.x;
      const sy = ship.y;

      /* wake */
      ctx.strokeStyle = `rgba(200,225,255,${0.2 + 0.1 * k})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(sx - 40, sy - 2);
      ctx.quadraticCurveTo(sx - 70, sy + 8, sx - 110, sy + 20);
      ctx.moveTo(sx - 40, sy + 4);
      ctx.quadraticCurveTo(sx - 64, sy + 14, sx - 92, sy + 26);
      ctx.stroke();

      /* hull */
      ctx.fillStyle = mix3(NIGHT.shipHull, DAY.shipHull, k);
      ctx.beginPath();
      ctx.moveTo(sx - 40, sy);
      ctx.lineTo(sx + 34, sy);
      ctx.lineTo(sx + 30, sy + 12);
      ctx.lineTo(sx - 36, sy + 12);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = k < 0.5 ? "rgba(140,170,255,0.25)" : "rgba(255,255,255,0.4)";
      ctx.lineWidth = 1;
      ctx.stroke();

      /* deck containers */
      const dcols = [0, 1, 2].map((i) => mix3(NIGHT.shipDeck[i], DAY.shipDeck[i], k));
      for (let i = 0; i < 4; i++) {
        ctx.fillStyle = dcols[i % 3];
        ctx.fillRect(sx - 34 + i * 14, sy - 11, 11, 9);
      }
      /* cabin */
      ctx.fillStyle = mix3(NIGHT.shipCabin, DAY.shipCabin, k);
      ctx.fillRect(sx + 6, sy - 19, 13, 12);
      /* warm cabin light */
      ctx.fillStyle = `rgba(255,200,120,${0.85 - 0.45 * k})`;
      ctx.fillRect(sx + 8.5, sy - 16, 3, 3);
      ctx.fillRect(sx + 13, sy - 16, 3, 3);

      /* ----- ripples ----- */
      ctx.globalCompositeOperation = "lighter";
      for (let i = ripples.length - 1; i >= 0; i--) {
        const r = ripples[i];
        r.t += 0.03;
        if (r.t >= 1) {
          ripples.splice(i, 1);
          continue;
        }
        const e = 1 - r.t;
        const radius = 4 + r.t * 70;
        ctx.lineWidth = 1.5 * e;
        ctx.strokeStyle = `rgba(150,175,255,${e * 0.5})`;
        ctx.beginPath();
        ctx.arc(r.x, r.y, radius, 0, Math.PI * 2);
        ctx.stroke();
      }

      /* ----- embers ----- */
      for (let i = 0; i < embers.length; i++) {
        const eb = embers[i];
        eb.x += eb.vx + Math.sin(t * 0.4 + eb.phase) * 0.2;
        eb.y += eb.vy;
        if (eb.y < -10) {
          eb.y = H + 10;
          eb.x = Math.random() * W;
        }
        if (eb.x > W + 10) eb.x = -10;
        if (eb.x < -10) eb.x = W + 10;
        const tw = 0.3 + 0.3 * (0.5 + 0.5 * Math.sin(t * 1.1 + eb.phase));
        ctx.fillStyle = `rgba(180,200,255,${tw * 0.7 * (1 - k * 0.6)})`;
        ctx.beginPath();
        ctx.arc(eb.x, eb.y, eb.r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalCompositeOperation = "source-over";

      /* ----- cursor spotlight over everything ----- */
      if (onscreen) {
        ctx.globalCompositeOperation = "lighter";
        const g = ctx.createRadialGradient(pointer.x, pointer.y, 0, pointer.x, pointer.y, 300);
        g.addColorStop(0, `rgba(139,139,255,${0.1 - 0.05 * k})`);
        g.addColorStop(1, "rgba(139,139,255,0)");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, W, H);
        ctx.globalCompositeOperation = "source-over";

        ctx.lineWidth = 1.5;
        ctx.strokeStyle = `rgba(199,199,255,${0.4 - 0.15 * k})`;
        ctx.beginPath();
        ctx.arc(pointer.x, pointer.y, 11 + Math.sin(t * 3) * 1.5, 0, Math.PI * 2);
        ctx.stroke();

        for (let kk = 1; kk < trail.length; kk++) {
          const a = trail[kk - 1];
          const b = trail[kk];
          const p = kk / trail.length;
          ctx.lineWidth = 1 + p * 2.5;
          ctx.strokeStyle = `rgba(180,185,255,${p * 0.18 * (1 - k * 0.5)})`;
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    };

    const loop = () => {
      draw();
      raf = requestAnimationFrame(loop);
    };

    const onResize = () => {
      build();
      if (reduced) draw();
    };

    build();
    if (reduced) draw();
    else raf = requestAnimationFrame(loop);
    window.addEventListener("resize", onResize);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", onResize);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerout", onOut);
      window.removeEventListener("pointerdown", onDown);
    };
  }, []);

  return <canvas ref={ref} className="absolute inset-0" />;
}
