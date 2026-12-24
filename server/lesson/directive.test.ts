import { expect, test } from "vitest";
import type { Progress, Step } from "../../shared/types.ts";
import { emptyProgress, samplePlan } from "../testing/fixtures.ts";
import { directive } from "./directive.ts";

const plan = samplePlan();
const at = (step: Step, recap: string[] = [], concepts: Progress["concepts"] = {}): Progress => ({
  ...emptyProgress(),
  currentLessonId: "l1",
  concepts,
  lessons: { l1: { step, recap, sessionId: null, summary: null } },
});
const text = (p: Progress) => directive(plan, p, "l1");

test("teaching names one concept and the lesson's files", () => {
  const t = text(at({ kind: "teaching", conceptId: "c1" }));
  expect(t).toContain("Teach only: What an eigenvector is");
  expect(t).toContain("materials/slides/lecture1.pdf");
  expect(t).toContain("materials/textbook/lay.pdf, pages 280-295");
  expect(t).toContain("list the lesson's concepts");
  expect(t).not.toContain("recap");
});

test("later concepts don't list the lesson again", () => {
  const t = text(at({ kind: "teaching", conceptId: "c2" }, [], { c1: { status: "taught", date: null } }));
  expect(t).toContain("Teach only: Characteristic polynomial");
  expect(t).not.toContain("list the lesson's concepts");
});

test("flagged concepts are recapped first, without questions", () => {
  const t = text(at({ kind: "teaching", conceptId: "c1" }, ["c3"]));
  expect(t).toContain("recap");
  expect(t).toContain("When a matrix diagonalizes");
});

test("each question step says what to ask or how to mark", () => {
  expect(text(at({ kind: "concept_question", conceptId: "c1", question: null }))).toContain(
    "exactly one exam-style question",
  );
  const asked = text(at({ kind: "concept_question", conceptId: "c1", question: "Find it." }));
  expect(asked).toContain("record_answer");
  expect(asked).toContain("Find it.");
  const second = text(at({ kind: "lesson_question", number: 2, question: null, conceptIds: [] }));
  expect(second).toContain("question 2 of 2");
  expect(second).toContain("c2 = Characteristic polynomial");
});

test("after a concept, the teacher waits", () => {
  expect(text(at({ kind: "concept_done", conceptId: "c1" }))).toContain("Do not start the next concept");
});

test("the end of the lesson asks for a summary, then nothing more", () => {
  expect(text(at({ kind: "summary" }))).toContain("save_summary");
  expect(text(at({ kind: "done" }))).toContain("lesson is finished");
});
