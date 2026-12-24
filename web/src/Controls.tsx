import { useState } from "react";
import type { Plan, Progress, TurnInput } from "../../shared/types.ts";

type Props = {
  plan: Plan;
  progress: Progress;
  lessonId: string;
  running: boolean;
  /** The last message never got a reply. */
  unanswered: boolean;
  onSend: (input: TurnInput) => void;
  onOpenLesson: (id: string) => void;
};

function stepButton({ plan, progress, lessonId, unanswered }: Props): { label: string; input: TurnInput } | null {
  const lesson = plan.lessons.find((l) => l.id === lessonId)!;
  const step = progress.lessons[lessonId]?.step;
  const resume = { label: "Continue", input: { action: "retry" as const } };
  if (!step) return { label: "Start lesson", input: { action: "start" } };
  if (unanswered) return resume;
  switch (step.kind) {
    case "teaching":
      return { label: "I'm ready for the question", input: { action: "advance" } };
    case "concept_question":
    case "lesson_question":
      return step.question === null ? resume : { label: "Skip question", input: { action: "skip" } };
    case "concept_done": {
      const more = lesson.concepts.some((c) =>
        ["not_started", "in_progress"].includes(progress.concepts[c.id]?.status ?? "not_started"),
      );
      return { label: more ? "Next concept" : "Lesson questions", input: { action: "advance" } };
    }
    case "summary":
      return resume;
    case "done":
      return null;
  }
}

export function Controls(props: Props) {
  const { plan, progress, lessonId, running, onSend, onOpenLesson } = props;
  const [text, setText] = useState("");
  const button = stepButton(props);
  const started = progress.lessons[lessonId] !== undefined;
  const done = progress.lessons[lessonId]?.step.kind === "done";
  const next = plan.lessons.find((l) => l.id !== lessonId && progress.lessons[l.id]?.step.kind !== "done");

  const send = () => {
    if (!text.trim() || running) return;
    onSend({ text: text.trim() });
    setText("");
  };

  return (
    <div className="controls">
      {started && (
        <textarea
          aria-label="Message"
          placeholder="Ask a question or type your answer"
          rows={3}
          value={text}
          disabled={running}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            send();
          }}
        />
      )}
      <div className="buttons">
        {button && (
          <button className={started ? "" : "primary"} disabled={running} onClick={() => onSend(button.input)}>
            {button.label}
          </button>
        )}
        {done && next && <button onClick={() => onOpenLesson(next.id)}>Next lesson</button>}
        {started && (
          <button className="primary" disabled={running || !text.trim()} onClick={send}>
            Send
          </button>
        )}
      </div>
    </div>
  );
}
