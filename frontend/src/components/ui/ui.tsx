import { motion, useMotionValue, useTransform, animate } from "framer-motion";
import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

/* ------------------------------------------------------------------ */
/* Card                                                                */
/* ------------------------------------------------------------------ */
export function Card({
  children,
  className = "",
  hover = true,
  style,
}: {
  children: ReactNode;
  className?: string;
  hover?: boolean;
  style?: React.CSSProperties;
}) {
  return (
    <div className={`card ${hover ? "card-hover" : ""} ${className}`} style={style}>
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

export function CardTitle({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <h3 className={`text-[15px] font-semibold text-ink ${className}`}>{children}</h3>;
}

/* ------------------------------------------------------------------ */
/* Status dot                                                          */
/* ------------------------------------------------------------------ */
export function StatusDot({ status, className = "" }: { status: string; className?: string }) {
  const color =
    status === "en_route" ? "bg-accent" :
    status === "charging" ? "bg-amber-400" :
    status === "maintenance" ? "bg-rose-500" :
    status === "offline" ? "bg-neutral-300" :
    "bg-emerald-400";
  return (
    <span className={`relative inline-flex w-2 h-2 rounded-full ${color} ${className}`}>
      {status === "en_route" && <span className="absolute inset-0 rounded-full bg-accent animate-ping opacity-30" />}
    </span>
  );
}

export function StatusBadge({ label, tone = "neutral", className = "" }: { label: string; tone?: string; className?: string }) {
  const tones: Record<string, string> = {
    neutral: "bg-slate-100 text-slate-600",
    accent: "bg-accent-soft text-accent-strong",
    blue: "bg-blue-50 text-blue-600",
    amber: "bg-amber-50 text-amber-600",
    red: "bg-rose-50 text-rose-600",
    green: "bg-emerald-50 text-emerald-600",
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
}: {
  value: number;
  className?: string;
  barClassName?: string;
}) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className={`h-1.5 w-full rounded-full bg-slate-100 overflow-hidden ${className}`}>
      <motion.div
        className={`h-full rounded-full bg-accent ${barClassName}`}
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

  return <span ref={ref} className={className}>{prefix}{(0).toFixed(decimals)}{suffix}</span>;
}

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
  tone?: "default" | "accent" | "blue" | "amber" | "red" | "green";
}) {
  const tones: Record<string, string> = {
    default: "bg-slate-50 text-slate-500",
    accent: "bg-accent-soft text-accent-strong",
    blue: "bg-blue-50 text-blue-600",
    amber: "bg-amber-50 text-amber-600",
    red: "bg-rose-50 text-rose-600",
    green: "bg-emerald-50 text-emerald-600",
  };
  return (
    <div className="rounded-2xl bg-slate-50/70 border border-line px-3.5 py-3">
      <div className="flex items-center gap-2">
        {icon && <span className={`p-1.5 rounded-lg ${tones[tone]}`}>{icon}</span>}
        <div className="min-w-0">
          <div className="text-[10px] font-mono uppercase tracking-wide text-ink-faint">{label}</div>
          <div className="text-lg font-semibold text-ink leading-tight">{value}</div>
          {sub && <div className="text-[10px] text-ink-faint">{sub}</div>}
        </div>
      </div>
    </div>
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
        <h1 className="text-2xl font-bold tracking-tight text-ink">{title}</h1>
        {subtitle && <p className="text-sm text-ink-soft mt-1">{subtitle}</p>}
      </div>
      {right}
    </div>
  );
}
