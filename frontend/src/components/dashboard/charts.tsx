import { motion } from "framer-motion";
import { useId } from "react";

/* ------------------------------------------------------------------ */
/* Donut / ring                                                        */
/* ------------------------------------------------------------------ */
export function Donut({
  value,
  size = 120,
  stroke = 12,
  color = "var(--color-accent)",
  track = "var(--chart-track)",
  label,
  sub,
}: {
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  track?: string;
  label?: string;
  sub?: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  // Guard NaN/negative inputs — NaN would poison strokeDashoffset.
  const safe = Number.isFinite(value) ? value : 0;
  const pct = Math.max(0, Math.min(100, safe));
  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={c}
          initial={{ strokeDashoffset: c }}
          animate={{ strokeDashoffset: c - (c * pct) / 100 }}
          transition={{ duration: 1.2, ease: "easeOut" }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-xl font-bold text-ink">{label ?? `${Math.round(pct)}%`}</span>
        {sub && <span className="text-[11px] font-mono uppercase tracking-wide text-ink-faint">{sub}</span>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Radial gauge (confidence)                                           */
/* ------------------------------------------------------------------ */
export function Gauge({
  value,
  size = 96,
  stroke = 9,
  color = "var(--color-accent)",
  label,
}: {
  value: number;
  size?: number;
  stroke?: number;
  color?: string;
  label?: string;
}) {
  const r = (size - stroke) / 2;
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className="relative inline-flex items-end justify-center" style={{ width: size, height: size / 2 + stroke }}>
      <svg width={size} height={size / 2 + stroke} className="-rotate-0">
        <path
          d={`M ${stroke / 2} ${size / 2} A ${r} ${r} 0 0 1 ${size - stroke / 2} ${size / 2}`}
          fill="none"
          stroke="var(--chart-track)"
          strokeWidth={stroke}
          strokeLinecap="round"
        />
        <motion.path
          d={`M ${stroke / 2} ${size / 2} A ${r} ${r} 0 0 1 ${size - stroke / 2} ${size / 2}`}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          pathLength={1}
          initial={{ pathLength: 0 }}
          animate={{ pathLength: pct / 100 }}
          transition={{ duration: 1.2, ease: "easeOut" }}
        />
      </svg>
      <div className="absolute bottom-0 w-full text-center">
        <span className="text-lg font-bold text-ink">{Math.round(pct)}%</span>
        {label && <div className="text-[11px] font-mono uppercase tracking-wide text-ink-faint">{label}</div>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Area / line chart                                                   */
/* ------------------------------------------------------------------ */
export function AreaChart({
  data,
  height = 90,
  stroke = "var(--color-accent)",
  fill = "var(--color-accent)",
}: {
  data: number[];
  height?: number;
  stroke?: string;
  fill?: string;
}) {
  const id = useId().replace(/:/g, "");
  const w = 100;
  const pad = 3;
  // Empty (or non-finite) data would produce NaN paths — render a flat track.
  const clean = data.filter((v) => Number.isFinite(v));
  if (clean.length === 0) {
    return (
      <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
        <rect x="0" y={height - 2} width={w} height="2" rx="1" fill="var(--chart-track)" />
      </svg>
    );
  }
  const max = Math.max(...clean, 1);
  const min = Math.min(...clean, 0);
  const range = max - min || 1;
  const pts = clean.map((v, i) => {
    const x = pad + (i / Math.max(clean.length - 1, 1)) * (w - pad * 2);
    const y = height - pad - ((v - min) / range) * (height - pad * 2);
    return [x, y] as const;
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x.toFixed(2)} ${y.toFixed(2)}`).join(" ");
  const area = `${line} L${w - pad} ${height} L${pad} ${height} Z`;

  // End-point marker + live value — the chart previously had no readable
  // "now" figure without hovering (which it never supported).
  const [lastX, lastY] = pts[pts.length - 1];
  const leftPct = (lastX / w) * 100;
  const topPct = (lastY / height) * 100;
  const labelRight = leftPct > 80;

  return (
    <div className="relative w-full" style={{ height }}>
      <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
        <defs>
          <linearGradient id={`ag-${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={fill} stopOpacity="0.28" />
            <stop offset="100%" stopColor={fill} stopOpacity="0" />
          </linearGradient>
        </defs>
        <motion.path d={area} fill={`url(#ag-${id})`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 1 }} />
        <motion.path
          d={line}
          fill="none"
          stroke={stroke}
          strokeWidth={1.8}
          strokeLinecap="round"
          strokeLinejoin="round"
          initial={{ pathLength: 0 }}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1.1, ease: "easeOut" }}
        />
      </svg>
      <span
        aria-hidden
        className="absolute w-1.5 h-1.5 rounded-full ring-2 ring-white/70 dark:ring-white/20"
        style={{ left: `${leftPct}%`, top: `${topPct}%`, transform: "translate(-50%,-50%)", background: stroke }}
      />
      <span
        className={`absolute text-[11px] font-dot font-bold text-ink tabular-nums whitespace-nowrap ${
          labelRight ? "text-right" : ""
        }`}
        style={{
          top: `${topPct}%`,
          transform: "translateY(-50%)",
          ...(labelRight ? { right: `calc(${100 - leftPct}% + 8px)` } : { left: `calc(${leftPct}% + 8px)` }),
        }}
      >
        {clean[clean.length - 1]}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Bars                                                                */
/* ------------------------------------------------------------------ */
export function Bars({ data, height = 96 }: { data: { label: string; value: number }[]; height?: number }) {
  const max = Math.max(...data.map((d) => d.value), 1);
  return (
    <div className="flex gap-2" style={{ height }}>
      {data.map((d) => {
        // Zero stays zero — a minimum-height stub reads as a nonzero value.
        const pct = d.value > 0 ? Math.max((d.value / max) * 100, 4) : 0;
        return (
          <div key={d.label} className="flex-1 flex flex-col items-center min-w-0">
            <div className="flex-1 w-full relative">
              {/* Value rides the bar top so no hover is needed to read counts. */}
              {d.value > 0 && (
                <span
                  className="absolute left-0 right-0 text-center text-[11px] font-dot font-semibold text-ink tabular-nums"
                  style={{ bottom: `calc(${pct}% + 3px)` }}
                >
                  {d.value}
                </span>
              )}
              <motion.div
                className="absolute bottom-0 left-0 right-0 rounded-t-md bg-accent"
                initial={{ height: 0 }}
                animate={{ height: `${pct}%` }}
                transition={{ type: "spring", stiffness: 80, damping: 16 }}
              />
            </div>
            <span className="mt-1 text-[11px] font-mono text-ink-faint truncate w-full text-center">{d.label}</span>
          </div>
        );
      })}
    </div>
  );
}
