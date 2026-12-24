import type { ConceptStatus, Lesson, Plan, Progress, QuestionResult, Step } from "../../shared/types.ts";

export type LessonEvent =
  | { type: "start" }
  /** A reply explaining the concept has finished. */
  | { type: "explained"; conceptId: string }
  /** Ready for the question, or on to the next concept. */
  | { type: "advance" }
  | { type: "question_asked"; question: string; conceptIds: string[] }
  | { type: "answer_recorded"; correct: boolean; note: string; flag: string[] }
  | { type: "skip" }
  | { type: "summary_saved"; summary: string };
export type Applied = { ok: true; progress: Progress } | { ok: false; reason: string };

function setStatus(p: Progress, ids: string[], status: ConceptStatus, date: string | null) {
  for (const id of ids) p.concepts[id] = { status, date };
}

function untaught(lesson: Lesson, p: Progress) {
  return lesson.concepts.find((c) => {
    const status = p.concepts[c.id]?.status ?? "not_started";
    return status === "not_started" || status === "in_progress";
  });
}

/** Teaches the next untaught concept, or moves to the lesson questions if there is none. */
function nextStep(lesson: Lesson, p: Progress, date: string | null): Step {
  const concept = untaught(lesson, p);
  if (!concept) return { kind: "lesson_question", number: 1, question: null, conceptIds: [] };
  setStatus(p, [concept.id], "in_progress", date);
  return { kind: "teaching", conceptId: concept.id, pending: true };
}

export function applyEvent(plan: Plan, progress: Progress, lessonId: string, e: LessonEvent, today: string): Applied {
  const refuse = (reason: string): Applied => ({ ok: false, reason });
  const lesson = plan.lessons.find((l) => l.id === lessonId);
  if (!lesson) return refuse("That lesson isn't in the plan.");

  const p = structuredClone(progress);
  const record = p.lessons[lessonId];

  if (e.type === "start") {
    p.currentLessonId = lessonId;
    if (!record) {
      const recap = plan.lessons
        .flatMap((l) => l.concepts.map((c) => c.id))
        .filter((id) => p.concepts[id]?.status === "needs_review");
      p.lessons[lessonId] = { step: nextStep(lesson, p, today), recap, sessionId: null, summary: null };
    }
    return { ok: true, progress: p };
  }
  if (!record) return refuse("This lesson hasn't started yet.");

  const step = record.step;
  const inLesson = (ids: string[]) => ids.every((id) => lesson.concepts.some((c) => c.id === id));

  switch (e.type) {
    case "explained":
      if (step.kind === "teaching" && step.conceptId === e.conceptId)
        record.step = { kind: "teaching", conceptId: step.conceptId };
      break;

    case "advance":
      if (step.kind === "teaching") {
        if (step.pending) return refuse("This concept hasn't been explained yet.");
        setStatus(p, record.recap, "taught", today);
        record.recap = [];
        record.step = { kind: "concept_question", conceptId: step.conceptId, question: null };
      } else if (step.kind === "concept_done") {
        record.step = nextStep(lesson, p, today);
      } else return refuse("The lesson can't move on from this step yet.");
      break;

    case "question_asked":
      if (step.kind !== "concept_question" && step.kind !== "lesson_question")
        return refuse("It isn't time for a question.");
      if (step.question !== null) return refuse("This question has already been asked.");
      if (!e.question.trim()) return refuse("The question is empty.");
      if (step.kind === "concept_question") record.step = { ...step, question: e.question };
      else {
        if (!e.conceptIds.length || !inLesson(e.conceptIds))
          return refuse("Name at least one concept, all from this lesson.");
        record.step = { ...step, question: e.question, conceptIds: e.conceptIds };
      }
      break;

    case "answer_recorded":
    case "skip": {
      if ((step.kind !== "concept_question" && step.kind !== "lesson_question") || step.question === null)
        return refuse("There is no question waiting for an answer.");
      const scope = step.kind === "concept_question" ? "concept" : "lesson";
      const conceptIds = step.kind === "concept_question" ? [step.conceptId] : step.conceptIds;
      const named = e.type === "answer_recorded" && scope === "lesson" ? e.flag : [];
      if (!inLesson(named)) return refuse("Only concepts from this lesson can be flagged.");

      const correct = e.type === "answer_recorded" && e.correct;
      const flagged = correct ? [] : named.length ? named : conceptIds;
      if (scope === "concept") setStatus(p, conceptIds, "taught", today);
      setStatus(p, flagged, "needs_review", today);

      const outcome: QuestionResult["outcome"] = e.type === "skip" ? "skipped" : correct ? "correct" : "incorrect";
      const note = e.type === "skip" ? "" : e.note;
      p.results.push({ lessonId, conceptIds, scope, question: step.question, outcome, note, flagged, date: today });

      if (step.kind === "concept_question") record.step = { kind: "concept_done", conceptId: step.conceptId };
      else if (step.number === 1)
        record.step = { kind: "lesson_question", number: 2, question: null, conceptIds: [] };
      else record.step = { kind: "summary" };
      break;
    }

    case "summary_saved":
      if (step.kind !== "summary") return refuse("The lesson isn't finished yet.");
      record.summary = e.summary;
      record.step = { kind: "done" };
      break;
  }
  return { ok: true, progress: p };
}

/** Fits saved progress to a changed plan, without losing any results. */
export function reconcile(plan: Plan, progress: Progress): Progress {
  const p = structuredClone(progress);
  const known = new Set(plan.lessons.flatMap((l) => l.concepts.map((c) => c.id)));

  for (const lesson of plan.lessons) {
    const record = p.lessons[lesson.id];
    if (!record) continue;
    record.recap = record.recap.filter((id) => known.has(id));
    const step = record.step;
    const has = (id: string) => lesson.concepts.some((c) => c.id === id);

    if ("conceptId" in step) {
      if (!has(step.conceptId)) record.step = nextStep(lesson, p, null);
    } else if (untaught(lesson, p)) {
      record.step = nextStep(lesson, p, null);
    } else if (step.kind === "lesson_question" && !step.conceptIds.every(has)) {
      record.step = { ...step, question: null, conceptIds: [] };
    }
  }
  if (!plan.lessons.some((l) => l.id === p.currentLessonId)) p.currentLessonId = null;
  return p;
}
