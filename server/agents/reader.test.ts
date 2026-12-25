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

const ready = async () => {
  runner.replies = [outline, outline, plan(lesson("a.pdf"), lesson("b.pdf"))];
  await reader.buildDraft(slug);
  runner.requests = [];
};
const revised = (summary: string, ...lessons: PlanInput["lessons"]): Reply => ({
  structured: { ...(plan(...lessons).structured as object), summary },
});

test("the student can ask for a change to the plan, and undo it", async () => {
  await ready();
  const before = draft().plan;
  runner.replies = [revised("Swapped the lessons.", lesson("b.pdf", "l2"), lesson("a.pdf", "l1"))];
  await reader.revisePlan(slug, "Put b before a");
  expect(runner.requests).toHaveLength(1);
  const { prompt, model } = runner.requests[0]!;
  expect(model).toBe(settings.reader.model);
  for (const part of ["Put b before a", '"id":"l1"', "Week 1: notation", '"slides/a.pdf"']) expect(prompt).toContain(part);
  expect(draft()).toMatchObject({ state: "ready", message: "", note: "Swapped the lessons.", undo: before });
  expect(draft().plan.lessons.map((l) => l.id)).toEqual(["l2", "l1"]);
  expect(draft().plan.name).toBe("Theory");
});

test("a change that fails keeps the plan and the request", async () => {
  await ready();
  const before = draft().plan;
  runner.replies = [{ fail: { ok: false, reason: "limit", message: "x" } }];
  await reader.revisePlan(slug, "Put b before a");
  expect(draft()).toMatchObject({ state: "ready", plan: before, request: "Put b before a", message: expect.stringContaining("usage limit") });
});

test("a change cut off by closing the app goes back to the plan being edited", async () => {
  await ready();
  store.writeDraft(slug, { ...draft(), state: "reading", request: "Put b before a" });
  new Reader(store, runner, settings);
  expect(draft()).toMatchObject({ state: "ready", request: "Put b before a", message: expect.stringContaining("interrupted") });
});

test("an answer that changes nothing has nothing to undo", async () => {
  await ready();
  const same = draft().plan;
  runner.replies = [{ structured: { ...same, summary: "Which lesson do you mean?" } }];
  await reader.revisePlan(slug, "Split it");
  expect(draft().note).toBe("Which lesson do you mean?");
  expect(draft().undo).toBeUndefined();
});

const prompt = () => runner.requests.at(-1)!.prompt;
const same = (summary: string): Reply => ({ structured: { ...draft().plan, summary } });

test("a follow-up is asked together with the earlier requests and answers", async () => {
  await ready();
  runner.replies = [same("Which lesson do you mean, a or b?")];
  await reader.revisePlan(slug, "Split it");
  expect(prompt()).not.toContain("Earlier in this edit");
  runner.replies = [same("Done.")];
  await reader.revisePlan(slug, "The second one");
  expect(prompt()).toContain("Split it");
  expect(prompt()).toContain("Which lesson do you mean, a or b?");
  expect(prompt().indexOf("Split it")).toBeLessThan(prompt().indexOf("The second one"));
  expect(draft().talk).toEqual([
    { request: "Split it", reply: "Which lesson do you mean, a or b?" },
    { request: "The second one", reply: "Done." },
  ]);
});

test("a failed request, a closed app and reading files again all keep the conversation", async () => {
  await ready();
  const talk = [{ request: "Split it", reply: "Which one?" }];
  store.writeDraft(slug, { ...draft(), talk });
  runner.replies = [{ fail: { ok: false, reason: "limit", message: "x" } }];
  await reader.revisePlan(slug, "The second one");
  expect(draft().talk).toEqual(talk);
  store.writeDraft(slug, { ...draft(), state: "reading", request: "The second one" });
  reader = new Reader(store, runner, settings);
  expect(draft().talk).toEqual(talk);
  runner.replies = [plan(lesson("a.pdf", "l1"), lesson("b.pdf", "l2"))];
  await reader.buildDraft(slug);
  expect(draft()).toMatchObject({ state: "ready", talk });
});

test("what was removed in this edit can be put back with its ID", async () => {
  await ready();
  const approved = draft().plan;
  store.writePlan(slug, approved);
  store.writeDraft(slug, { ...draft(), plan: { ...approved, lessons: [approved.lessons[0]!] } });
  runner.replies = [same("ok")];
  await reader.revisePlan(slug, "Put it back");
  const removed = prompt().split("Removed in this edit")[1]!;
  expect(removed).toContain('"id":"l2"');
  expect(removed).toContain("Idea in b.pdf");
  expect(removed).not.toContain("Idea in a.pdf");
});
