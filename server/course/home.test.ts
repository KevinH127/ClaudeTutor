import { mkdtempSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import { emptyProgress, samplePlan } from "../testing/fixtures.ts";
import { homeCourses } from "./home.ts";
import { CourseStore } from "./store.ts";

let store: CourseStore;
let slug: string;
beforeEach(() => {
  store = new CourseStore(mkdtempSync(join(tmpdir(), "home-")));
  slug = store.create("Linear Algebra");
  store.writePlan(slug, samplePlan());
  store.writeDraft(slug, null);
});
const home = () => homeCourses(store).find((c) => c.slug === slug)!;

test("a course that hasn't been started points at its first lesson", () => {
  expect(home()).toMatchObject({
    name: "Linear Algebra", error: null, draft: null, covered: 0, concepts: 3, lastStudied: null, review: [],
    next: { lessonId: "l1", number: 1, title: "Eigenvalues", started: false, concept: null },
    exams: samplePlan().exams,
  });
});

test("shows what is covered, what to review, and where the student is", () => {
  store.writeProgress(slug, {
    ...emptyProgress(),
    currentLessonId: "l1",
    concepts: { c1: { status: "needs_review", date: null }, c2: { status: "in_progress", date: null }, gone: { status: "taught", date: null } },
    lessons: { l1: { step: { kind: "teaching", conceptId: "c2" }, recap: [], sessionId: null, summary: null } },
  });
  store.appendChat(slug, "l1", { role: "teacher", text: "Hi", at: "1" });
  expect(home()).toMatchObject({
    covered: 1, concepts: 3,
    next: { lessonId: "l1", started: true, concept: "1.2 Characteristic polynomial" },
    review: [{ lessonId: "l1", conceptId: "c1", title: "1.1 What an eigenvector is" }],
  });
  expect(home().lastStudied).not.toBeNull();
});

test("the course studied last comes first, and new ones go by name", () => {
  const [a, z] = [store.create("Art"), store.create("Zoology")];
  for (const s of [slug, z]) store.appendChat(s, "l1", { role: "teacher", text: "Hi", at: "1" });
  utimesSync(join(store.dir(slug), "sessions/l1.jsonl"), 1000, 1000);
  expect(homeCourses(store).map((c) => c.slug)).toEqual([z, slug, a]);
});

test("a finished course has no next lesson, and an unplanned or broken one still shows", () => {
  const done = { step: { kind: "done" as const }, recap: [], sessionId: null, summary: null };
  store.writeProgress(slug, { ...emptyProgress(), lessons: { l1: done, l2: done } });
  expect(home().next).toBeNull();
  const fresh = store.create("New");
  expect(homeCourses(store).find((c) => c.slug === fresh)).toMatchObject({ draft: "empty", concepts: 0, next: null });
  writeFileSync(join(store.dir(slug), "course.md"), "broken");
  expect(home()).toMatchObject({ name: slug, error: expect.stringContaining("course.md"), next: null });
});
