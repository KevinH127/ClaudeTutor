import { memo, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import type { ChatMessage } from "../../shared/types.ts";
import { Diagram } from "./Diagram.tsx";

/** Puts $$...$$ that stands alone on separate lines, which is what centers it. */
const centerMath = (text: string) =>
  text.replace(/^([ \t]*)\$\$([^$]+?)\$\$([.,]?)[ \t]*$/gm, (_all, indent: string, math: string, end: string) =>
    ["", "$$", ...(math.trim() + end).split("\n"), "$$", ""].map((l) => indent + l).join("\n"),
  );

const drawings = (drafting: boolean): Components => ({
  pre({ children, node: _node, ...props }) {
    const { className, children: source } = (children as ReactElement<{ className?: string; children?: string }>).props;
    const kind = /language-(dot|svg)\b/.exec(className ?? "")?.[1] as "dot" | "svg" | undefined;
    if (!kind) return <pre {...props}>{children}</pre>;
    return <Diagram kind={kind} source={String(source).trim()} drafting={drafting} />;
  },
});
const finished = drawings(false);
const inProgress = drawings(true);

const TeacherText = memo(({ text, drafting = false }: { text: string; drafting?: boolean }) => (
  <div className="text">
    <Markdown
      remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={drafting ? inProgress : finished}
    >
      {centerMath(text)}
    </Markdown>
  </div>
));

const plain = (text: string) => text.replace(/\s+/g, " ").trim();

function Block({ who, at, className, children }: { who: string; at?: string; className: string; children: ReactNode }) {
  const time = at ? new Date(at) : null;
  return (
    <article className={`message ${className}`} aria-label={who}>
      <div className="message-top">
        <strong>{who}</strong>
        {time && !Number.isNaN(time.getTime()) && (
          <time dateTime={at}>{time.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</time>
        )}
      </div>
      {children}
    </article>
  );
}

type Props = {
  messages: ChatMessage[];
  /** Exam questions asked in this lesson, so the messages asking them stand out. */
  questions?: string[];
  /** The reply being written now, or null when there is none. */
  streaming: string | null;
  photoUrl: (name: string) => string;
};

export function Chat({ messages, questions = [], streaming, photoUrl }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [behind, setBehind] = useState(false);
  const asks = (text: string) => questions.some((q) => plain(text).includes(plain(q)));
  const look = (text: string) =>
    asks(text) ? { who: "Exam question", className: "teacher asks" } : { who: "Tutor", className: "teacher" };

  const measure = () => {
    const b = box.current!;
    setBehind(b.scrollHeight - b.scrollTop - b.clientHeight > 80);
  };
  const busy = streaming !== null;
  useEffect(() => {
    if (busy) following.current = true;
  }, [busy]);
  // Follows new messages, but stops at the top of a long one so it can be read from its start.
  useEffect(() => {
    const b = box.current!;
    const last = b.querySelector<HTMLElement>(".message:last-of-type");
    if (following.current && last) b.scrollTop = Math.min(b.scrollHeight - b.clientHeight, last.offsetTop - 12);
    measure();
  }, [messages, streaming]);

  return (
    <div className="chat-area">
      <div
        className="chat"
        ref={box}
        // Scrolling by hand stops the following until the next message is sent.
        onWheel={() => (following.current = false)}
        onTouchMove={() => (following.current = false)}
        onScroll={measure}
      >
        {messages.map((m, i) =>
          m.role === "teacher" ? (
            <Block key={i} at={m.at} {...look(m.text)}>
              <TeacherText text={m.text} />
            </Block>
          ) : (
            <Block key={i} who="You" at={m.at} className="student">
              {m.images?.map((name) => (
                <a key={name} href={photoUrl(name)} target="_blank">
                  <img alt="Your photo" src={photoUrl(name)} />
                </a>
              ))}
              {m.text && <p>{m.text}</p>}
            </Block>
          ),
        )}
        {streaming && (
          <Block {...look(streaming)}>
            <TeacherText text={streaming} drafting />
          </Block>
        )}
        {streaming !== null && (
          <div className="thinking" role="status">
            Claude is {streaming ? "writing" : "thinking"}…
          </div>
        )}
      </div>
      {behind && (
        <button className="latest" aria-label="Go to the latest message" title="Go to the latest message" onClick={() => box.current!.scrollTo({ top: box.current!.scrollHeight, behavior: "smooth" })}>
          ↓
        </button>
      )}
    </div>
  );
}
