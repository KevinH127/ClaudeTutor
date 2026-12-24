import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import type { Plan, Progress } from "../../shared/types.ts";
import { emptyProgress, samplePlan } from "../testing/fixtures.ts";
import { directive } from "./directive.ts";
import { applyEvent, type LessonEvent } from "./machine.ts";

/** l1: a concept, a build task, then a problem. l2: a problem that goes back to earlier ones. */
function plan(): Plan {
  const p = samplePlan();
  p.lessons[0]!.concepts = [
    { id: "c1", title: "Filtering rows", goal: "Use WHERE" },
    { id: "c2", title: "Build: the store database", goal: "Create the tables" },
    { id: "c4", title: "LeetCode: Big Countries", goal: "Solve Big Countries" },
  ];
  p.lessons[1]!.concepts = [{ id: "c3", title: "LeetCode: One past problem at random", goal: "Re-solve an earlier problem" }];
  return p;
}
const play = (events: LessonEvent[], lesson = "l1", from: Progress = emptyProgress()) =>
  events.reduce((p, e) => {
    const r = applyEvent(plan(), p, lesson, e, "2026-12-24");
    if (!r.ok) throw new Error(`${e.type}: ${r.reason}`);
    return r.progress;
  }, from);
const next: LessonEvent = { type: "advance" };
const ask: LessonEvent = { type: "question_asked", question: "Q?", conceptIds: [] };
const right: LessonEvent = { type: "answer_recorded", correct: true, note: "", flag: [] };
const toBuild: LessonEvent[] = [{ type: "start" }, { type: "explained", conceptId: "c1" }, next, ask, right, next];
const step = (p: Progress, lesson = "l1") => p.lessons[lesson]!.step;

test("practice is set straight away, without being explained first", () => {
  const p = play(toBuild);
  expect(step(p)).toEqual({ kind: "concept_question", conceptId: "c2", question: null });
  expect(p.concepts.c2!.status).toBe("in_progress");
  expect(step(play([...toBuild, ask, right, next]))).toEqual({ kind: "concept_question", conceptId: "c4", question: null });
  expect(step(play([{ type: "start" }], "l2"), "l2")).toEqual({ kind: "concept_question", conceptId: "c3", question: null });
});

test("a lesson with problems ends after the last one, without two more questions", () => {
  expect(step(play([...toBuild, ask, right, next, ask, right, next]))).toEqual({ kind: "summary" });
});

test("the teacher sets practice without giving the solution away", () => {
  const t = directive(plan(), play([...toBuild, ask, right, next]), "l1");
  expect(t).toContain("LeetCode: Big Countries");
  expect(t).toContain("Solve Big Countries");
  expect(t).toMatch(/don't explain how to solve it/i);
  expect(t).toContain('["c4"]');
  expect(t).not.toContain("exam-style");
});

test("a failed attempt gets another try before it is recorded", () => {
  const t = directive(plan(), play([...toBuild, ask]), "l1");
  expect(t).toContain('"Q?"');
  expect(t).toMatch(/try again/);
  expect(t).toMatch(/don't call record_answer/);
});

test("problems from earlier lessons are listed only when the practice goes back to them", () => {
  const t = directive(plan(), play([{ type: "start" }], "l2"), "l2");
  expect(t).toContain("LeetCode: Big Countries");
  expect(t).not.toContain("Build: the store database");
  expect(directive(plan(), play([...toBuild, ask, right, next]), "l1")).not.toContain("Earlier problems");
});

test("going back to a problem walks through it, or sets a similar one", () => {
  const done = play([...toBuild, ask, right]);
  const back = (how: "explain" | "question") => directive(plan(), play([{ type: "review", conceptId: "c2", how }], "l1", done), "l1");
  expect(back("explain")).toMatch(/walk through/i);
  expect(back("question")).toMatch(/similar/);
  expect(back("question")).not.toContain("exam-style");
});
