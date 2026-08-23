import { useEffect, useState, type FormEvent } from "react";
import { AnimatePresence, motion, useAnimation, useSpring, type Variants } from "framer-motion";
import { ArrowRight, Eye, EyeOff, Loader2, Lock, Sailboat, ShieldCheck, User, X } from "lucide-react";
import { useAuth } from "../../stores/useAuth";
import { login } from "../../api/auth";
import { ScrambleText } from "../ui/ui";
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

function useClock(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(id);
  }, []);
  return now;
}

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
  const [btnGlow, setBtnGlow] = useState({ x: 0, y: 0, on: false });
  const [terminalGlow, setTerminalGlow] = useState({ x: 0, y: 0, on: false });
  const [open, setOpen] = useState(false);

  const rx = useSpring(0, { stiffness: 140, damping: 18 });
  const ry = useSpring(0, { stiffness: 140, damping: 18 });
  const shake = useAnimation();
  const now = useClock();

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

  const onCardMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (booting) return;
    const r = e.currentTarget.getBoundingClientRect();
    ry.set(((e.clientX - r.left) / r.width - 0.5) * 7);
    rx.set(-((e.clientY - r.top) / r.height - 0.5) * 7);
  };

  const onCardLeave = () => {
    rx.set(0);
    ry.set(0);
  };

  const onBtnMove = (e: React.MouseEvent<HTMLButtonElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setBtnGlow({ x: e.clientX - r.left, y: e.clientY - r.top, on: true });
  };

  return (
    <div className="relative min-h-screen w-full overflow-hidden bg-canvas text-ink dark:bg-[#07090f] dark:text-white antialiased flex items-start justify-center px-4">
      <LoginBackdrop />

      {/* Ambient edge glows */}
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -top-40 left-1/2 h-[34rem] w-[54rem] -translate-x-1/2 rounded-full bg-[#4a4fd6]/15 dark:bg-[#4a4fd6]/20 blur-[120px]" />
        <div className="absolute -bottom-48 -left-40 h-[30rem] w-[30rem] rounded-full bg-[#0f5d7a]/15 dark:bg-[#0f5d7a]/25 blur-[110px]" />
        <div className="absolute -right-40 top-1/3 h-[28rem] w-[28rem] rounded-full bg-[#6d28d9]/10 dark:bg-[#6d28d9]/15 blur-[120px]" />
      </div>

      {/* Vignette so the card always reads */}
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_35%,rgba(255,255,255,0.4)_100%)] dark:bg-[radial-gradient(ellipse_at_center,transparent_35%,rgba(0,0,0,0.55)_100%)]" />

      {/* Top bar */}
      <div className="absolute inset-x-0 top-0 z-30 flex items-center justify-between px-6 py-5 sm:px-10 sm:py-7 font-mono">
        <div className="flex items-center gap-2.5 pointer-events-none">
          <span className="relative flex h-8 w-8 items-center justify-center rounded-lg bg-white/60 text-indigo-600 ring-1 ring-slate-900/10 backdrop-blur dark:bg-white/[0.06] dark:text-indigo-300 dark:ring-white/10">
            <Sailboat size={15} />
          </span>
          <div className="leading-none">
            <div className="text-[11px] font-semibold tracking-[0.18em] text-ink/80 dark:text-white/85"><ScrambleText text="HARBORFLOW" /></div>
            <div className="mt-1 text-[9px] tracking-[0.22em] text-ink-faint dark:text-white/35">YARD OPERATING SYSTEM</div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setOpen(true)}
          onMouseMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            setTerminalGlow({ x: e.clientX - r.left, y: e.clientY - r.top, on: true });
          }}
          onMouseLeave={() => setTerminalGlow((v) => ({ ...v, on: false }))}
          className="group relative inline-flex items-center gap-2 overflow-hidden rounded-full border border-indigo-500/40 bg-indigo-500/10 px-4 py-2 text-[10px] font-semibold tracking-[0.18em] text-indigo-600 dark:text-indigo-200 backdrop-blur transition-all duration-300 hover:scale-[1.03] hover:border-indigo-400/60 hover:bg-indigo-500/20 hover:text-indigo-800 dark:hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60 shadow-[0_0_24px_-6px_rgba(99,102,241,0.6)]"
        >
          <span
            aria-hidden
            className="absolute inset-0 transition-opacity duration-300"
            style={{
              opacity: terminalGlow.on ? 1 : 0,
              background: `radial-gradient(120px circle at ${terminalGlow.x}px ${terminalGlow.y}px, rgba(255,255,255,0.18), transparent 60%)`,
            }}
          />
          <span className="relative flex h-1.5 w-1.5">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-indigo-300 opacity-75" />
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-indigo-300" />
          </span>
          <span className="relative">ACCESS TERMINAL</span>
          <ArrowRight className="relative h-3.5 w-3.5 transition-transform duration-300 group-hover:translate-x-0.5" />
        </button>
      </div>

      {/* Bottom status */}
      <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30 flex items-end justify-between px-6 pb-5 sm:px-10 sm:pb-7 font-mono text-[9px] tracking-[0.2em] text-ink-faint dark:text-white/35">
        <div>
          ACCESS CONTROL: <ScrambleText text={authRequired ? "ACTIVE" : "OPEN"} />
        </div>
        <div className="text-right">
          <div>{now.toISOString().slice(11, 19)} UTC</div>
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
                  style={{ rotateX: rx, rotateY: ry, transformPerspective: 1000 }}
                  onMouseMove={onCardMove}
                  onMouseLeave={onCardLeave}
                  className="relative overflow-hidden rounded-3xl border border-slate-900/10 bg-white/60 p-6 shadow-[0_24px_80px_-20px_rgba(2,6,23,0.25),inset_0_1px_0_rgba(255,255,255,0.6)] backdrop-blur-2xl dark:border-white/[0.09] dark:bg-white/[0.05] dark:shadow-[0_24px_80px_-20px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.08)]"
                >
                {/* Card edge highlight */}
                <div className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-slate-400/40 to-transparent dark:via-white/30" />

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
                  <span className="relative w-10 h-10 shrink-0">
                    <span className="absolute inset-0 rounded-xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center text-white shadow-[0_8px_24px_-8px_rgba(99,102,241,0.7)]">
                      <Sailboat size={20} />
                    </span>
                    <motion.span
                      aria-hidden
                      className="absolute inset-0 rounded-xl border border-indigo-400/50"
                      animate={{ scale: [1, 1.45], opacity: [0.7, 0] }}
                      transition={{ duration: 2, repeat: Infinity, ease: "easeOut", delay: 0.6 }}
                    />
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
                        className="peer w-full rounded-xl border border-slate-900/10 bg-white/80 py-3 pl-11 pr-3.5 text-sm text-slate-900 placeholder:text-slate-400 transition-all duration-300 ease-out outline-none focus:border-indigo-400/60 focus:bg-white focus:shadow-[0_0_0_1px_rgba(99,102,241,0.25),0_0_28px_-6px_rgba(99,102,241,0.4)] disabled:opacity-60 dark:border-white/10 dark:bg-white/[0.04] dark:text-white dark:placeholder:text-white/25 dark:focus:bg-white/[0.07] dark:focus:shadow-[0_0_0_1px_rgba(129,140,248,0.25),0_0_28px_-6px_rgba(129,140,248,0.45)]"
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
                        className="peer w-full rounded-xl border border-slate-900/10 bg-white/80 py-3 pl-11 pr-11 text-sm text-slate-900 placeholder:text-slate-400 transition-all duration-300 ease-out outline-none focus:border-indigo-400/60 focus:bg-white focus:shadow-[0_0_0_1px_rgba(99,102,241,0.25),0_0_28px_-6px_rgba(99,102,241,0.4)] disabled:opacity-60 dark:border-white/10 dark:bg-white/[0.04] dark:text-white dark:placeholder:text-white/25 dark:focus:bg-white/[0.07] dark:focus:shadow-[0_0_0_1px_rgba(129,140,248,0.25),0_0_28px_-6px_rgba(129,140,248,0.45)]"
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

                  <motion.button
                    type="submit"
                    disabled={busy || booting || !username || !password}
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.97 }}
                    transition={{ type: "spring", stiffness: 400, damping: 22 }}
                    onMouseMove={onBtnMove}
                    onMouseLeave={() => setBtnGlow((v) => ({ ...v, on: false }))}
                    className="group relative w-full overflow-hidden rounded-xl bg-gradient-to-r from-indigo-500 to-violet-600 py-3 text-sm font-semibold text-white shadow-[0_12px_32px_-10px_rgba(99,102,241,0.6)] transition-shadow duration-300 ease-out hover:shadow-[0_16px_44px_-10px_rgba(129,140,248,0.85)] disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400/60"
                  >
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-0 transition-opacity duration-300"
                      style={{
                        opacity: btnGlow.on ? 1 : 0,
                        background: `radial-gradient(140px circle at ${btnGlow.x}px ${btnGlow.y}px, rgba(255,255,255,0.4), transparent 60%)`,
                      }}
                    />
                    <span className="relative z-10 flex items-center justify-center gap-2">
                      {booting ? (
                        <Sailboat className="h-4 w-4 animate-pulse" />
                      ) : busy ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ShieldCheck className="h-4 w-4" />
                      )}
                      {booting ? "Entering the port…" : busy ? "Signing in…" : "Sign in"}
                      {!booting && !busy && <ArrowRight className="h-4 w-4 transition-transform duration-300 group-hover:translate-x-0.5" />}
                    </span>
                  </motion.button>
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
            className="absolute inset-0 z-50 flex flex-col items-center justify-center gap-6 bg-white/60 backdrop-blur-sm dark:bg-[#07090f]/70"
          >
            <motion.span
              initial={{ scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
              className="relative flex h-16 w-16 items-center justify-center"
            >
              <span className="absolute inset-0 rounded-2xl bg-gradient-to-br from-indigo-500 to-violet-600 flex items-center justify-center shadow-[0_0_50px_rgba(99,102,241,0.7)]">
                <Sailboat className="h-7 w-7 text-white" />
              </span>
              <motion.span
                aria-hidden
                className="absolute inset-0 rounded-2xl border border-indigo-300/60"
                animate={{ scale: [1, 1.8], opacity: [0.8, 0] }}
                transition={{ duration: 1.4, repeat: Infinity, ease: "easeOut" }}
              />
            </motion.span>
            <motion.div
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.15 }}
              className="font-mono text-xs tracking-[0.3em] text-slate-700 dark:text-white/70"
            >
              <ScrambleText text="ENTERING THE PORT…" />
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
