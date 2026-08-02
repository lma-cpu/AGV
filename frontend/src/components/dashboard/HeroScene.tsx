import { useMemo } from "react";
import { motion } from "framer-motion";
import { useStore } from "../../stores/useStore";
import type { AGV } from "../../types";

/* Isometric projection (2:1) for the port layout coordinates */
const KX = 0.55;
const KY = 0.32;
const OX = 386;
function iso(x: number, y: number) {
  return { px: (x - y) * KX + OX, py: (x + y) * KY };
}
function pt(x: number, y: number) {
  const p = iso(x, y);
  return `${p.px.toFixed(1)},${p.py.toFixed(1)}`;
}

/* Isometric box (top-down rect + height in px) */
function Prism({
  x,
  y,
  w,
  h,
  height,
  top = "#e7f0fb",
  right = "#cddced",
  left = "#bccfe4",
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  height: number;
  top?: string;
  right?: string;
  left?: string;
}) {
  const a = iso(x, y);
  const b = iso(x + w, y);
  const c = iso(x + w, y + h);
  const d = iso(x, y + h);
  const a2 = { px: a.px, py: a.py - height };
  const b2 = { px: b.px, py: b.py - height };
  const c2 = { px: c.px, py: c.py - height };
  const d2 = { px: d.px, py: d.py - height };
  const P = (p: { px: number; py: number }) => `${p.px.toFixed(1)},${p.py.toFixed(1)}`;
  return (
    <g>
      <polygon points={`${P(a)} ${P(b)} ${P(b2)} ${P(a2)}`} fill={right} />
      <polygon points={`${P(a)} ${P(d)} ${P(d2)} ${P(a2)}`} fill={left} />
      <polygon points={`${P(a2)} ${P(b2)} ${P(c2)} ${P(d2)}`} fill={top} />
    </g>
  );
}

/* Vertical cylinder (tank) at an iso position */
function Cylinder({ cx, cy, rx, ry, h, body = "#c9d9ec", top = "#e4edf9", rim = "#b3c7de" }: { cx: number; cy: number; rx: number; ry: number; h: number; body?: string; top?: string; rim?: string }) {
  return (
    <g transform={`translate(${iso(cx, cy).px.toFixed(1)} ${iso(cx, cy).py.toFixed(1)})`}>
      <path d={`M ${-rx} 0 L ${-rx} ${-h} A ${rx} ${ry} 0 0 0 ${rx} ${-h} L ${rx} 0`} fill={body} />
      <path d={`M ${-rx} 0 L ${-rx} ${-h} A ${rx} ${ry} 0 0 0 ${rx} ${-h} L ${rx} 0`} fill="none" stroke={rim} strokeWidth="0.5" />
      <ellipse cx={0} cy={-h} rx={rx} ry={ry} fill={top} stroke={rim} strokeWidth="0.5" />
    </g>
  );
}

/* Flat pad / zone marker */
function Pad({ x, y, w, h, color = "#cfe0f4", label }: { x: number; y: number; w: number; h: number; color?: string; label?: string }) {
  const c = iso(x + w / 2, y + h / 2);
  return (
    <g>
      <polygon points={`${pt(x, y)} ${pt(x + w, y)} ${pt(x + w, y + h)} ${pt(x, y + h)}`} fill={color} stroke="#b7cde6" strokeWidth="0.75" />
      {label && (
        <text x={c.px} y={c.py + 1.5} textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#7c94b3" fontFamily="var(--font-mono)">
          {label}
        </text>
      )}
    </g>
  );
}

/* ---- fleet colors (mirrors the live map) ---- */
function agvColor(status: string): string {
  switch (status) {
    case "en_route": return "var(--color-accent)";
    case "charging": return "#34d399";
    case "maintenance": return "#f43f5e";
    default: return "#94a3b8";
  }
}

function AgvMarker({ agv, selected, nodes }: { agv: AGV; selected: boolean; nodes: Map<string, { px: number; py: number }> }) {
  const color = agvColor(agv.status);
  return (
    <g>
      {agv.path && agv.path.length > 1 && (
        <motion.path
          d={agv.path
            .map((id, i) => {
              const p = nodes.get(id);
              if (!p) return null;
              return `${i === 0 ? "M" : "L"}${p.px.toFixed(1)} ${p.py.toFixed(1)}`;
            })
            .filter(Boolean)
            .join(" ")}
          fill="none"
          stroke={selected ? "var(--color-accent)" : "#b9cdea"}
          strokeWidth={selected ? 1.6 : 1}
          strokeDasharray="3 3"
          strokeLinecap="round"
          opacity={selected ? 0.9 : 0.6}
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1.4, ease: "easeInOut" }}
        />
      )}
      <g onClick={(e) => { e.stopPropagation(); useStore.getState().selectAgv(selected ? null : agv.id); }} className="cursor-pointer">
        {selected && (
          <circle r={7} fill="var(--color-accent)" opacity={0.35}>
            <animate attributeName="r" values="5;9;5" dur="1.2s" repeatCount="indefinite" />
            <animate attributeName="opacity" values="0.5;0.15;0.5" dur="1.2s" repeatCount="indefinite" />
          </circle>
        )}
        <rect x={-3.5} y={-3} width={7} height={6} rx={1.5} fill={color} stroke="#fff" strokeWidth={0.75}>
          <animate attributeName="y" values="-3.5;-3.5;-4.5;-3.5" dur="2s" repeatCount="indefinite" />
        </rect>
      </g>
      {agv.path && agv.path.length > 1 && (
        <animateMotion
          dur={`${Math.max(8, (agv.path.length * 2.4) / Math.max(agv.speed, 0.5))}s`}
          repeatCount="indefinite"
          path={agv.path
            .map((id) => {
              const p = nodes.get(id);
              return p ? `${p.px.toFixed(1)},${p.py.toFixed(1)}` : null;
            })
            .filter(Boolean)
            .join(" ")}
        />
      )}
    </g>
  );
}

export default function HeroScene() {
  const { graph, fleet, selectedAgvId } = useStore();

  const sceneNodes = useMemo(() => {
    const m = new Map<string, { px: number; py: number }>();
    for (const n of graph.nodes) m.set(n.id, iso(n.x, n.y));
    return m;
  }, [graph]);

  /* Road node polylines (dashed lane centerlines) */
  const roadLine = (ids: string[]) =>
    ids
      .map((id) => {
        const p = sceneNodes.get(id);
        return p ? `${p.px.toFixed(1)},${p.py.toFixed(1)}` : null;
      })
      .filter(Boolean)
      .join(" ");
  const mRoad = ["M-0", "M-1", "M-2", "M-3", "M-4", "M-5", "M-6", "M-7", "M-8", "M-9"];
  const sRoad = ["S-0", "S-1", "S-2", "S-3", "S-4", "S-5", "S-6", "S-7", "S-8", "S-9"];

  const agvs = fleet;

  return (
    <svg viewBox="0 0 1000 560" className="w-full h-auto select-none" preserveAspectRatio="xMidYMid meet">
      <motion.g
        animate={{ y: [0, -4, 0] }}
        transition={{ duration: 9, repeat: Infinity, ease: "easeInOut" }}
      >
        {/* Ground */}
        <polygon points={`${pt(-40, -30)} ${pt(1040, -30)} ${pt(1040, 590)} ${pt(-40, 590)}`} fill="#ffffff" opacity="0" />
        <polygon
          points={`${pt(10, 30)} ${pt(990, 30)} ${pt(990, 560)} ${pt(10, 560)}`}
          fill="#f7fafd"
          stroke="#dde9f6"
          strokeWidth="1.5"
        />

        {/* Roads */}
        <polygon points={`${pt(6, 117)} ${pt(994, 117)} ${pt(994, 124)} ${pt(6, 124)}`} fill="#e5eef9" stroke="#cfdfef" strokeWidth="0.75" />
        <polygon points={`${pt(6, 457)} ${pt(994, 457)} ${pt(994, 464)} ${pt(6, 464)}`} fill="#e5eef9" stroke="#cfdfef" strokeWidth="0.75" />
        {[50, 350, 550, 950].map((vx) => (
          <polygon key={vx} points={`${pt(vx - 2, 122)} ${pt(vx + 2, 122)} ${pt(vx + 2, 460)} ${pt(vx - 2, 460)}`} fill="#e5eef9" stroke="#cfdfef" strokeWidth="0.75" />
        ))}

        {/* Lane centerlines */}
        <polyline points={roadLine(mRoad)} fill="none" stroke="#cfdfef" strokeWidth="0.6" strokeDasharray="3 3" opacity="0.8" />
        <polyline points={roadLine(sRoad)} fill="none" stroke="#cfdfef" strokeWidth="0.6" strokeDasharray="3 3" opacity="0.8" />

        {/* QUAY apron */}
        <polygon points={`${pt(150, 18)} ${pt(860, 18)} ${pt(860, 62)} ${pt(150, 62)}`} fill="#eaf2fc" stroke="#d6e4f5" strokeWidth="0.75" />
        <text x={iso(500, 40).px} y={iso(500, 40).py + 2} textAnchor="middle" fontSize="7" fontWeight="700" fill="#9db4cf" fontFamily="var(--font-mono)" letterSpacing="2">
          QUAY
        </text>

        {/* Quay cranes */}
        {[200, 500, 800].map((qx, i) => (
          <g key={qx}>
            <Prism x={qx - 10} y={30} w={20} h={8} height={34} top="#c9d9ec" right="#b0c6dd" left="#9cb6d1" />
            <Prism x={qx - 26} y={30} w={52} h={4} height={10} top="#d8e5f4" right="#bdcfe4" left="#abc0da" />
            <text x={iso(qx, 48).px} y={iso(qx, 48).py + 2} textAnchor="middle" fontSize="6" fill="#8aa2c0" fontFamily="var(--font-mono)">
              QC-{i + 1}
            </text>
          </g>
        ))}

        {/* Conveyor belt */}
        <polygon points={`${pt(180, 72)} ${pt(560, 72)} ${pt(560, 80)} ${pt(180, 80)}`} fill="#e6ebf1" stroke="#d3dae3" strokeWidth="0.75" />
        <polyline points={roadLine(["M-1", "M-3", "M-5"])} fill="none" stroke="#c3ccd8" strokeWidth="0.6" strokeDasharray="2 3" />
        <motion.rect
          width={5}
          height={4}
          rx={1}
          fill="#f4b28c"
          animate={{ x: [iso(190, 72).px, iso(545, 72).px], y: [iso(190, 72).py - 4, iso(545, 72).py - 4] }}
          transition={{ duration: 6, repeat: Infinity, ease: "linear" }}
        />
        <motion.rect
          width={4}
          height={3}
          rx={1}
          fill="#a9c6f0"
          animate={{ x: [iso(260, 72).px, iso(480, 72).px], y: [iso(260, 72).py - 3, iso(480, 72).py - 3] }}
          transition={{ duration: 4.5, repeat: Infinity, ease: "linear", delay: 1.5 }}
        />

        {/* Storage blocks with racks */}
        {[100, 350, 600].map((bx, bi) =>
          [180, 320].map((by) => {
            const block = ["A", "B", "C", "D", "E", "F"][bi + (by === 320 ? 3 : 0)];
            return (
              <g key={`${bx}-${by}`}>
                <Prism x={bx} y={by} w={110} h={110} height={5} top="#f0f6fd" right="#dce8f6" left="#ccdbe9" />
                {/* racks */}
                {[0, 1, 2].map((r) => (
                  [0, 1, 2, 3].map((c) => (
                    <Prism
                      key={`${r}-${c}`}
                      x={bx + 10 + c * 23}
                      y={by + 14 + r * 30}
                      w={16}
                      h={22}
                      height={26}
                      top="#d9e6f5"
                      right="#c2d5eb"
                      left="#aec6e0"
                    />
                  ))
                ))}
                <text
                  x={iso(bx + 55, by + 55).px}
                  y={iso(bx + 55, by + 55).py + 2}
                  textAnchor="middle"
                  fontSize="7"
                  fontWeight="700"
                  fill="#9db4cf"
                  fontFamily="var(--font-mono)"
                >
                  BLOCK {block}
                </text>
              </g>
            );
          })
        )}

        {/* Containers scattered near blocks */}
        {[
          { x: 250, y: 200, w: 16, h: 26, top: "#fbd4bd", right: "#f0ae85", left: "#e09b73", vh: 14 },
          { x: 690, y: 205, w: 16, h: 26, top: "#c9dcf7", right: "#a9c4ee", left: "#94b2e0", vh: 14 },
          { x: 130, y: 360, w: 16, h: 26, top: "#d4eedd", right: "#aed9bd", left: "#97c9a9", vh: 12 },
          { x: 620, y: 370, w: 16, h: 26, top: "#f6e0bb", right: "#ecc792", left: "#ddb57e", vh: 12 },
        ].map((ct, i) => (
          <Prism key={i} x={ct.x} y={ct.y} w={ct.w} h={ct.h} height={ct.vh} top={ct.top} right={ct.right} left={ct.left} />
        ))}

        {/* Container yard (bottom-center) */}
        <polygon points={`${pt(400, 492)} ${pt(510, 492)} ${pt(510, 534)} ${pt(400, 534)}`} fill="#eef4fb" stroke="#d8e4f2" strokeWidth="0.75" />
        {[
          { x: 405, y: 496, top: "#fbd4bd", right: "#f0ae85", left: "#e09b73" },
          { x: 427, y: 496, top: "#c9dcf7", right: "#a9c4ee", left: "#94b2e0" },
          { x: 449, y: 496, top: "#d4eedd", right: "#aed9bd", left: "#97c9a9" },
          { x: 471, y: 496, top: "#f6e0bb", right: "#ecc792", left: "#ddb57e" },
        ].map((ct, i) => (
          <Prism key={`yard-${i}`} x={ct.x} y={ct.y} w={16} h={26} height={24} top={ct.top} right={ct.right} left={ct.left} />
        ))}
        <text x={iso(455, 532).px} y={iso(455, 532).py + 2} textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#8aa2c0" fontFamily="var(--font-mono)">
          YARD
        </text>

        {/* Industrial tanks */}
        <Cylinder cx={545} cy={505} rx={13} ry={9} h={26} />
        <Cylinder cx={580} cy={510} rx={10} ry={7} h={20} />

        {/* Gate */}
        <Prism x={28} y={510} w={44} h={10} height={22} top="#d9e6f5" right="#bdd2e8" left="#a9c1dc" />
        <Prism x={34} y={514} w={32} h={6} height={8} top="#e8f1fc" right="#cddced" left="#bccfe4" />
        <text x={iso(50, 530).px} y={iso(50, 530).py + 2} textAnchor="middle" fontSize="6.5" fontWeight="700" fill="#8aa2c0" fontFamily="var(--font-mono)">
          GATE
        </text>

        {/* Charging stations */}
        {[800, 880, 960].map((cx, i) => (
          <g key={cx}>
            <Prism x={cx - 10} y={512} w={20} h={12} height={16} top="#c9ecd4" right="#a9dab9" left="#93cba6" />
            <text x={iso(cx, 532).px} y={iso(cx, 532).py + 2} textAnchor="middle" fontSize="5.5" fill="#7d9c86" fontFamily="var(--font-mono)">
              CHARGE-{i + 1}
            </text>
          </g>
        ))}

        {/* Utility structures */}
        <Prism x={20} y={60} w={16} h={16} height={12} top="#e3edf9" right="#c9d9ec" left="#b6c9e1" />
        <line x1={iso(940, 60).px} y1={iso(940, 60).py} x2={iso(940, 60).px} y2={iso(940, 60).py - 34} stroke="#a9bfd9" strokeWidth="1.4" />
        <circle cx={iso(940, 60).px} cy={iso(940, 60).py - 36} r={2.4} fill="#f4b28c">
          <animate attributeName="opacity" values="1;0.3;1" dur="2s" repeatCount="indefinite" />
        </circle>

        {/* Trucks */}
        <g>
          <Prism x={16} y={474} w={30} h={10} height={12} top="#e2ecf8" right="#c6d8ed" left="#b3c8e0" />
          <Prism x={48} y={476} w={12} h={8} height={13} top="#cde0f4" right="#b0c9e4" left="#a9c3e2" />
        </g>
        <g>
          <Prism x={640} y={470} w={34} h={10} height={12} top="#f6e3cf" right="#eecda8" left="#dfbe9a" />
          <Prism x={676} y={472} w={12} h={8} height={13} top="#e3edf9" right="#c9d9ec" left="#b6c9e1" />
        </g>

        {/* Pickup / drop-off pads */}
        <Pad x={186} y={34} w={28} h={12} color="#e3eefb" label="P" />
        <Pad x={486} y={34} w={28} h={12} color="#e3eefb" label="P" />
        <Pad x={786} y={34} w={28} h={12} color="#e3eefb" label="P" />
        <Pad x={120} y={300} w={40} h={14} color="#fdeee4" label="D" />
        <Pad x={430} y={492} w={40} h={14} color="#fdeee4" label="D" />

        {/* AGVs */}
        {agvs.map((agv) => (
          <AgvMarker key={agv.id} agv={agv} selected={selectedAgvId === agv.id} nodes={sceneNodes} />
        ))}
      </motion.g>
    </svg>
  );
}
