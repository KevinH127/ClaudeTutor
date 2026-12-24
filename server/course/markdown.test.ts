import { expect, test } from "vitest";
import type { Progress, Step } from "../../shared/types.ts";
import { emptyProgress, samplePlan } from "../testing/fixtures.ts";
import { CourseFileError, parsePlan, parseProgress, renderPlan, renderProgress } from "./markdown.ts";

const plan = samplePlan();
const steps: Step[] = [
  { kind: "teaching", conceptId: "c1" },
  { kind: "concept_question", conceptId: "c1", question: null },
  { kind: "concept_question", conceptId: "c1", question: "Is (1, 0) an eigenvector?\n--- show work" },
  { kind: "concept_done", conceptId: "c1" },
  { kind: "lesson_question", number: 2, question: "Q", conceptIds: ["c1", "c2"] },
  { kind: "summary" },
  { kind: "done" },
];
const withStep = (step: Step): Progress => ({
  currentLessonId: "l1",
  lessons: { l1: { step, recap: ["c3"], sessionId: "s-1", summary: "Stretching picture helped" } },
  concepts: { c1: { status: "needs_review", date: "2026-12-23" }, c2: { status: "taught", date: null } },
  results: [
    {
      lessonId: "l1", conceptIds: ["c1"], scope: "concept", question: "Q?", outcome: "incorrect",
      note: "sign error", flagged: ["c1"], date: "2026-12-23",
    },
  ],
});

test("a plan survives being saved and read back", () => {
  expect(parsePlan(renderPlan(plan))).toEqual(plan);
});

test.each(steps)("progress survives being saved and read back at step $kind", (step) => {
  expect(parseProgress(renderProgress(withStep(step), plan))).toEqual(withStep(step));
});

test("the files have a readable part", () => {
  const text = renderPlan(plan);
  expect(text).toMatch(/^---\n/);
  expect(text).toContain("## Lesson 1: Eigenvalues");
  expect(text).toContain("lecture1.pdf");
  const progress = renderProgress(withStep({ kind: "done" }), plan);
  expect(progress).toContain("What an eigenvector is: needs review");
  expect(progress).toContain("sign error");
});

test("broken files are reported by name", () => {
  expect(() => parsePlan("---\nlessons: [\n---\n")).toThrow(CourseFileError);
  expect(() => parsePlan("no block")).toThrow(CourseFileError);
  expect(() => parsePlan("---\nname: x\n---\n")).toThrow(/course\.md/);
  expect(() => parseProgress("no block")).toThrow(/progress\.md/);
});

test("long text with awkward spacing survives being saved", () => {
  const words = "Let $N = \\{1,2\\}$.  Then:\n\n  **(a)** " + "word  ".repeat(60) + "\n \nend ";
  for (let cut = 0; cut < 40; cut++) {
    const p = { ...samplePlan(), details: words.slice(cut) + " " + "x ".repeat(cut) };
    expect(parsePlan(renderPlan(p))).toEqual(p);
  }
});

test("a concept being gone over again is kept in progress.md", () => {
  const p = emptyProgress();
  p.lessons.l1 = {
    step: { kind: "teaching", conceptId: "c2" }, review: { kind: "concept_question", conceptId: "c1", question: "Q\n---\n" },
    recap: [], sessionId: null, summary: null,
  };
  expect(parseProgress(renderProgress(p, samplePlan()))).toEqual(p);
});
