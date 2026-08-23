import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { CheckCircle2, Info, XCircle } from "lucide-react";
import { useStore } from "../../stores/useStore";
import type { Toast } from "../../stores/useStore";

const TONE_STYLES: Record<Toast["tone"], string> = {
  info: "text-accent-strong",
  success: "text-emerald-600 dark:text-emerald-400",
  error: "text-rose-600 dark:text-rose-400",
};

const TONE_ICONS: Record<Toast["tone"], typeof Info> = {
  info: Info,
  success: CheckCircle2,
  error: XCircle,
};

function ToastItem({ toast }: { toast: Toast }) {
  const dismissToast = useStore((s) => s.dismissToast);
  const Icon = TONE_ICONS[toast.tone];

  useEffect(() => {
    const id = setTimeout(() => dismissToast(toast.id), 3800);
    return () => clearTimeout(id);
  }, [toast.id, dismissToast]);

  return (
    <motion.button
      layout
      initial={{ opacity: 0, y: 12, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.97 }}
      transition={{ duration: 0.2, ease: "easeOut" }}
      onClick={() => dismissToast(toast.id)}
      className="pointer-events-auto flex w-[min(360px,calc(100vw-2rem))] items-center gap-2.5 rounded-xl border border-line bg-white/90 px-3.5 py-2.5 text-left shadow-[0_16px_44px_-18px_rgba(23,61,116,0.4)] backdrop-blur-xl dark:bg-white/[0.07]"
    >
      <Icon className={`w-4 h-4 shrink-0 ${TONE_STYLES[toast.tone]}`} />
      <span className="flex-1 text-xs text-ink">{toast.message}</span>
    </motion.button>
  );
}

export default function Toasts() {
  const toasts = useStore((s) => s.toasts);
  return (
    <div className="pointer-events-none fixed bottom-4 left-1/2 z-[60] flex -translate-x-1/2 flex-col items-center gap-2">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <ToastItem key={t.id} toast={t} />
        ))}
      </AnimatePresence>
    </div>
  );
}
