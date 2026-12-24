import { hasProblems, practiceKind } from "../../shared/practice.ts";
import type { Lesson, Progress, Step } from "../../shared/types.ts";

function stepLabel(lesson: Lesson, step: Step | undefined): string {
  if (!step) return "Not started";
  if (step.kind === "lesson_question") return `Lesson question ${step.number} of 2`;
  if (step.kind === "summary") return "Wrapping up";
  if (step.kind === "done") return "Finished";
  const kind = practiceKind(lesson.concepts.find((c) => c.id === step.conceptId) ?? { title: "" });
  const [question, finished] = {
    problem: ["Practice problem", "Problem finished"],
    build: ["Build task", "Task finished"],
    none: ["Exam question", "Question finished"],
  }[kind ?? "none"] as [string, string];
  const doing = { teaching: "Learning", concept_question: question, concept_done: finished }[step.kind];
  const n = lesson.concepts.findIndex((c) => c.id === step.conceptId) + 1;
  return `Concept ${n} of ${lesson.concepts.length} · ${doing}`;
}

/** One segment per concept, then one for each of the two lesson questions, if it has them. */
export function LessonProgress({ lesson, progress }: { lesson: Lesson; progress: Progress }) {
  const step = progress.lessons[lesson.id]?.step;
  const finished = step?.kind === "summary" || step?.kind === "done";
  const segments = [
    ...lesson.concepts.map((c) => progress.concepts[c.id]?.status ?? "not_started"),
    ...(hasProblems(lesson) ? [] : [1, 2]).map((n) => {
      if (finished) return "taught";
      if (step?.kind !== "lesson_question") return "not_started";
      return n < step.number ? "taught" : n === step.number ? "in_progress" : "not_started";
    }),
  ];
  return (
    <div className="lesson-progress">
      <div className="segments" aria-hidden="true">
        {segments.map((s, i) => (
          <i key={i} className={s} />
        ))}
      </div>
      <span>{stepLabel(lesson, step)}</span>
    </div>
  );
}
