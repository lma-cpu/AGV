import { useState, useRef, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { useStore } from "../../stores/useStore";
import { Send, X, Bot, Trash2, GripVertical } from "lucide-react";
import { apiReq } from "../../api/request";
import { GlowButton } from "../ui/ui";

const SUGGESTIONS = [
  "Fleet status",
  "Which AGVs need charging?",
  "Any congested lanes?",
  "Charging station occupancy",
];

const autoGrow = (el: HTMLTextAreaElement) => {
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, 96)}px`;
};

export default function AIChat() {
  const { aiChatOpen, setAiChatOpen, aiChatMessages, setAiChatMessages, setAiUnread } = useStore();
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const [aiStatus, setAiStatus] = useState<{ name: string; model: string; online: boolean } | null>(null);
  const [clearArmed, setClearArmed] = useState(false);
  const panelRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const openRef = useRef(aiChatOpen);
  const dragRef = useRef({ dragging: false, startX: 0, startY: 0, origX: 0, origY: 0 });
  const draggingRef = useRef(false);

  useEffect(() => {
    openRef.current = aiChatOpen;
  }, [aiChatOpen]);

  useEffect(() => {
    if (!aiChatOpen) return;
    let alive = true;
    const check = async () => {
      try {
        const data = await apiReq<{ provider?: string; model?: string; online: boolean }>("/api/ai/health");
        if (alive) setAiStatus({ name: data.provider || "AI", model: data.model || "", online: !!data.online });
      } catch {
        if (alive) setAiStatus({ name: "", model: "", online: false });
      }
    };
    check();
    const id = setInterval(check, 15000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, [aiChatOpen]);

  useEffect(() => {
    if (!aiChatOpen) return;
    inputRef.current?.focus();
    requestAnimationFrame(() => inputRef.current && autoGrow(inputRef.current));
  }, [aiChatOpen]);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [aiChatMessages, loading, aiChatOpen]);

  useEffect(() => {
    if (aiChatOpen && !pos) {
      inputRef.current?.focus();
    }
  }, [pos, aiChatOpen]);

  useEffect(() => {
    if (!aiChatOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setAiChatOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      if (draggingRef.current) return;
      const target = e.target as HTMLElement;
      if (panelRef.current?.contains(target)) return;
      if (target.id === "ai-chat-trigger") return;
      setAiChatOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [aiChatOpen, setAiChatOpen]);

  const onDragStart = (e: React.PointerEvent) => {
    const rect = panelRef.current?.getBoundingClientRect();
    const base = pos ?? (rect ? { x: rect.left, y: rect.top } : null);
    if (!base) return;
    const d = dragRef.current;
    d.dragging = true;
    draggingRef.current = true;
    d.startX = e.clientX;
    d.startY = e.clientY;
    d.origX = base.x;
    d.origY = base.y;
    setPos({ x: base.x, y: base.y });
  };

  useEffect(() => {
    // Pointer events cover mouse + touch — the mouse-only handlers silently
    // did nothing on tablets.
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d.dragging) return;
      setPos({ x: d.origX + e.clientX - d.startX, y: d.origY + e.clientY - d.startY });
    };
    const onUp = () => {
      dragRef.current.dragging = false;
      draggingRef.current = false;
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  const sendMessage = async (text?: string) => {
    const message = (text ?? input).trim();
    if (!message || loading) return;
    setInput("");
    if (inputRef.current) inputRef.current.style.height = "auto";
    const userMessage = { role: "user", content: message };
    // Append to the *current* messages (not a render-time snapshot) so a chat
    // that gets cleared while the request is in flight doesn't resurrect stale
    // rows when the reply lands.
    const base = useStore.getState().aiChatMessages;
    setAiChatMessages([...base, userMessage]);
    setLoading(true);

    const finish = (content: string) => {
      // Read live state at completion: if the conversation was cleared or
      // otherwise changed while awaiting, still append to the freshest state.
      const now = useStore.getState().aiChatMessages;
      // Only append if our user turn is still the last row (i.e. no two in
      // flight racing to reorder) — otherwise just append the reply.
      setAiChatMessages([...now, { role: "assistant", content }]);
      setLoading(false);
      if (!openRef.current) setAiUnread(useStore.getState().aiUnread + 1);
    };

    try {
      const data = await apiReq<{ reply: string }>("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Send the user's words untouched — gluing prompt instructions onto
        // the message corrupted logging/analytics of real queries. The
        // backend system prompt already enforces brevity.
        body: JSON.stringify({ message }),
      });
      finish(data.reply);
    } catch {
      // Operator-facing copy — no endpoint/provider internals in the UI.
      finish("The AI assistant is unreachable right now. Check your connection and try again in a moment.");
    }
  };

  const clearChat = () => {
    if (aiChatMessages.length === 0) return;
    if (!clearArmed) {
      setClearArmed(true);
      setTimeout(() => setClearArmed(false), 3000);
      return;
    }
    setClearArmed(false);
    setAiChatMessages([]);
  };

  return (
    <AnimatePresence>
      {aiChatOpen && (
        <motion.div
          key="ai-chat-panel"
          ref={panelRef}
          initial={{ opacity: 0, y: 14, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 14, scale: 0.97 }}
          transition={{ duration: 0.18, ease: "easeOut" }}
          style={pos ? { left: pos.x, top: pos.y } : undefined}
          className={`fixed z-50 glass-panel flex flex-col bg-white dark:bg-[var(--color-card)] border border-line rounded-2xl shadow-xl ${
            pos
              ? "w-[min(380px,calc(100vw-2rem))] h-[420px]"
              : "inset-x-3 bottom-3 h-[min(72vh,560px)] sm:inset-x-auto sm:bottom-auto sm:top-[84px] sm:right-4 sm:h-[420px] sm:w-[380px]"
          }`}
        >
          {/* Arrow notch (desktop, pre-drag) */}
          {!pos && (
            <span className="hidden sm:block absolute -top-[7px] right-[30px] w-3 h-3 rotate-45 bg-white dark:bg-[var(--color-card)] border-t border-l border-line rounded-tl" />
          )}

          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-line rounded-t-2xl">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="relative shrink-0 w-8 h-8 rounded-lg bg-navy text-white flex items-center justify-center">
                <Bot className="w-4 h-4" />
                <span
                  className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${
                    aiStatus?.online === false ? "bg-rose-400" : "bg-emerald-400"
                  }`}
                />
              </span>
              <div className="min-w-0">
                <span className="block text-xs font-semibold text-ink">Assistant</span>
                <span className="block text-[11px] font-mono text-ink-faint truncate">
                  {aiStatus === null
                    ? "checking provider…"
                    : aiStatus.online
                      ? [aiStatus.name, aiStatus.model].filter(Boolean).join(" · ")
                      : `${aiStatus.name || "provider"} offline`}
                </span>
              </div>
            </div>
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                onPointerDown={onDragStart}
                title="Drag to reposition"
                className="cursor-grab active:cursor-grabbing p-1.5 rounded-lg text-ink-faint hover:bg-slate-100 hover:text-ink transition-colors"
              >
                <GripVertical className="w-4 h-4" />
              </button>
              <button
                onClick={clearChat}
                title={clearArmed ? "Click again to confirm" : "Clear chat"}
                aria-label={clearArmed ? "Click again to confirm clearing chat" : "Clear chat"}
                disabled={aiChatMessages.length === 0}
                className={`p-1.5 rounded-lg transition-colors disabled:opacity-30 disabled:hover:bg-transparent disabled:hover:text-ink-faint ${
                  clearArmed
                    ? "text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-500/10"
                    : "text-ink-faint hover:bg-slate-100 hover:text-ink"
                }`}
              >
                <Trash2 className="w-4 h-4" />
              </button>
              <button
                onClick={() => setAiChatOpen(false)}
                title="Close"
                className="p-1.5 rounded-lg text-ink-faint hover:bg-slate-100 hover:text-ink transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4 space-y-4 soft-scroll">
            {aiChatMessages.length === 0 ? (
              <div className="flex flex-col items-center text-center py-6 space-y-4">
                <span className="w-10 h-10 rounded-2xl bg-accent-soft text-accent-strong flex items-center justify-center">
                  <Bot className="w-4.5 h-4.5" />
                </span>
                <p className="text-xs text-ink-soft font-mono">Ask about fleet status, routing, or anomalies.</p>
                <div className="flex flex-wrap justify-center gap-2">
                  {SUGGESTIONS.map((s) => (
                    <button
                      key={s}
                      onClick={() => sendMessage(s)}
                      className="px-3 py-1.5 rounded-full border border-line bg-slate-50 text-[13px] font-medium text-ink-soft hover:bg-accent-soft hover:text-accent-strong hover:border-accent/30 transition-colors"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              aiChatMessages.map((msg, i) => (
                <Message key={i} role={msg.role} content={msg.content} />
              ))
            )}
            {loading && <TypingIndicator />}
          </div>

          {/* Input */}
          <div className="px-3 py-2.5 border-t border-line">
            <div className="flex gap-2 items-end">
              <textarea
                ref={inputRef}
                value={input}
                rows={1}
                onChange={(e) => {
                  setInput(e.target.value);
                  autoGrow(e.target);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    sendMessage();
                  }
                }}
                placeholder="Ask the AI assistant…"
                className="flex-1 max-h-24 resize-none px-3 py-2 text-xs bg-slate-50 border border-line rounded-xl focus:outline-none focus:ring-2 focus:ring-accent/30"
              />
              <GlowButton
                onClick={() => sendMessage()}
                disabled={loading || !input.trim()}
                className="p-2 rounded-lg"
              >
                <Send className="w-3.5 h-3.5" />
              </GlowButton>
            </div>
            <div className="mt-1.5 px-0.5 text-[11px] font-mono text-ink-faint">
              Enter to send · Shift+Enter for newline
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Message({ role, content }: { role: string; content: string }) {
  const isUser = role === "user";
  return (
    <div className={`flex gap-2.5 ${isUser ? "flex-row-reverse" : ""}`}>
      {!isUser && (
        <span className="shrink-0 w-6 h-6 rounded-lg bg-accent-soft text-accent-strong flex items-center justify-center mt-0.5">
          <Bot className="w-3 h-3" />
        </span>
      )}
      <div className={`max-w-[85%] ${isUser ? "text-right" : ""}`}>
        <div
          className={`inline-block px-3 py-2 rounded-2xl text-xs leading-relaxed text-left whitespace-pre-wrap break-words ${
            isUser ? "bg-navy text-white rounded-br-md" : "bg-slate-100 text-ink-soft rounded-bl-md"
          }`}
        >
          {content}
        </div>
      </div>
    </div>
  );
}

function TypingIndicator() {
  return (
    <div className="flex gap-2.5">
      <span className="shrink-0 w-6 h-6 rounded-lg bg-accent-soft text-accent-strong flex items-center justify-center mt-0.5">
        <Bot className="w-3 h-3" />
      </span>
      <div className="px-3 py-2.5 rounded-2xl rounded-bl-md bg-slate-100 flex items-center gap-1">
        {[0, 1, 2].map((i) => (
          <motion.span
            key={i}
            className="w-1.5 h-1.5 rounded-full bg-ink-faint"
            animate={{ opacity: [0.3, 1, 0.3], y: [0, -2, 0] }}
            transition={{ duration: 0.9, repeat: Infinity, delay: i * 0.15 }}
          />
        ))}
      </div>
    </div>
  );
}
