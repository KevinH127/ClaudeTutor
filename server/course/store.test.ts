import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import { emptyProgress, samplePlan } from "../testing/fixtures.ts";
import { CourseFileError } from "./markdown.ts";
import { CourseStore } from "./store.ts";

let store: CourseStore;
beforeEach(() => {
  store = new CourseStore(join(mkdtempSync(join(tmpdir(), "store-")), "courses"));
});

test("lists nothing before any course exists", () => {
  expect(store.list()).toEqual([]);
});

test("courses with the same name get separate folders", () => {
  expect(store.create("Linear Algebra")).toBe("linear-algebra");
  expect(store.create("Linear Algebra")).toBe("linear-algebra-2");
});

test.each(["../x", "微积分", "CS 101: Intro / Lab"])("%s gets a safe folder and keeps its name", (name) => {
  const slug = store.create(name);
  expect(slug).toMatch(/^[a-z0-9-]+$/);
  expect(store.list().find((c) => c.slug === slug)!.name).toBe(name);
});

test("refuses blank names and unsafe or unknown folders", () => {
  expect(() => store.create("  ")).toThrow();
  expect(() => store.dir("../../etc")).toThrow();
  expect(() => store.dir("nope")).toThrow();
});

test("a new course has an empty draft and no plan", () => {
  const slug = store.create("A");
  expect(store.readDraft(slug)!.state).toBe("empty");
  expect(store.readPlan(slug)).toBeNull();
  expect(store.readProgress(slug)).toEqual(emptyProgress());
});

test("saves plan, progress and draft, leaving no temporary files", () => {
  const slug = store.create("A");
  const progress = { ...emptyProgress(), currentLessonId: "l1" };
  store.writePlan(slug, samplePlan());
  store.writeProgress(slug, progress);
  store.writeDraft(slug, null);
  expect(store.readPlan(slug)).toEqual(samplePlan());
  expect(store.readProgress(slug)).toEqual(progress);
  expect(store.readDraft(slug)).toBeNull();
  expect(store.list()).toEqual([{ slug, name: "Linear Algebra", error: null }]);
  expect(readdirSync(store.dir(slug)).sort()).toEqual(["course.md", "materials", "progress.md", "sessions"]);
});

test("saves lesson chats in order", () => {
  const slug = store.create("A");
  expect(store.readChat(slug, "l1")).toEqual([]);
  const a = { role: "user" as const, text: "why?\nreally", at: "1" };
  const b = { role: "teacher" as const, text: "because", at: "2" };
  store.appendChat(slug, "l1", a);
  store.appendChat(slug, "l1", b);
  expect(store.readChat(slug, "l1")).toEqual([a, b]);
  expect(() => store.readChat(slug, "../../x")).toThrow();
});

test("a hand-broken file is reported, never overwritten, and doesn't hide other courses", () => {
  const a = store.create("A");
  const b = store.create("B");
  store.writePlan(a, samplePlan());
  const file = join(store.dir(a), "course.md");
  writeFileSync(file, "broken");
  expect(store.list().find((c) => c.slug === a)!.error).toContain("course.md");
  expect(store.list().find((c) => c.slug === b)!.error).toBeNull();
  expect(() => store.writePlan(a, samplePlan())).toThrow(CourseFileError);
  expect(readFileSync(file, "utf8")).toBe("broken");
});

test("a draft saved by an older version still has a version to compare", () => {
  const s = new CourseStore(mkdtempSync(join(tmpdir(), "old-")));
  const slug = s.create("Old");
  writeFileSync(join(s.dir(slug), "draft.json"), JSON.stringify({ state: "ready", message: "", plan: samplePlan() }));
  expect(s.readDraft(slug)!.rev).toBe("");
});
