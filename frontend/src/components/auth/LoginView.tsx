import { useEffect, useState, type FormEvent } from "react";
import { AnimatePresence, motion, useAnimation, type Variants } from "framer-motion";
import { ArrowRight, Eye, EyeOff, Loader2, Lock, Sailboat, ShieldCheck, User, X } from "lucide-react";
import { useAuth } from "../../stores/useAuth";
import { login } from "../../api/auth";
import LoginBackdrop from "./LoginBackdrop";

interface PendingSession {
  token: string;
  user: string;
  role: string | null;
  remember: boolean;
}

type BootPhase = "idle" | "booting";

const container: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.055, delayChildren: 0.12 } },
};

const item: Variants = {
  hidden: { opacity: 0, y: 12 },
  show: { opacity: 1, y: 0, transition: { duration: 0.4, ease: [0.22, 1, 0.36, 1] } },
};

export default function LoginView() {
  const apply = useAuth((s) => s.apply);
  const authRequired = useAuth((s) => s.authRequired);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [remember, setRemember] = useState(true);
  const [showPw, setShowPw] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [phase, setPhase] = useState<BootPhase>("idle");
  const [session, setSession] = useState<PendingSession | null>(null);
  const [open, setOpen] = useState(false);

  const shake = useAnimation();

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy || phase === "booting") return;
    setError(null);
    setBusy(true);
    try {
      const s = await login(username.trim(), password);
      setSession({ token: s.token, user: s.user, role: s.role, remember });
      setPhase("booting");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign in failed");
      shake.start({ x: [0, -12, 12, -7, 7, 0] });
    } finally {
      setBusy(false);
    }
  };

  const finishBoot = () => {
    if (!session) return;
    const s = session;
    setSession(null);
    apply(s.token, s.user, s.role, s.remember);
  };

  useEffect(() => {
    if (phase !== "booting") return;
    const id = setTimeout(finishBoot, 1700);
    return () => clearTimeout(id);
  }, [phase]);

  const booting = phase === "booting";

  const close = () => {
    if (booting) return;
    setOpen(false);
    setError(null);
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, booting]);

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-canvas text-ink dark:bg-[#07090f] dark:text-white antialiased flex items-start justify-center px-4">
      <LoginBackdrop />

      {/* Top bar */}
      <div className="absolute inset-x-0 top-0 z-30 flex items-center justify-between px-6 py-5 sm:px-10 sm:py-7 font-mono">
        <div className="flex items-center gap-2.5 pointer-events-none">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-navy text-white">
            <Sailboat size={15} />
          </span>
          <div className="leading-none">
            <div className="text-[11px] font-semibold tracking-[0.18em] text-ink/80 dark:text-white/85">HARBORFLOW</div>
            <div className="mt-1 text-[9px] tracking-[0.22em] text-ink-faint dark:text-white/35">YARD OPERATING SYSTEM</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-2 rounded-lg border border-accent/40 px-3.5 py-2 text-[10px] font-semibold tracking-[0.18em] text-accent-strong transition-colors hover:bg-accent/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
        >
          ACCESS TERMINAL
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Bottom status */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex items-end justify-between px-6 pb-5 sm:px-10 sm:pb-7 font-mono text-[9px] tracking-[0.2em] text-ink-faint dark:text-white/35">
        <div>
          ACCESS CONTROL: {authRequired ? "ACTIVE" : "OPEN"}
        </div>
        <div className="text-right">
          <div>{new Date().toISOString().slice(11, 19)} UTC</div>
          <div className="mt-0.5 text-ink-faint/60 dark:text-white/25">PORT 51°14′ N 6°44′ E</div>
        </div>
      </div>

      {/* Login modal */}
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25, ease: "easeOut" }}
            onClick={close}
            className="absolute inset-0 z-40 flex items-center justify-center bg-slate-900/30 dark:bg-[#07090f]/55 p-4 backdrop-blur-[2px]"
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.9, y: 24 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 16 }}
              transition={{ type: "spring", stiffness: 320, damping: 26 }}
              onClick={(e) => e.stopPropagation()}
              className="relative w-full max-w-[400px]"
            >
              <motion.div animate={shake}>
                <motion.div
                  initial="hidden"
                  animate="show"
                  variants={container}
                  className="relative overflow-hidden rounded-2xl border border-line bg-white p-6 shadow-[0_8px_24px_-12px_rgba(2,6,23,0.18)] dark:border-white/10 dark:bg-[var(--color-card)] dark:shadow-[0_8px_24px_-12px_rgba(0,0,0,0.6)]"
                >
                {/* Close */}
                <button
                  type="button"
                  onClick={close}
                  aria-label="Close access terminal"
                  className="absolute right-4 top-4 z-10 rounded-full border border-slate-900/10 bg-white/70 p-1.5 text-slate-500 transition-all duration-200 hover:rotate-90 hover:border-slate-900/25 hover:text-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60 dark:border-white/10 dark:bg-white/[0.06] dark:text-white/50 dark:hover:border-white/25 dark:hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>

                <motion.div variants={item} className="flex items-center gap-3 pr-8">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-navy text-white">
                    <Sailboat size={20} />
                  </span>
                  <div>
                    <div className="text-lg font-bold tracking-tight leading-none text-slate-900 dark:text-white">Access Terminal</div>
                    <div className="mt-1.5 text-xs text-slate-500 dark:text-white/40">Secure terminal access</div>
                  </div>
                </motion.div>

                <motion.form variants={item} onSubmit={submit} className="mt-6 space-y-4" noValidate>
                  <div>
                    <label className="mb-2 block text-[11px] font-mono uppercase tracking-[0.14em] text-slate-500 dark:text-white/45">Username</label>
                    <div className="group relative">
                      <User className="absolute left-3.5 top-1/2 w-4 h-4 -translate-y-1/2 text-slate-400 transition-colors duration-300 group-focus-within:text-indigo-600 dark:text-white/35 dark:group-focus-within:text-indigo-300" />
                      <input
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        disabled={booting}
                        autoFocus
                        autoComplete="username"
                        placeholder="admin"
                        className="peer w-full rounded-xl border border-slate-900/10 bg-white py-3 pl-11 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 transition-all duration-300 ease-out outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/30 disabled:opacity-60 dark:border-white/10 dark:bg-white/[0.04] dark:text-white dark:placeholder:text-white/25 dark:focus:bg-white/[0.07] "
                      />
                    </div>
                  </div>

                  <div>
                    <label className="mb-2 block text-[11px] font-mono uppercase tracking-[0.14em] text-slate-500 dark:text-white/45">Password</label>
                    <div className="group relative">
                      <Lock className="absolute left-3.5 top-1/2 w-4 h-4 -translate-y-1/2 text-slate-400 transition-colors duration-300 group-focus-within:text-indigo-600 dark:text-white/35 dark:group-focus-within:text-indigo-300" />
                      <input
                        type={showPw ? "text" : "password"}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        disabled={booting}
                        autoComplete="current-password"
                        placeholder="••••••••"
                        className="peer w-full rounded-xl border border-slate-900/10 bg-white py-3 pl-11 pr-11 text-sm text-slate-900 placeholder:text-slate-400 transition-all duration-300 ease-out outline-none focus:border-accent/60 focus:ring-2 focus:ring-accent/30 disabled:opacity-60 dark:border-white/10 dark:bg-white/[0.04] dark:text-white dark:placeholder:text-white/25 dark:focus:bg-white/[0.07] "
                      />
                      <button
                        type="button"
                        onClick={() => setShowPw((v) => !v)}
                        aria-label={showPw ? "Hide password" : "Show password"}
                        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-400 transition-colors hover:text-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/40 dark:text-white/35 dark:hover:text-white"
                      >
                        {showPw ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(e) => setRemember(e.target.checked)}
                      disabled={booting}
                      className="h-4 w-4 rounded border-slate-300 text-indigo-500 transition-colors dark:border-white/20 dark:bg-white/10"
                      style={{ accentColor: "var(--color-accent)" }}
                    />
                    <span className="text-xs text-slate-600 dark:text-white/50">Keep me signed in on this device</span>
                  </label>

                  <AnimatePresence>
                    {error && (
                      <motion.div
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                        role="alert"
                        aria-live="polite"
                        className="rounded-xl border border-rose-500/30 bg-rose-50 px-3 py-2 text-xs text-rose-700 dark:border-rose-400/30 dark:bg-rose-500/10 dark:text-rose-300"
                      >
                        {error}
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <button
                    type="submit"
                    disabled={busy || booting || !username || !password}
                    className="flex w-full items-center justify-center gap-2 rounded-lg bg-accent py-3 text-sm font-semibold text-white transition-colors hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
                  >
                    {booting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : busy ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <ShieldCheck className="h-4 w-4" />
                    )}
                    {booting ? "Entering the port…" : busy ? "Signing in…" : "Sign in"}
                  </button>
                </motion.form>

                <motion.div
                  variants={item}
                  className="mt-5 pt-4 border-t border-slate-900/10 flex items-center justify-center gap-1.5 text-[10px] font-mono text-slate-400 dark:border-white/[0.07] dark:text-white/30"
                >
                  <ShieldCheck className="h-3 w-3" />
                  Signed sessions expire after 8 hours
                </motion.div>
              </motion.div>
              </motion.div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Boot veil */}
      <AnimatePresence>
        {booting && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-3 bg-canvas/95 dark:bg-[var(--color-canvas)]/95"
          >
            <span className="h-6 w-6 rounded-full border-2 border-line border-t-accent animate-spin" />
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-faint">
              Entering the port…
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
