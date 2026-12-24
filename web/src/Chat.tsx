import { memo, useEffect, useRef } from "react";
import Markdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkMath from "remark-math";
import type { ChatMessage } from "../../shared/types.ts";

/** Puts $$...$$ that stands alone on separate lines, which is what centers it. */
const centerMath = (text: string) =>
  text.replace(/^([ \t]*)\$\$([^$]+?)\$\$([.,]?)[ \t]*$/gm, (_all, indent: string, math: string, end: string) =>
    ["", "$$", ...(math.trim() + end).split("\n"), "$$", ""].map((l) => indent + l).join("\n"),
  );

const TeacherText = memo(({ text }: { text: string }) => (
  <div className="teacher">
    <Markdown remarkPlugins={[remarkMath]} rehypePlugins={[rehypeKatex]}>
      {centerMath(text)}
    </Markdown>
  </div>
));

/** `streaming` is the reply being written now, or null when there is none. */
export function Chat({ messages, streaming }: { messages: ChatMessage[]; streaming: string | null }) {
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
            {m.text}
          </div>
        ),
      )}
      {streaming !== null && (
        <>
          {streaming && <TeacherText text={streaming} />}
          <div className="thinking" role="status">
            Claude is {streaming ? "writing" : "thinking"}…
          </div>
        </>
      )}
    </div>
  );
}
