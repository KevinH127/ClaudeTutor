import { stepKey } from "../../shared/lesson.ts";
import type { Lesson, LessonRecord, TurnInput } from "../../shared/types.ts";

type Props = {
  lesson: Lesson;
  lessonNumber: number;
  record: LessonRecord;
  /** The earlier concept being reread, if any. */
  looking: string | null;
  running: boolean;
  onSend: (input: TurnInput) => void;
  /** Closes the bar and shows the latest message. */
  onClose: () => void;
};

/** Shown while the student is back at an earlier concept. */
export function LookBack({ lesson, lessonNumber, record, looking, running, onSend, onClose }: Props) {
  const { review, step } = record;
  const conceptId = looking ?? review?.conceptId;
  if (!conceptId) return null;
  const number = (id: string) => `${lessonNumber}.${lesson.concepts.findIndex((c) => c.id === id) + 1}`;
  const at = stepKey(record);
  const again = review?.conceptId === conceptId;
  // An open question should be answered or skipped first, not swapped for another.
  const answering = again && review.kind === "concept_question";
  const place = "conceptId" in step && step.conceptId !== conceptId ? number(step.conceptId) : "the lesson";
  return (
    <div className="look-back" role="region" aria-label="Earlier concept">
      <span>{again ? `Going over ${number(conceptId)} again` : `Looking back at ${number(conceptId)}`}</span>
      <div>
        {!answering && (
          <>
            <button disabled={running} onClick={() => onSend({ action: "review", conceptId, how: "explain", at })}>
              Explain it again
            </button>
            <button disabled={running} onClick={() => onSend({ action: "review", conceptId, how: "question", at })}>
              New question
            </button>
          </>
        )}
        <button
          className="primary"
          disabled={running && review !== undefined}
          onClick={() => (review ? onSend({ action: "back", at }) : onClose())}
        >
          Back to {place}
        </button>
      </div>
    </div>
  );
}
