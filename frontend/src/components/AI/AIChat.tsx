import { useState, useRef, useEffect, useCallback } from "react";
import { useStore } from "../../stores/useStore";
import { Send, X, Bot } from "lucide-react";

export default function AIChat() {
  const { aiChatOpen, setAiChatOpen, aiChatMessages, setAiChatMessages } = useStore();
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const dragRef = useRef<{ dragging: boolean; startX: number; startY: number; origX: number; origY: number }>({ dragging: false, startX: 0, startY: 0, origX: 0, origY: 0 });
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [aiChatMessages]);

  const onMouseDown = useCallback((e: React.MouseEvent) => {
    const d = dragRef.current;
    d.dragging = true;
    d.startX = e.clientX;
    d.startY = e.clientY;
    d.origX = pos?.x ?? (window.innerWidth - 380 - 320);
    d.origY = pos?.y ?? (window.innerHeight - 400 - 160);
    setPos({ x: d.origX, y: d.origY });
  }, [pos]);

  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d.dragging) return;
      setPos({ x: d.origX + e.clientX - d.startX, y: d.origY + e.clientY - d.startY });
    };
    const onUp = () => { dragRef.current.dragging = false; };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const sendMessage = async () => {
    if (!input.trim() || loading) return;
    const userMsg = input.trim();
    setInput("");
    const userMessage = { role: "user", content: userMsg };
    setAiChatMessages([...aiChatMessages, userMessage]);
    setLoading(true);

    try {
      const resp = await fetch("/api/ai/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: userMsg + " Be very concise — 1-2 sentences. Plain text only." }),
      });
      const data = await resp.json();
      setAiChatMessages([...aiChatMessages, userMessage, { role: "assistant", content: data.reply }]);
    } catch {
      setAiChatMessages([...aiChatMessages, userMessage, { role: "assistant", content: "Error: could not reach AI assistant. Ensure your local AI provider is running and the endpoint URL is correct." }]);
    }
    setLoading(false);
  };

  if (!aiChatOpen) return null;

  return (
    <div
      className="fixed w-[380px] h-[400px] bg-white border border-neutral-200 rounded-lg shadow-xl flex flex-col z-50"
      style={pos ? { left: pos.x, top: pos.y } : { bottom: "160px", right: "320px" }}
    >
      {/* Header */}
      <div
        className="flex items-center justify-between px-4 py-2.5 border-b border-neutral-100 cursor-grab select-none"
        onMouseDown={onMouseDown}
      >
        <div className="flex items-center gap-2">
          <Bot className="w-4 h-4 text-neutral-600" />
          <span className="text-xs font-medium text-neutral-800">AI Overseer</span>
          <span className="text-[9px] font-mono text-neutral-400">Local AI</span>
        </div>
        <button onClick={() => setAiChatOpen(false)} className="text-neutral-400 hover:text-neutral-600">
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-3 space-y-3">
        {aiChatMessages.length === 0 && (
          <div className="text-center text-xs text-neutral-400 font-mono py-8">
            Ask about fleet status, routing, or anomalies...
          </div>
        )}
        {aiChatMessages.map((msg, i) => (
          <div key={i} className={`text-xs leading-relaxed ${msg.role === "user" ? "text-right" : ""}`}>
            <div className={`inline-block px-3 py-2 rounded-lg max-w-[90%] text-left ${
              msg.role === "user"
                ? "bg-black text-white"
                : "bg-neutral-100 text-neutral-700"
            }`}>
              {msg.content}
            </div>
          </div>
        ))}
        {loading && (
          <div className="text-xs text-neutral-400 font-mono">Thinking...</div>
        )}
      </div>

      {/* Input */}
      <div className="px-3 py-2 border-t border-neutral-100 flex gap-2">
        <input
          type="text"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && sendMessage()}
          placeholder="Ask the AI assistant..."
          className="flex-1 px-3 py-1.5 text-xs bg-neutral-50 border border-neutral-200 rounded-md focus:outline-none focus:ring-1 focus:ring-neutral-300 font-mono"
        />
        <button
          onClick={sendMessage}
          disabled={loading || !input.trim()}
          className="p-1.5 bg-black text-white rounded-md disabled:opacity-30 hover:bg-neutral-800 transition-colors"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
