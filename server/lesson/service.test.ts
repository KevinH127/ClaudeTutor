import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import type { TurnEvent, TurnInput } from "../../shared/types.ts";
import { CourseStore } from "../course/store.ts";
import { loadSettings } from "../settings.ts";
import { FakeRunner, type Call, type Reply } from "../testing/fakeRunner.ts";
import { samplePlan } from "../testing/fixtures.ts";
import { BusyError, LessonService } from "./service.ts";

const settings = loadSettings();
let store: CourseStore;
let slug: string;
let runner: FakeRunner;
let service: LessonService;
beforeEach(() => {
  store = new CourseStore(mkdtempSync(join(tmpdir(), "service-")));
  slug = store.create("Linear Algebra");
  store.writePlan(slug, samplePlan());
  runner = new FakeRunner();
  service = new LessonService(store, runner, settings);
});

const lesson = () => store.readProgress(slug).lessons.l1!;
const chat = () => store.readChat(slug, "l1").map((m) => [m.role, m.text]);
async function send(input: TurnInput, ...replies: Reply[]) {
  runner.replies.push(...replies);
  const events: TurnEvent[] = [];
  await service.turn(slug, "l1", input, (e) => events.push(e));
  return events;
}
const asks: Call = { name: "ask_question", input: { question: "Q?", conceptIds: ["c1"] } };
const correct: Call = { name: "record_answer", input: { correct: true, note: "", flag: [] } };
const limit: Reply = { fail: { ok: false, reason: "limit", message: "You've hit your limit" } };

test("starting a lesson runs the teacher with its settings", async () => {
  const events = await send({ action: "start" }, { text: "Welcome" });
  expect(runner.requests[0]).toMatchObject({ ...settings.teacher, resume: undefined });
  expect(runner.requests[0]!.systemPrompt).toContain("private tutor");
  expect(runner.requests[0]!.prompt).toContain("Teach only: What an eigenvector is");
  expect(events.map((e) => e.type)).toEqual(["progress", "text", "end"]);
  expect(chat()).toEqual([["teacher", "Welcome"]]);
  expect(lesson().sessionId).toBe("session-1");
});

test("a typed message saves both sides and resumes the session", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  await send({ text: "why?" }, { text: "Because." });
  expect(chat()).toEqual([["teacher", "Welcome"], ["user", "why?"], ["teacher", "Because."]]);
  expect(runner.requests[1]!.resume).toBe("session-1");
  expect(runner.requests[1]!.prompt).toMatch(/^why\?\n\n\[App\] /);
});

test("the button moves the lesson on before the teacher runs, and the teacher can't move it again", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  await send({ action: "advance" }, { text: "Q?", calls: [asks, { name: "advance" }] });
  expect(runner.requests[1]!.prompt).toContain("exactly one exam-style question");
  expect(runner.toolResults).toEqual([
    { name: "ask_question", isError: false },
    { name: "advance", isError: true },
  ]);
});

test("the app shows the question when the teacher only gives it to the tool", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  const ask: Call = { name: "ask_question", input: { question: "Find $k$.\n\nShow your working.", conceptIds: ["c1"] } };
  const events = await send({ action: "advance" }, { text: "Here it is:", calls: [ask] });
  expect(chat().at(-1)).toEqual(["teacher", "Here it is:\n\nFind $k$.\n\nShow your working."]);
  expect(events).toContainEqual({ type: "text", delta: "\n\nFind $k$.\n\nShow your working." });
});

test("text after the question starts a new paragraph", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  await send({ action: "advance" }, { calls: [asks], after: "Take your time." });
  expect(chat().at(-1)).toEqual(["teacher", "Q?\n\nTake your time."]);
});

test("a question the teacher already wrote isn't shown twice", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  const ask: Call = { name: "ask_question", input: { question: "Find $k$. Show your working.", conceptIds: ["c1"] } };
  await send({ action: "advance" }, { text: "**Question.** Find $k$.\n\nShow your working.", calls: [ask] });
  expect(chat().at(-1)).toEqual(["teacher", "**Question.** Find $k$.\n\nShow your working."]);
});

test("a button that doesn't fit the step is refused without running the teacher", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  const events = await send({ action: "skip" });
  expect(events.map((e) => e.type)).toEqual(["error", "end"]);
  expect(runner.requests).toHaveLength(1);
});

test("starting a lesson that is already going keeps its place without a new reply", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  await send({ action: "start" });
  expect(runner.requests).toHaveLength(1);
});

test("a missing session starts a new one from saved progress", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  await send(
    { text: "hi" },
    { fail: { ok: false, reason: "session_missing", message: "No conversation found" } },
    { text: "Hello again" },
  );
  expect(runner.requests[2]!.resume).toBeUndefined();
  expect(runner.requests[2]!.prompt).toContain("already under way");
  expect(lesson().sessionId).toBe("session-3");
  expect(chat().at(-1)).toEqual(["teacher", "Hello again"]);
});

test("a new lesson's chat gets earlier lesson summaries", async () => {
  const p = store.readProgress(slug);
  p.lessons.l2 = { step: { kind: "done" }, recap: [], sessionId: null, summary: "Loved pictures" };
  store.writeProgress(slug, p);
  await send({ action: "start" }, { text: "Welcome" });
  expect(runner.requests[0]!.prompt).toContain("Loved pictures");
});

test("hitting the usage limit explains itself, keeps progress, and can be retried", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  const before = lesson();
  const events = await send({ text: "why?" }, limit);
  expect(events).toContainEqual({
    type: "error",
    reason: "limit",
    message: "You've reached your Claude usage limit. Your progress is saved, so you can continue later.",
  });
  expect(lesson()).toEqual(before);
  await send({ action: "retry" }, { text: "Because." });
  expect(runner.requests[2]!.prompt).toMatch(/^why\?\n\n\[App\] /);
  expect(chat()).toEqual([["teacher", "Welcome"], ["user", "why?"], ["teacher", "Because."]]);
});

test("a forgotten question is asked for once more, never twice", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  await send({ action: "advance" }, { text: "Hmm" }, { text: "Q?", calls: [asks] });
  expect(lesson().step).toMatchObject({ question: "Q?" });
  expect(chat().at(-1)).toEqual(["teacher", "Hmm\n\nQ?"]);

  await send({ text: "answer" }, { text: "Right", calls: [correct] });
  await send({ action: "advance" }, { text: "Next" });
  await send({ action: "advance" }, { text: "Hmm" }, { text: "Still no" });
  expect(lesson().step).toMatchObject({ kind: "concept_question", question: null });
});

test("a forgotten summary is asked for once more", async () => {
  const p = store.readProgress(slug);
  p.lessons.l1 = {
    step: { kind: "lesson_question", number: 2, question: "Q", conceptIds: ["c1"] },
    recap: [], sessionId: "s", summary: null,
  };
  store.writeProgress(slug, p);
  await send(
    { text: "answer" },
    { text: "Right", calls: [correct] },
    { calls: [{ name: "save_summary", input: { summary: "Went well" } }] },
  );
  expect(lesson()).toMatchObject({ step: { kind: "done" }, summary: "Went well" });
});

test("a second turn while one is running is refused, so the lesson moves on once", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  let release = () => {};
  const wait = new Promise<void>((r) => (release = r));
  const first = send({ action: "advance" }, { text: "Q?", calls: [asks], wait });
  await expect(service.turn(slug, "l1", { action: "advance" }, () => {})).rejects.toThrow(BusyError);
  release();
  await first;
  expect(lesson().step).toMatchObject({ kind: "concept_question", question: "Q?" });
});

test("messages after the lesson is done get a reply and don't change progress", async () => {
  const p = store.readProgress(slug);
  p.lessons.l1 = { step: { kind: "done" }, recap: [], sessionId: "s", summary: "x" };
  store.writeProgress(slug, p);
  await send({ text: "one more thing" }, { text: "Sure", calls: [{ name: "advance" }] });
  expect(store.readProgress(slug)).toEqual(p);
  expect(chat().at(-1)).toEqual(["teacher", "Sure"]);
});

test("an unexpected failure ends the turn and frees the lesson", async () => {
  const events: TurnEvent[] = [];
  await service.turn(slug, "l1", { action: "start" }, (e) => events.push(e)); // no reply scripted
  expect(events.map((e) => e.type)).toEqual(["progress", "error", "end"]);
  await send({ action: "retry" }, { text: "Welcome" });
  expect(chat()).toEqual([["teacher", "Welcome"]]);
});

test("changed teaching instructions reach a lesson already under way, once", async () => {
  const instructions = "Teaching instructions have changed";
  await send({ action: "start" }, { text: "Welcome" });
  await send({ text: "a" }, { text: "A" });
  expect(runner.requests[1]!.prompt).not.toContain(instructions);

  store.writeInstructions(slug, "l1", "older instructions");
  await send({ text: "b" }, limit);
  await send({ action: "retry" }, { text: "B" });
  await send({ text: "c" }, { text: "C" });
  const [failed, resent, after] = runner.requests.slice(2).map((r) => r.prompt);
  expect(failed).toContain(instructions);
  expect(resent).toContain(instructions);
  expect(resent).toContain("You are a private tutor");
  expect(after).not.toContain(instructions);
});

test("photos are saved with the message and shown to the teacher, also on retry", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  const name = "0a1b.jpg";
  writeFileSync(store.photoPath(slug, "l1", name), "x");
  await send({ text: "", images: [name] }, limit);
  expect(store.readChat(slug, "l1").at(-1)).toMatchObject({ role: "user", text: "", images: [name] });
  await send({ action: "retry" }, { text: "Nice drawing" });
  for (const r of runner.requests.slice(1)) {
    expect(r.images).toEqual([store.photoPath(slug, "l1", name)]);
    expect(r.prompt).toContain("attached 1 photo");
  }
});

test("a missing photo is refused before anything is saved", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  const events = await send({ text: "here", images: ["ffff.jpg"] });
  expect(events.map((e) => e.type)).toEqual(["error", "end"]);
  expect(chat()).toEqual([["teacher", "Welcome"]]);
});
