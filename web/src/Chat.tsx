import { Fragment, memo, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";
import Markdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { asksQuestion } from "../../shared/lesson.ts";
import type { ChatMessage } from "../../shared/types.ts";
import { Diagram } from "./Diagram.tsx";
import { Visual } from "./Visual.tsx";

/** Puts $$...$$ that stands alone on separate lines, which is what centers it. */
const centerMath = (text: string) =>
  text.replace(/^([ \t]*)\$\$([^$]+?)\$\$([.,]?)[ \t]*$/gm, (_all, indent: string, math: string, end: string) =>
    ["", "$$", ...(math.trim() + end).split("\n"), "$$", ""].map((l) => indent + l).join("\n"),
  );

const drawings = (drafting: boolean): Components => ({
  pre({ children, node: _node, ...props }) {
    const { className, children: source } = (children as ReactElement<{ className?: string; children?: string }>).props;
    const kind = /language-(dot|svg|visual)\b/.exec(className ?? "")?.[1] as "dot" | "svg" | "visual" | undefined;
    if (!kind) return <pre {...props}>{children}</pre>;
    if (kind === "visual") return <Visual source={String(source).trim()} drafting={drafting} />;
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
  /** The topic heading above each message and then the reply being written, where the topic changes. */
  headings?: (string | null)[];
  /** A message to go to. Goes back to the latest one when this becomes null. */
  jump?: { index: number; n: number } | null;
  /** The reply being written now, or null when there is none. */
  streaming: string | null;
  photoUrl?: (name: string) => string;
  /** Who the replies are from. */
  from?: string;
};

export function Chat({ messages, questions = [], headings = [], jump = null, streaming, photoUrl = String, from = "Tutor" }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const following = useRef(true);
  const [behind, setBehind] = useState(false);
  const asks = (text: string) => questions.some((q) => asksQuestion({ text }, q));
  const look = (text: string) =>
    asks(text) ? { who: "Exam question", className: "teacher asks" } : { who: from, className: "teacher" };

  /** Puts the top of a message, with its heading, at the top of the chat. */
  const goTo = (message: HTMLElement | undefined) => {
    if (!message) return;
    const before = message.previousElementSibling as HTMLElement | null;
    const top = before?.matches(".topic") ? before : message;
    box.current!.scrollTop = top.offsetTop - 12;
  };
  const heading = (i: number) => headings[i] && <h3 className="topic">{headings[i]}</h3>;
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
    if (following.current) goTo([...box.current!.querySelectorAll<HTMLElement>(".message")].at(-1));
    measure();
  }, [messages, streaming]);

  const jumped = useRef(false);
  useEffect(() => {
    if (!jump && !jumped.current) return;
    jumped.current = jump !== null;
    following.current = jump === null;
    const all = [...box.current!.querySelectorAll<HTMLElement>(".message")];
    goTo(jump ? all[jump.index] : all.at(-1));
    measure();
  }, [jump?.n, jump?.index]);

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
        {messages.map((m, i) => (
          <Fragment key={i}>
            {heading(i)}
            {m.role === "teacher" ? (
              <Block at={m.at} {...look(m.text)}>
                <TeacherText text={m.text} />
              </Block>
            ) : (
              <Block who="You" at={m.at} className="student">
                {m.images?.map((name) => (
                  <a key={name} href={photoUrl(name)} target="_blank">
                    <img alt="Your photo" src={photoUrl(name)} />
                  </a>
                ))}
                {m.text && <p>{m.text}</p>}
              </Block>
            )}
          </Fragment>
        ))}
        {streaming !== null && heading(messages.length)}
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
        <button
          className="latest"
          aria-label="Go to the latest message"
          title="Go to the latest message"
          onClick={() => box.current!.scrollTo({ top: box.current!.scrollHeight, behavior: "smooth" })}
        >
          ↓
        </button>
      )}
    </div>
  );
}
