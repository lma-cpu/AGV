import { motion, useMotionValue, useSpring, useTransform, animate } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";

/* ------------------------------------------------------------------ */
/* Card                                                                */
/* ------------------------------------------------------------------ */
export function Card({
  children,
  className = "",
  hover = true,
  tilt = false,
  style,
  id,
}: {
  children: ReactNode;
  className?: string;
  hover?: boolean;
  tilt?: boolean;
  style?: React.CSSProperties;
  id?: string;
}) {
  const rx = useSpring(0, { stiffness: 170, damping: 18 });
  const ry = useSpring(0, { stiffness: 170, damping: 18 });
  const cls = `card ${hover ? "card-hover" : ""} ${className}`;

  const onMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    ry.set(((e.clientX - r.left) / r.width - 0.5) * 6);
    rx.set(-((e.clientY - r.top) / r.height - 0.5) * 6);
  };

  const onLeave = () => {
    rx.set(0);
    ry.set(0);
  };

  if (tilt) {
    return (
      <motion.div
        id={id}
        className={cls}
        style={{ rotateX: rx, rotateY: ry, transformPerspective: 900, ...style }}
        onMouseMove={onMove}
        onMouseLeave={onLeave}
      >
        {children}
      </motion.div>
    );
  }
  // No tilt → no springs wired; attaching the handlers would run them on
  // every mousemove for zero visual effect.
  return (
    <div id={id} className={cls} style={style}>
      {children}
    </div>
  );
}

export function CardLabel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`text-[10px] font-mono uppercase tracking-[0.14em] text-ink-faint ${className}`}>
      {children}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Skeleton placeholder (pre-first-WS-push loading state)              */
/* ------------------------------------------------------------------ */
export function Skeleton({ className = "" }: { className?: string }) {
  return <div aria-hidden className={`skeleton rounded-xl ${className}`} />;
}

export function CardTitle({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <h3 className={`text-[15px] font-semibold text-ink ${className}`}>{children}</h3>;
}

export function StatusBadge({ label, tone = "neutral", className = "" }: { label: string; tone?: string; className?: string }) {
  const tones: Record<string, string> = {
    neutral: "bg-slate-100 text-slate-600",
    accent: "bg-accent-soft text-accent-strong",
    blue: "bg-blue-50 text-blue-600",
    amber: "bg-amber-50 text-amber-600",
    red: "bg-rose-50 text-rose-600",
    green: "bg-emerald-50 text-emerald-600",
    dark: "bg-slate-700 text-slate-100",
  };
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-medium capitalize ${tones[tone] || tones.neutral} ${className}`}>
      {label.replace("_", " ")}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Progress bar (animated)                                             */
/* ------------------------------------------------------------------ */
export function ProgressBar({
  value,
  className = "",
  barClassName = "",
  barColor,
}: {
  value: number;
  className?: string;
  barClassName?: string;
  /** Optional inline color override (e.g. batteryColor) on the fill. */
  barColor?: string;
}) {
  const pct = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  return (
    <div className={`h-1.5 w-full rounded-full bg-slate-100 overflow-hidden ${className}`}>
      <motion.div
        className={`h-full rounded-full bg-accent ${barClassName}`}
        style={barColor ? { backgroundColor: barColor } : undefined}
        initial={{ width: 0 }}
        animate={{ width: `${pct}%` }}
        transition={{ type: "spring", stiffness: 90, damping: 20 }}
      />
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Animated counter                                                    */
/* ------------------------------------------------------------------ */
export function CountUp({
  to,
  decimals = 0,
  duration = 0.9,
  className = "",
  prefix = "",
  suffix = "",
}: {
  to: number;
  decimals?: number;
  duration?: number;
  className?: string;
  prefix?: string;
  suffix?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const mv = useMotionValue(0);
  const text = useTransform(mv, (v) => `${prefix}${v.toFixed(decimals)}${suffix}`);

  useEffect(() => {
    const controls = animate(mv, to, { duration, ease: "easeOut" });
    return controls.stop;
  }, [to, duration, mv]);

  useEffect(() => {
    const unsub = text.on("change", (v) => {
      if (ref.current) ref.current.textContent = v;
    });
    return unsub;
  }, [text]);

  // Tabular figures — live-updating sans numerals otherwise jitter sideways.
  return <span ref={ref} className={`tabular-nums ${className}`}>{prefix}{(0).toFixed(decimals)}{suffix}</span>;
}

/* ------------------------------------------------------------------ */
/* Glow button (gradient + outer glow + cursor-tracking highlight,    */
/* matches the sign-in button on the login card)                      */
/* ------------------------------------------------------------------ */
export function GlowButton({
  children,
  className = "",
  type = "button",
  disabled = false,
  onClick,
}: {
  children: ReactNode;
  className?: string;
  type?: "button" | "submit";
  disabled?: boolean;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  const [glow, setGlow] = useState({ x: 0, y: 0, on: false });
  return (
    <motion.button
      type={type}
      disabled={disabled}
      onClick={onClick}
      whileHover={{ scale: 1.02 }}
      whileTap={{ scale: 0.97 }}
      transition={{ type: "spring", stiffness: 400, damping: 22 }}
      onMouseMove={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        setGlow({ x: e.clientX - r.left, y: e.clientY - r.top, on: true });
      }}
      onMouseLeave={() => setGlow((v) => ({ ...v, on: false }))}
      className={`group relative inline-flex items-center justify-center overflow-hidden rounded-xl bg-gradient-to-r from-indigo-500 to-violet-600 text-white font-semibold shadow-[0_12px_32px_-10px_rgba(99,102,241,0.6)] transition-shadow duration-300 ease-out hover:shadow-[0_16px_44px_-10px_rgba(129,140,248,0.85)] disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60 ${className}`}
    >
      <span
        aria-hidden
        className="pointer-events-none absolute inset-0 transition-opacity duration-300"
        style={{
          opacity: glow.on ? 1 : 0,
          background: `radial-gradient(140px circle at ${glow.x}px ${glow.y}px, rgba(255,255,255,0.35), transparent 60%)`,
        }}
      />
      <span className="relative z-10 flex items-center justify-center gap-1.5">{children}</span>
    </motion.button>
  );
}

/* ------------------------------------------------------------------ */
/* Shared icon-chip tones (single source for KPI/stat cards)           */
/* ------------------------------------------------------------------ */
export type StatTone = "default" | "accent" | "blue" | "amber" | "red" | "green" | "violet";

export const kpiTones: Record<StatTone, string> = {
  default: "bg-slate-100 text-slate-600",
  accent: "bg-accent-soft text-accent-strong",
  blue: "bg-blue-50 text-blue-600",
  amber: "bg-amber-50 text-amber-600",
  red: "bg-rose-50 text-rose-600",
  green: "bg-emerald-50 text-emerald-600",
  violet: "bg-violet-500/15 text-violet-600 dark:text-violet-400",
};

/* ------------------------------------------------------------------ */
/* Stat row                                                            */
/* ------------------------------------------------------------------ */
export function Stat({
  label,
  value,
  sub,
  icon,
  tone = "default",
}: {
  label: string;
  value: ReactNode;
  sub?: ReactNode;
  icon?: ReactNode;
  tone?: StatTone;
}) {
  return (
    <div
      title={label}
      className="rounded-2xl bg-white/50 backdrop-blur-xl border border-line/70 shadow-[inset_0_1px_0_rgba(255,255,255,0.6)] dark:bg-white/[0.04] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] px-3.5 py-3"
    >
      <div className="flex items-center gap-2.5">
        {icon && (
          <span className={`flex w-8 h-8 items-center justify-center rounded-lg shrink-0 ${kpiTones[tone]}`}>
            {icon}
          </span>
        )}
        <div className="min-w-0">
          {/* Single-line label: wide-tracked mono wrapped badly in narrow
              columns and pushed the number away from its label. */}
          <div className="text-[10px] font-mono uppercase tracking-[0.08em] text-ink-faint whitespace-nowrap truncate">
            {label}
          </div>
          <div className="mt-px text-lg font-semibold text-ink leading-tight tabular-nums">{value}</div>
          {sub && <div className="text-[10px] text-ink-faint truncate">{sub}</div>}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Compact stat tile for use inside larger cards                       */
/* ------------------------------------------------------------------ */
export function MiniStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-slate-500/10 border border-line/60 px-3 py-2">
      <div className="text-[9px] font-mono uppercase tracking-wide text-ink-faint">{label}</div>
      <div className="text-sm font-bold text-ink mt-0.5 tabular-nums">{value}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Scramble-in text (igloo-style heading reveal)                       */
/* ------------------------------------------------------------------ */
const SCRAMBLE_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!@#$%^&*()<>/?";

// Scramble is charming exactly once per session — replaying it on every view
// switch turned every page title into a slot machine.
let hasScrambledThisSession = false;

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

export function ScrambleText({
  text,
  className = "",
  delay = 0,
  duration = 480,
}: {
  text: string;
  className?: string;
  delay?: number;
  duration?: number;
}) {
  const reduced = useMemo(() => prefersReducedMotion(), []);
  const [out, setOut] = useState(() => {
    if (prefersReducedMotion() || hasScrambledThisSession) return text;
    return text.replace(/[^ ]/g, () => SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)]);
  });

  useEffect(() => {
    if (reduced || hasScrambledThisSession) {
      setOut(text);
      return;
    }
    hasScrambledThisSession = true;
    let raf = 0;
    let start: number | null = null;
    const tick = (ts: number) => {
      if (start === null) start = ts + delay * 1000;
      const el = ts - start;
      if (el < 0) {
        raf = requestAnimationFrame(tick);
        return;
      }
      const p = Math.min(1, el / duration);
      const n = Math.floor(p * text.length);
      let s = "";
      for (let i = 0; i < text.length; i++) {
        const c = text[i];
        s += c === " " || i < n ? c : SCRAMBLE_CHARS[Math.floor(Math.random() * SCRAMBLE_CHARS.length)];
      }
      setOut(s);
      raf = p < 1 ? requestAnimationFrame(tick) : 0;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [text, delay, duration, reduced]);

  return (
    <span className={className} aria-label={text}>
      {out}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Section header for pages                                            */
/* ------------------------------------------------------------------ */
export function PageHeader({
  eyebrow,
  title,
  subtitle,
  right,
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  right?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
      <div>
        {eyebrow && <div className="text-[10px] font-mono uppercase tracking-[0.16em] text-accent mb-1">{eyebrow}</div>}
        <h1 className="text-2xl font-bold tracking-tight text-ink">
          <ScrambleText text={title} />
        </h1>
        {subtitle && <p className="text-sm text-ink-soft mt-1">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}
