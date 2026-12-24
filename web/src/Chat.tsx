import { memo, useEffect, useRef, type ReactElement } from "react";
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
  <div className="teacher">
    <Markdown
      remarkPlugins={[[remarkGfm, { singleTilde: false }], remarkMath]}
      rehypePlugins={[rehypeKatex]}
      components={drafting ? inProgress : finished}
    >
      {centerMath(text)}
    </Markdown>
  </div>
));

/** `streaming` is the reply being written now, or null when there is none. */
export function Chat({
  messages,
  streaming,
  photoUrl,
}: {
  messages: ChatMessage[];
  streaming: string | null;
  photoUrl: (name: string) => string;
}) {
  const box = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);

  useEffect(() => {
    if (atBottom.current && box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [messages, streaming]);

  return (
    <div
      className="chat"
      ref={box}
      onScroll={({ currentTarget: b }) => {
        atBottom.current = b.scrollHeight - b.scrollTop - b.clientHeight < 60;
      }}
    >
      {messages.map((m, i) =>
        m.role === "teacher" ? (
          <TeacherText key={i} text={m.text} />
        ) : (
          <div key={i} className="student">
            {m.images?.map((name) => (
              <a key={name} href={photoUrl(name)} target="_blank">
                <img alt="Your photo" src={photoUrl(name)} />
              </a>
            ))}
            {m.text}
          </div>
        ),
      )}
      {streaming !== null && (
        <>
          {streaming && <TeacherText text={streaming} drafting />}
          <div className="thinking" role="status">
            Claude is {streaming ? "writing" : "thinking"}…
          </div>
        </>
      )}
    </div>
  );
}
