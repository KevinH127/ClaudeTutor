import { expect, test } from "vitest";
import { samplePlan } from "../../server/testing/fixtures.ts";
import * as edit from "./planEdits.ts";

const ids = (p: ReturnType<typeof edit.addLesson>) => p.lessons.map((l) => [l.id, ...l.concepts.map((c) => c.id)]);

test("each edit returns a new plan and keeps the IDs of everything else", () => {
  const plan = samplePlan();
  expect(ids(edit.renameLesson(plan, 0, "New"))).toEqual(ids(plan));
  expect(edit.renameLesson(plan, 0, "New").lessons[0]!.title).toBe("New");
  expect(ids(edit.moveLesson(plan, 0, 1))).toEqual([["l2", "c3"], ["l1", "c1", "c2"]]);
  expect(ids(edit.moveLesson(plan, 0, -1))).toEqual(ids(plan));
  expect(ids(edit.addLesson(plan))[2]).toEqual([null, null]);
  expect(ids(edit.removeLesson(plan, 0))).toEqual([["l2", "c3"]]);
  expect(edit.setConcept(plan, 0, 1, { goal: "G" }).lessons[0]!.concepts[1]).toMatchObject({ id: "c2", goal: "G" });
  expect(ids(edit.addConcept(plan, 1))[1]).toEqual(["l2", "c3", null]);
  expect(ids(edit.removeConcept(plan, 0, 0))[0]).toEqual(["l1", "c2"]);
  expect(edit.setTextbook(plan, 0, []).lessons[0]!.textbook).toEqual([]);
  expect(plan).toEqual(samplePlan());
});

test("moving a concept past the edge of a lesson puts it in the next one", () => {
  const plan = samplePlan();
  expect(ids(edit.moveConcept(plan, 0, 0, 1))[0]).toEqual(["l1", "c2", "c1"]);
  expect(ids(edit.moveConcept(plan, 0, 1, 1))).toEqual([["l1", "c1"], ["l2", "c2", "c3"]]);
  expect(ids(edit.moveConcept(plan, 1, 0, -1))).toEqual([["l1", "c1", "c2", "c3"], ["l2"]]);
  expect(ids(edit.moveConcept(plan, 0, 0, -1))).toEqual(ids(plan));
});

test("assignSlides moves the whole PDF out of its previous lesson", () => {
  const plan = edit.assignSlides(samplePlan(), "slides/lecture1.pdf", 1);
  expect(plan.lessons.map((l) => l.slides)).toEqual([[], ["slides/lecture2.pdf", "slides/lecture2b.pdf", "slides/lecture1.pdf"]]);
  expect(edit.assignSlides(plan, "slides/lecture1.pdf", null).lessons[1]!.slides).toHaveLength(2);
});

test("lists what was removed compared with the current plan", () => {
  const plan = edit.removeConcept(edit.removeLesson(samplePlan(), 1), 0, 0);
  expect(edit.removedFrom(samplePlan(), plan)).toEqual(["What an eigenvector is", "Diagonalization", "When a matrix diagonalizes"]);
});
