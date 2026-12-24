import { useRef, useState } from "react";
import { currentStep, stepKey } from "../../shared/lesson.ts";
import { hasProblems, practiceKind } from "../../shared/practice.ts";
import type { Plan, Progress, TurnInput } from "../../shared/types.ts";

const MAX_PHOTOS = 5;

type Props = {
  plan: Plan;
  progress: Progress;
  lessonId: string;
  running: boolean;
  /** Rereading an earlier concept, so the lesson's own button is put away. */
  looking?: boolean;
  /** The last message never got a reply. */
  unanswered: boolean;
  /** Resolves to false if the message never reached the app. */
  onSend: (input: TurnInput) => Promise<boolean>;
  onOpenLesson: (id: string) => void;
  onUpload: (photo: File) => Promise<string>;
  photoUrl: (name: string) => string;
};

function stepButton({
  plan,
  progress,
  lessonId,
  unanswered,
  looking,
}: Props): { label: string; input: TurnInput } | null {
  const lesson = plan.lessons.find((l) => l.id === lessonId)!;
  const record = progress.lessons[lessonId];
  const resume = { label: "Continue", input: { action: "retry" as const } };
  if (!record) return { label: "Start lesson", input: { action: "start" } };
  if (looking) return null;
  const step = currentStep(record);
  const at = stepKey(record);
  if (unanswered) return resume;
  switch (step.kind) {
    case "teaching":
      if (step.pending) return { label: "Teach this concept", input: { action: "retry" } };
      if (record.review) return null; // The bar has its own button for this.
      return { label: "I'm ready for the question", input: { action: "advance", at } };
    case "concept_question":
    case "lesson_question": {
      const concept = "conceptId" in step && lesson.concepts.find((c) => c.id === step.conceptId);
      const kind = concept ? practiceKind(concept) : null;
      const what = kind === "build" ? "task" : (kind ?? "question");
      return step.question === null ? resume : { label: `Skip ${what}`, input: { action: "skip", at } };
    }
    case "concept_done": {
      if (record.review) return null;
      const next = lesson.concepts.find((c) =>
        ["not_started", "in_progress"].includes(progress.concepts[c.id]?.status ?? "not_started"),
      );
      const kind = next && practiceKind(next);
      const label = next
        ? `Next ${kind === "build" ? "task" : (kind ?? "concept")}`
        : hasProblems(lesson)
          ? "Finish lesson"
          : "Lesson questions";
      return { label, input: { action: "advance", at } };
    }
    case "summary":
      return resume;
    case "done":
      return null;
  }
}

export function Controls(props: Props) {
  const { plan, progress, lessonId, running, onSend, onOpenLesson, onUpload, photoUrl } = props;
  const [text, setText] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const button = stepButton(props);
  const started = progress.lessons[lessonId] !== undefined;
  const done = progress.lessons[lessonId]?.step.kind === "done";
  const next = plan.lessons.find((l) => l.id !== lessonId && progress.lessons[l.id]?.step.kind !== "done");

  const ready = !running && !uploading && (text.trim() !== "" || photos.length > 0);
  const send = async () => {
    if (!ready) return;
    setText("");
    setPhotos([]);
    const sent = await onSend(photos.length ? { text: text.trim(), images: photos } : { text: text.trim() });
    if (sent) return;
    setText(text);
    setPhotos(photos);
  };
  const add = async (files: File[]) => {
    setProblem(null);
    setUploading(true);
    try {
      const room = MAX_PHOTOS - photos.length;
      for (const file of files.slice(0, room)) {
        const name = await onUpload(file);
        setPhotos((p) => [...p, name]);
      }
      if (files.length > room) setProblem("Only five photos fit in one message. Send the rest in the next one.");
    } catch (e) {
      setProblem((e as Error).message);
    }
    setUploading(false);
  };

  return (
    <div
      className="controls"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        if (started && !running && e.dataTransfer.files.length) void add([...e.dataTransfer.files]);
      }}
    >
      {photos.length > 0 && (
        <div className="attached">
          {photos.map((name) => (
            <span key={name}>
              <img alt="Photo to send" src={photoUrl(name)} />
              <button aria-label="Remove photo" onClick={() => setPhotos((p) => p.filter((x) => x !== name))}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      {problem && <p className="problem">{problem}</p>}
      {started && (
        <textarea
          aria-label="Message"
          placeholder="Ask a question, or type, paste or drop in your answer"
          rows={3}
          value={text}
          disabled={running}
          onChange={(e) => setText(e.target.value)}
          onPaste={(e) => {
            const files = [...e.clipboardData.files];
            if (!files.length) return;
            e.preventDefault();
            void add(files);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void send();
          }}
        />
      )}
      <div className="buttons">
        {started && (
          <>
            <input
              ref={picker}
              type="file"
              accept="image/*,.heic"
              multiple
              hidden
              aria-label="Add photo"
              onChange={(e) => {
                void add([...(e.target.files ?? [])]);
                e.target.value = "";
              }}
            />
            <button className="add-photo" disabled={running || uploading} onClick={() => picker.current!.click()}>
              {uploading ? "Adding…" : "Attach photo"}
            </button>
          </>
        )}
        {button && (
          <button className={started ? "" : "primary"} disabled={running} onClick={() => onSend(button.input)}>
            {button.label}
          </button>
        )}
        {done && next && <button onClick={() => onOpenLesson(next.id)}>Next lesson</button>}
        {started && (
          <button className="primary" disabled={!ready} onClick={send}>
            Send
          </button>
        )}
      </div>
    </div>
  );
}
