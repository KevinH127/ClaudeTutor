import { expect, test } from "vitest";
import type { PlanInput } from "../../shared/types.ts";
import { emptyProgress, samplePlan } from "../testing/fixtures.ts";
import { assignIds, planProblems, unassignedSlides } from "./plan.ts";

const files = {
  "slides/lecture1.pdf": 20, "slides/lecture2.pdf": 20, "slides/lecture2b.pdf": 5, "textbook/lay.pdf": 500,
};
const input = (): PlanInput => samplePlan();

test("known IDs are kept and new items get new ones", () => {
  const p = input();
  p.lessons[0]!.concepts.splice(1, 0, { id: null, title: "Eigenspaces", goal: "g" });
  p.lessons.push({ id: null, title: "SVD", slides: [], textbook: [], concepts: [{ id: null, title: "t", goal: "g" }] });
  const plan = assignIds(p, [samplePlan()], emptyProgress());
  expect(plan.lessons.map((l) => l.id)).toEqual(["l1", "l2", "l3"]);
  expect(plan.lessons.flatMap((l) => l.concepts.map((c) => c.id))).toEqual(["c1", "c4", "c2", "c3", "c5"]);
});

test("IDs still found in progress are never reused", () => {
  const progress = emptyProgress();
  progress.concepts.c9 = { status: "taught", date: null };
  progress.lessons.l7 = { step: { kind: "done" }, recap: [], sessionId: null, summary: null };
  const p = input();
  p.lessons.push({ id: null, title: "x", slides: [], textbook: [], concepts: [{ id: null, title: "t", goal: "g" }] });
  const added = assignIds(p, [samplePlan()], progress).lessons.at(-1)!;
  expect([added.id, added.concepts[0]!.id]).toEqual(["l8", "c10"]);
});

test("unknown and repeated IDs are treated as new", () => {
  const p = input();
  p.lessons[0]!.concepts[0]!.id = "c77";
  p.lessons[1]!.concepts.push({ id: "c3", title: "again", goal: "g" });
  const ids = assignIds(p, [samplePlan()], emptyProgress()).lessons.flatMap((l) => l.concepts.map((c) => c.id));
  expect(new Set(ids).size).toBe(ids.length);
  expect(ids).not.toContain("c77");
});

test("a good plan has no problems, and neither does one without lessons", () => {
  expect(planProblems(samplePlan(), files)).toEqual([]);
  expect(planProblems({ ...samplePlan(), lessons: [] }, files)).toEqual([]);
});

test("problems are explained", () => {
  const p = samplePlan();
  p.lessons[0]!.slides = ["slides/x.pdf"];
  p.lessons[0]!.textbook[0]!.endPage = 501;
  p.lessons[1]!.concepts = [];
  p.lessons[1]!.title = " ";
  expect(planProblems(p, files)).toEqual([
    "Lesson 1 uses slides/x.pdf, which isn't uploaded",
    "Lesson 1 uses pages 280-501 of textbook/lay.pdf, which has 500 pages",
    "Lesson 2 needs a title",
    "Lesson 2 has no concepts",
  ]);
});

test("a slide PDF belongs to one lesson only", () => {
  const p = samplePlan();
  p.lessons[1]!.slides.push("slides/lecture1.pdf");
  expect(planProblems(p, files)).toEqual(["slides/lecture1.pdf is in more than one lesson"]);
});

test("lists slide PDFs no lesson uses", () => {
  expect(unassignedSlides(samplePlan(), ["slides/lecture1.pdf", "slides/new.pdf"])).toEqual(["slides/new.pdf"]);
});
