import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import type { PlanInput } from "../../shared/types.ts";
import { CourseStore } from "../course/store.ts";
import { loadSettings } from "../settings.ts";
import { FakeRunner, type Reply } from "../testing/fakeRunner.ts";
import { makePdf } from "../testing/makePdf.ts";
import type { AgentRequest } from "./runner.ts";
import { Reader } from "./reader.ts";

const settings = loadSettings();
let store: CourseStore;
let slug: string;
let runner: FakeRunner;
let reader: Reader;

const addSlides = (name: string, text = name) =>
  writeFileSync(join(store.dir(slug), "materials/slides", name), makePdf([[text]]));
beforeEach(() => {
  store = new CourseStore(mkdtempSync(join(tmpdir(), "reader-")));
  slug = store.create("Theory");
  store.writeSyllabus(slug, "Week 1: notation. Week 2: proofs.");
  addSlides("a.pdf");
  addSlides("b.pdf");
  runner = new FakeRunner();
  reader = new Reader(store, runner, settings);
});

const isOutline = (r: AgentRequest) => r.prompt.startsWith("Outline the slide PDF");
const outline: Reply = { structured: { title: "T", concepts: [{ title: "c", goal: "g" }] } };
const lesson = (file: string, id: string | null = null) => ({
  id, title: `About ${file}`, slides: [`slides/${file}`], textbook: [],
  concepts: [{ id: null, title: `Idea in ${file}`, goal: "g" }],
});
const plan = (...lessons: PlanInput["lessons"]): Reply => ({
  structured: { name: "Something else", details: "d", exams: [], lessons, uncoveredTopics: ["Reducibility"] },
});
const draft = () => store.readDraft(slug)!;

test("outlines each slide PDF in its own session, then combines them", async () => {
  runner.replies = [outline, outline, plan(lesson("a.pdf"), lesson("b.pdf"))];
  await reader.buildDraft(slug);
  expect(runner.requests.map(isOutline)).toEqual([true, true, false]);
  expect(runner.requests.every((r) => r.model === settings.reader.model && !r.resume)).toBe(true);
  expect(runner.requests[2]!.prompt).toContain("Week 1: notation");
  expect(draft().state).toBe("ready");
  expect(draft().plan.name).toBe("Theory");
  expect(draft().plan.lessons.map((l) => l.id)).toEqual(["l1", "l2"]);
  expect(store.readPlan(slug)).toBeNull();
});

test("adding or changing a file only outlines that file, and keeps the plan's IDs", async () => {
  runner.replies = [outline, outline, plan(lesson("a.pdf"), lesson("b.pdf"))];
  await reader.buildDraft(slug);
  store.writePlan(slug, draft().plan);
  store.writeDraft(slug, null);
  addSlides("b.pdf", "corrected");
  addSlides("c.pdf");
  runner.replies = [outline, outline, plan(lesson("a.pdf", "l1"), lesson("b.pdf", "l2"), lesson("c.pdf"))];
  await reader.buildDraft(slug);
  const asked = runner.requests.slice(3).filter(isOutline).map((r) => /slides\/(\w)\.pdf/.exec(r.prompt)![1]);
  expect(asked.sort()).toEqual(["b", "c"]);
  expect(runner.requests.at(-1)!.prompt).toContain('"id":"l1"');
  expect(draft().plan.lessons.map((l) => l.id)).toEqual(["l1", "l2", "l3"]);
});

test("one unreadable slide PDF is named, and the rest continue", async () => {
  const either = (r: AgentRequest): Reply =>
    r.prompt.includes("a.pdf") ? { fail: { ok: false, reason: "other", message: "x" } } : outline;
  runner.replies = [either, either, plan(lesson("b.pdf"))];
  await reader.buildDraft(slug);
  expect(draft().state).toBe("ready");
  expect(draft().message).toContain("a.pdf");
});

test("reaching the usage limit stops, and trying again skips what was already read", async () => {
  const either = (r: AgentRequest): Reply =>
    r.prompt.includes("a.pdf") ? outline : { fail: { ok: false, reason: "limit", message: "x" } };
  runner.replies = [either, either];
  await reader.buildDraft(slug);
  expect(draft()).toMatchObject({ state: "failed", message: expect.stringContaining("usage limit") });
  runner.replies = [outline, plan(lesson("a.pdf"), lesson("b.pdf"))];
  await reader.buildDraft(slug);
  expect(draft().state).toBe("ready");
});

test("an invalid plan is corrected once in the same session", async () => {
  runner.replies = [outline, outline, plan(lesson("zzz.pdf")), plan(lesson("a.pdf"))];
  await reader.buildDraft(slug);
  expect(runner.requests[3]!.resume).toBe("session-3");
  expect(runner.requests[3]!.prompt).toContain("slides/zzz.pdf, which isn't uploaded");
  expect(draft().state).toBe("ready");
});

test("a plan that stays invalid fails, leaving the current plan alone", async () => {
  runner.replies = [outline, outline, plan(lesson("a.pdf"))];
  await reader.buildDraft(slug);
  store.writePlan(slug, draft().plan);
  store.writeDraft(slug, null);
  const before = store.readPlan(slug);
  runner.replies = [plan(lesson("zzz.pdf")), { structured: { nonsense: true } }];
  await reader.buildDraft(slug);
  expect(draft().state).toBe("failed");
  expect(store.readPlan(slug)).toEqual(before);
});

test("the reader's progress can be followed, and it won't run twice at once", async () => {
  let release = () => {};
  const wait = new Promise<void>((r) => (release = r));
  runner.replies = [{ ...outline, wait }, { ...outline, wait }, plan(lesson("a.pdf"), lesson("b.pdf"))];
  const running = reader.buildDraft(slug);
  expect(draft().state).toBe("reading");
  await expect.poll(() => draft().message).toContain("0 of 2");
  await expect(reader.buildDraft(slug)).rejects.toThrow(/already/);
  release();
  await running;
  expect(draft().state).toBe("ready");
});

test("reading that was cut off by closing the app can be tried again", () => {
  store.writeDraft(slug, { ...draft(), state: "reading", message: "Reading" });
  new Reader(store, runner, settings);
  expect(draft()).toMatchObject({ state: "failed", message: expect.stringContaining("Try again") });
});

test("a syllabus on its own is enough", async () => {
  const other = store.create("Only syllabus");
  store.writeSyllabus(other, "Topics");
  runner.replies = [plan()];
  await reader.buildDraft(other);
  expect(store.readDraft(other)!.state).toBe("ready");
});

test("a broken course file doesn't stop later attempts", async () => {
  const path = join(store.dir(slug), "course.md");
  writeFileSync(path, "broken");
  await expect(reader.buildDraft(slug)).rejects.toThrow(/course.md/);
  rmSync(path);
  runner.replies = [outline, outline, plan(lesson("a.pdf"), lesson("b.pdf"))];
  await reader.buildDraft(slug);
  expect(draft().state).toBe("ready");
});
