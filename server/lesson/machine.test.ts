import { expect, test } from "vitest";
import type { Plan, Progress } from "../../shared/types.ts";
import { emptyProgress, samplePlan } from "../testing/fixtures.ts";
import { continueLessonId } from "../../shared/lesson.ts";
import { applyEvent, reconcile, type LessonEvent } from "./machine.ts";

const plan = samplePlan();
const today = "2026-12-23";
const start: LessonEvent = { type: "start" };
const next: LessonEvent = { type: "advance" };
const skip: LessonEvent = { type: "skip" };
const summary: LessonEvent = { type: "summary_saved", summary: "s" };
const right: LessonEvent = { type: "answer_recorded", correct: true, note: "", flag: [] };
const wrong: LessonEvent = { type: "answer_recorded", correct: false, note: "sign error", flag: [] };
const ask = (...conceptIds: string[]): LessonEvent => ({ type: "question_asked", question: "Q?", conceptIds });
const fullLesson = [start, next, ask("c1"), right, next, next, ask("c2"), right, next,
  ask("c1", "c2"), right, ask("c2"), right, summary];

function play(events: LessonEvent[], from: Progress = emptyProgress(), lesson = "l1", p: Plan = plan): Progress {
  return events.reduce((before, e) => {
    // A finished teaching reply comes before the student moves on.
    const step = before.lessons[lesson]?.step;
    const told = step?.kind === "teaching" && e.type === "advance"
      ? applyEvent(p, before, lesson, { type: "explained", conceptId: step.conceptId }, today)
      : null;
    const progress = told?.ok ? told.progress : before;
    const result = applyEvent(p, progress, lesson, e, today);
    if (!result.ok) throw new Error(`${e.type} refused: ${result.reason}`);
    return result.progress;
  }, from);
}
function refused(events: LessonEvent[], last: LessonEvent) {
  const before = play(events);
  const copy = structuredClone(before);
  expect(applyEvent(plan, before, "l1", last, today).ok).toBe(false);
  expect(before).toEqual(copy);
}

test("starting teaches the first concept", () => {
  const p = play([start]);
  expect(p.currentLessonId).toBe("l1");
  expect(p.lessons.l1!.step).toEqual({ kind: "teaching", conceptId: "c1", pending: true });
  expect(p.concepts.c1!.status).toBe("in_progress");
});

test("full lesson: one question per concept, then exactly two", () => {
  const p = play(fullLesson);
  expect(p.results.map((r) => r.scope)).toEqual(["concept", "concept", "lesson", "lesson"]);
  expect(p.lessons.l1!.step).toEqual({ kind: "done" });
  expect(p.lessons.l1!.summary).toBe("s");
  expect(p.concepts.c2).toEqual({ status: "taught", date: today });
});

test("a wrong answer flags the concept but doesn't block", () => {
  const p = play([start, next, ask("c1"), wrong, next]);
  expect(p.concepts.c1!.status).toBe("needs_review");
  expect(p.results[0]).toMatchObject({ outcome: "incorrect", note: "sign error", flagged: ["c1"] });
  expect(p.lessons.l1!.step).toEqual({ kind: "teaching", conceptId: "c2", pending: true });
});

test("skipping flags the concept", () => {
  const p = play([start, next, ask("c1"), skip]);
  expect(p.concepts.c1!.status).toBe("needs_review");
  expect(p.results[0]!.outcome).toBe("skipped");
  expect(p.lessons.l1!.step).toEqual({ kind: "concept_done", conceptId: "c1" });
});

const toLessonQuestions = fullLesson.slice(0, 9);

test("a wrong lesson answer flags the question's concepts when none are named", () => {
  const p = play([...toLessonQuestions, ask("c1", "c2"), wrong]);
  expect(p.concepts.c1!.status).toBe("needs_review");
  expect(p.concepts.c2!.status).toBe("needs_review");
  expect(p.lessons.l1!.step).toMatchObject({ kind: "lesson_question", number: 2, question: null });
});

test("a wrong lesson answer flags only the named concepts", () => {
  const p = play([...toLessonQuestions, ask("c1", "c2"), { ...wrong, flag: ["c2"] } as LessonEvent]);
  expect(p.concepts.c1!.status).toBe("taught");
  expect(p.concepts.c2!.status).toBe("needs_review");
});

test("skipping a lesson question flags its concepts and moves on", () => {
  const p = play([...toLessonQuestions, ask("c1"), right, ask("c2"), skip]);
  expect(p.concepts.c2!.status).toBe("needs_review");
  expect(p.lessons.l1!.step).toEqual({ kind: "summary" });
});

test("refuses events that don't fit the step, leaving progress unchanged", () => {
  refused([start], ask("c1"));
  refused([start, next], right);
  refused([start, next], skip);
  refused([start, next], next);
  refused([start, next, ask("c1")], ask("c1"));
  refused([start, next, ask("c1")], next);
  refused([start, next, ask("c1"), right], ask("c1"));
  refused([start], summary);
  refused(fullLesson, next);
  expect(applyEvent(plan, emptyProgress(), "l1", next, today).ok).toBe(false);
  expect(applyEvent(plan, emptyProgress(), "nope", start, today).ok).toBe(false);
});

test("refuses concepts outside the lesson", () => {
  refused(toLessonQuestions, ask("c3"));
  refused(toLessonQuestions, ask());
  refused([...toLessonQuestions, ask("c1")], { ...wrong, flag: ["c3"] } as LessonEvent);
});

test("flagged concepts are recapped next lesson, then count as taught", () => {
  const flagged = play([start, next, ask("c1"), wrong, ...fullLesson.slice(4)]);
  const l2 = play([start], flagged, "l2");
  expect(l2.lessons.l2!.recap).toEqual(["c1"]);
  expect(l2.concepts.c1!.status).toBe("needs_review");
  const after = play([next], l2, "l2");
  expect(after.lessons.l2!.recap).toEqual([]);
  expect(after.concepts.c1!.status).toBe("taught");
});

test("starting a lesson again keeps its place", () => {
  const p = play([start, next, ask("c1")]);
  const again = play([start], { ...p, currentLessonId: "l2" });
  expect(again).toEqual(p);
});

test("a new concept reopens a finished lesson and keeps results", () => {
  const done = play(fullLesson);
  const bigger = structuredClone(plan);
  bigger.lessons[0]!.concepts.push({ id: "c9", title: "New", goal: "g" });
  const p = reconcile(bigger, done);
  expect(p.lessons.l1!.step).toEqual({ kind: "teaching", conceptId: "c9", pending: true });
  expect(p.concepts.c9!.status).toBe("in_progress");
  expect(p.results).toHaveLength(4);
  const q = play([next, ask("c9"), right, next], p, "l1", bigger);
  expect(q.lessons.l1!.step).toMatchObject({ kind: "lesson_question", number: 1 });
});

test("removing the current concept moves to the next untaught one", () => {
  const smaller = structuredClone(plan);
  smaller.lessons[0]!.concepts.shift();
  const p = reconcile(smaller, play([start]));
  expect(p.lessons.l1!.step).toEqual({ kind: "teaching", conceptId: "c2", pending: true });
});

test("a plan change that doesn't affect progress leaves it alone", () => {
  const p = play([start, next, ask("c1")]);
  expect(reconcile(plan, p)).toEqual(p);
});

test("removing a lesson drops it as the current one", () => {
  const smaller = { ...plan, lessons: plan.lessons.slice(1) };
  expect(reconcile(smaller, play([start])).currentLessonId).toBeNull();
});

test("Continue opens the unfinished current lesson, else the first unfinished one", () => {
  expect(continueLessonId(plan, emptyProgress())).toBe("l1");
  expect(continueLessonId(plan, play([start], emptyProgress(), "l2"))).toBe("l2");
  const done = play(fullLesson);
  expect(continueLessonId(plan, done)).toBe("l2");
  const all = play([start, next, ask("c3"), right, next, ask("c3"), right, ask("c3"), right, summary], done, "l2");
  expect(continueLessonId(plan, all)).toBeNull();
});

test("a concept that hasn't been explained can't be moved past", () => {
  refused([start], next);
  refused([start, next, ask("c1"), right, next], next);
  const p = play([start]);
  const other = applyEvent(plan, p, "l1", { type: "explained", conceptId: "c2" }, today);
  expect(other.ok && other.progress).toEqual(p);
});

const goBack = (conceptId: string, how: "explain" | "question"): LessonEvent => ({ type: "review", conceptId, how });
const back: LessonEvent = { type: "back" };
const explained: LessonEvent = { type: "explained", conceptId: "c1" };
/** c1 was answered wrong, and c2's question is waiting. */
const waiting = [start, next, ask("c1"), wrong, next, next, ask("c2")];

test("going back to a concept keeps your place, even with a question waiting", () => {
  const before = play(waiting);
  const during = play([goBack("c1", "explain"), explained, next, ask("c1"), right], before);
  expect(during.lessons.l1!.step).toEqual(before.lessons.l1!.step);
  expect(during.lessons.l1!.review).toEqual({ kind: "concept_done", conceptId: "c1" });
  const after = play([back], during);
  expect(after.lessons.l1!.review).toBeUndefined();
  expect(after.lessons.l1!.step).toEqual(before.lessons.l1!.step);
  expect(after.concepts.c2).toEqual(before.concepts.c2);
});

test("a new question on an old concept decides whether it still needs review", () => {
  const p = play(waiting);
  expect(p.concepts.c1!.status).toBe("needs_review");
  const fixed = play([goBack("c1", "question"), ask("c1"), right], p);
  expect(fixed.concepts.c1!.status).toBe("taught");
  expect(fixed.results.at(-1)).toMatchObject({ scope: "concept", conceptIds: ["c1"], outcome: "correct" });
  expect(play([goBack("c1", "question"), ask("c1"), wrong], fixed).concepts.c1!.status).toBe("needs_review");
});

test.each([["skipping", skip], ["leaving", back], ["asking for an explanation during", goBack("c1", "explain")]])(
  "%s a new question doesn't count against the concept", (_name, event) => {
    const p = play([start, next, ask("c1"), right, next, goBack("c1", "question"), ask("c1"), event]);
    expect(p.concepts.c1!.status).toBe("taught");
    expect(p.results.at(-1)).toMatchObject({ outcome: "skipped", flagged: [] });
  });

test("only covered concepts of this lesson can be gone back to", () => {
  refused([start], goBack("c1", "explain"));
  refused([start, next, ask("c1"), right], goBack("c2", "question"));
  refused([start, next, ask("c1"), right], goBack("c3", "explain"));
  refused([start], back);
});

test("a finished lesson can be gone back to, and stays finished", () => {
  const p = play([goBack("c1", "question"), ask("c1"), wrong], play(fullLesson));
  expect(p.lessons.l1!.step.kind).toBe("done");
  expect(play([back], p).lessons.l1!.review).toBeUndefined();
});

test("moving on after a new question returns to the lesson", () => {
  const p = play([...waiting, goBack("c1", "question"), ask("c1"), right, next]);
  expect(p.lessons.l1!.review).toBeUndefined();
  expect(p.lessons.l1!.step).toMatchObject({ kind: "concept_question", conceptId: "c2", question: "Q?" });
});

test("a concept missed again isn't cleared by a recap already planned for another lesson", () => {
  let p = play([start, next, ask("c1"), wrong, next, next, ask("c2"), right, next, ask("c1", "c2"), right, ask("c2"), right, summary]);
  p = play([start], p, "l2");
  expect(p.lessons.l2!.recap).toEqual(["c1"]);
  p = play([goBack("c1", "question"), ask("c1"), wrong], p);
  p = play([next], p, "l2");
  expect(p.concepts.c1!.status).toBe("needs_review");
});

test("a plan change that removes a concept also ends going back to it", () => {
  const changed = structuredClone(plan);
  changed.lessons[0]!.concepts.shift();
  expect(reconcile(changed, play([...waiting, goBack("c1", "explain")])).lessons.l1!.review).toBeUndefined();
});
