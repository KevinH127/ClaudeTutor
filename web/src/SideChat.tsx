import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatMessage } from "../../shared/types.ts";
import { askSide, clearSideChat, getSideChat } from "./api.ts";
import { Chat } from "./Chat.tsx";

type Props = {
  slug: string;
  lessonId: string;
  /** Kept by the lesson, so a half-typed question survives closing this. */
  text: string;
  onText: (text: string) => void;
  onClose: () => void;
  /** Called when an answer has finished. */
  onReplied: () => void;
};

/** Questions on the side. Claude sees the lesson's chat here, but nothing goes back to the lesson. */
export function SideChat({ slug, lessonId, text, onText, onClose, onReplied }: Props) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const gone = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // An answer that was being written when this was last closed is waited for.
  const load = useCallback(async () => {
    try {
      const chat = await getSideChat(slug, lessonId);
      if (gone.current) return;
      setMessages(chat.messages);
      setStreaming(chat.running ? "" : null);
      setLoaded(true);
      if (chat.running) timer.current = setTimeout(load, 1500);
    } catch (e) {
      if (!gone.current) setProblem((e as Error).message);
    }
  }, [slug, lessonId]);
  useEffect(() => {
    gone.current = false;
    void load();
    return () => {
      gone.current = true;
      clearTimeout(timer.current);
    };
  }, [load]);

  const busy = streaming !== null || !loaded;
  const ask = async () => {
    const question = text.trim();
    if (!question || busy) return;
    const now = (role: ChatMessage["role"], said: string) => ({ role, text: said, at: new Date().toISOString() });
    setProblem(null);
    onText("");
    const asked = now("user", question);
    setMessages((m) => [...m, asked]);
    setStreaming("");
    let reply = "";
    let failed: string | null = null;
    try {
      await askSide(slug, lessonId, question, (e) => {
        if (e.type === "text") setStreaming((reply += e.delta));
        else if (e.type === "error") failed = e.message;
      });
    } catch (e) {
      failed = (e as Error).message;
    }
    onReplied();
    if (failed !== null) {
      setProblem(failed);
      setMessages((m) => m.filter((x) => x !== asked));
      onText(question);
    } else setMessages((m) => [...m, now("teacher", reply.trim())]);
    setStreaming(null);
  };
  const clear = async () => {
    if (!window.confirm("Clear this side chat? Your lesson isn't affected.")) return;
    setProblem(null);
    try {
      await clearSideChat(slug, lessonId);
      setMessages([]);
    } catch (e) {
      setProblem((e as Error).message);
    }
  };

  return (
    <aside className="side-chat" aria-label="Side chat">
      <div className="side-top">
        <strong>Side chat</strong>
        {messages.length > 0 && (
          <button disabled={busy} onClick={clear}>
            Clear
          </button>
        )}
        <button aria-label="Close side chat" title="Close side chat" onClick={onClose}>
          ×
        </button>
      </div>
      {loaded && !messages.length && !busy ? (
        <p className="side-empty">
          Ask anything about the lesson. Claude can see your lesson chat, but nothing here changes it or your progress.
        </p>
      ) : (
        <Chat messages={messages} streaming={streaming} from="Side chat" />
      )}
      <div className="controls">
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        <textarea
          aria-label="Side question"
          placeholder="Ask a side question"
          rows={2}
          autoFocus
          value={text}
          onChange={(e) => onText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void ask();
          }}
        />
        <div className="buttons">
          <button className="primary" disabled={busy || !text.trim()} onClick={ask}>
            Ask
          </button>
        </div>
      </div>
    </aside>
  );
}
