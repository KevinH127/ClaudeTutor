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
  expect(events.map((e) => e.type)).toEqual(["progress", "text", "progress", "end"]);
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

test("a concept only counts as explained once a reply to it finishes", async () => {
  await send({ action: "start" }, { text: "Partly", ...limit });
  expect(lesson().step).toMatchObject({ pending: true });
  const refused = await send({ action: "advance" });
  expect(refused).toContainEqual(expect.objectContaining({ type: "error" }));
  expect(runner.requests).toHaveLength(1);

  const events = await send({ action: "retry" }, { text: "Here is the idea" });
  expect(lesson().step).toEqual({ kind: "teaching", conceptId: "c1" });
  expect(events.findLast((e) => e.type === "progress")).toMatchObject({
    progress: { lessons: { l1: { step: { kind: "teaching", conceptId: "c1" } } } },
  });
});

test("a plan change during a reply doesn't count its new concept as explained", async () => {
  let release = () => {};
  const wait = new Promise<void>((r) => (release = r));
  const turn = send({ action: "start" }, { text: "About c1", wait });
  const p = store.readProgress(slug);
  p.lessons.l1!.step = { kind: "teaching", conceptId: "c2", pending: true };
  store.writeProgress(slug, p);
  release();
  await turn;
  expect(lesson().step).toEqual({ kind: "teaching", conceptId: "c2", pending: true });
});

test("a button pressed on an out-of-date page is refused", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  await send({ action: "advance", at: "teaching/c1" }, { text: "Q?", calls: [asks] });
  await send({ text: "answer" }, { text: "Right", calls: [correct] });
  await send({ action: "advance", at: "concept_done/c1" }, { text: "About c2" });
  const before = store.readProgress(slug);
  await expect(service.turn(slug, "l1", { action: "advance", at: "concept_done/c1" }, () => {})).rejects.toThrow(/moved on/);
  expect(store.readProgress(slug)).toEqual(before);
  expect(service.isRunning(slug, "l1")).toBe(false);
});

test("going back to an unfinished lesson makes it the current one", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  store.writeProgress(slug, { ...store.readProgress(slug), currentLessonId: "l2" });
  await send({ text: "hi" }, { text: "Hello" });
  expect(store.readProgress(slug).currentLessonId).toBe("l1");
});

test("an answer whose marking was cut off is sent again", async () => {
  await send({ action: "start" }, { text: "Welcome" });
  await send({ text: "my answer" }, { text: "You got the first", ...limit });
  expect(store.readChat(slug, "l1").at(-1)).toMatchObject({ role: "teacher", text: "You got the first", cut: true });
  await send({ action: "retry" }, { text: "You got the first part right." });
  expect(runner.requests[2]!.prompt).toMatch(/^my answer\n\n\[App\] /);
  expect(store.readChat(slug, "l1").at(-1)).not.toHaveProperty("cut");
  await send({ action: "retry" }, { text: "Anything else?" });
  expect(runner.requests[3]!.prompt).not.toContain("my answer");
});

test.each(["Correct. Next:", undefined])("an answer that was recorded before a reply was cut off isn't sent again (%s)", async (text) => {
  const p = store.readProgress(slug);
  p.lessons.l1 = {
    step: { kind: "lesson_question", number: 1, question: "First?", conceptIds: ["c1"] }, recap: [], sessionId: "s", summary: null,
  };
  store.writeProgress(slug, p);
  const second: Call = { name: "ask_question", input: { question: "Second?", conceptIds: ["c1"] } };
  await send({ text: "answer to first" }, { text, calls: text ? [correct, second] : [correct], ...limit });
  await send({ action: "retry" }, { text: "Go on", calls: text ? [] : [second] });
  expect(runner.requests[1]!.prompt).not.toContain("answer to first");
  expect(lesson().step).toMatchObject({ number: 2, question: "Second?" });
  expect(store.readProgress(slug).results).toHaveLength(1);
});

/** c1 is taught and c2's question is waiting. */
function atSecondQuestion() {
  const p = store.readProgress(slug);
  p.currentLessonId = "l1";
  p.concepts = { c1: { status: "needs_review", date: null }, c2: { status: "in_progress", date: null } };
  p.results = [{ lessonId: "l1", conceptIds: ["c1"], scope: "concept", question: "Old Q", outcome: "incorrect", note: "forgot v is nonzero", flagged: ["c1"], date: "2026-12-23" }];
  p.lessons.l1 = { step: { kind: "concept_question", conceptId: "c2", question: "Main Q" }, recap: [], sessionId: "s", summary: null };
  store.writeProgress(slug, p);
}

test("going back explains the old concept again, knowing what went wrong", async () => {
  atSecondQuestion();
  await send({ action: "review", conceptId: "c1", how: "explain", at: "concept_question/c2" }, { text: "Another way to see it" });
  const { prompt } = runner.requests[0]!;
  expect(prompt).toContain("What an eigenvector is");
  expect(prompt).toContain("forgot v is nonzero");
  expect(prompt).not.toContain("Main Q");
  expect(lesson().review).toEqual({ kind: "teaching", conceptId: "c1" });
  expect(store.readChat(slug, "l1").at(-1)!.step).toBe("review/teaching/c1");
});

test("a new question on an old concept avoids earlier ones, and returning needs no reply from Claude", async () => {
  atSecondQuestion();
  await send({ action: "review", conceptId: "c1", how: "question" }, { calls: [asks] });
  expect(runner.requests[0]!.prompt).toContain("Old Q");
  await send({ text: "my answer" }, { text: "Right.", calls: [correct] });
  expect(store.readProgress(slug).concepts.c1!.status).toBe("taught");
  const events = await send({ action: "back", at: "review/concept_done/c1" });
  expect(events.map((e) => e.type)).toEqual(["progress", "end"]);
  expect(lesson().step).toMatchObject({ question: "Main Q" });
  expect(runner.requests).toHaveLength(2);
});

test("an unanswered message from going back is never sent as the answer to the lesson's question", async () => {
  atSecondQuestion();
  await send({ action: "review", conceptId: "c1", how: "question" }, { calls: [asks] });
  await send({ text: "answer about c1" }, limit);
  await send({ action: "back" });
  await send({ action: "retry" }, { text: "Take your time." });
  expect(runner.requests.at(-1)!.prompt).not.toContain("answer about c1");
});

test("a page showing another place can't start or end going back", async () => {
  atSecondQuestion();
  await expect(send({ action: "review", conceptId: "c1", how: "explain", at: "teaching/c2" })).rejects.toThrow(BusyError);
  await send({ action: "review", conceptId: "c1", how: "explain" }, { text: "Again" });
  await expect(send({ action: "skip", at: "concept_question/c2" })).rejects.toThrow(BusyError);
});

test("a new explanation that never arrived can be asked for again, without losing the lesson's place", async () => {
  atSecondQuestion();
  await send({ action: "review", conceptId: "c1", how: "explain" }, limit);
  expect(lesson().review).toEqual({ kind: "teaching", conceptId: "c1", pending: true });
  await send({ action: "retry" }, { text: "Another way" });
  expect(runner.requests[1]!.prompt).toContain("in a different way from before");
  expect(lesson().review).toEqual({ kind: "teaching", conceptId: "c1" });
  await send({ action: "back" });
  expect(lesson().step).toMatchObject({ kind: "concept_question", conceptId: "c2", question: "Main Q" });
});

test("the student can ask for the question or to return by typing", async () => {
  atSecondQuestion();
  await send({ action: "review", conceptId: "c1", how: "explain" }, { text: "Again" });
  await send({ text: "ready for a question" }, { calls: [{ name: "advance" }, asks] });
  expect(lesson().review).toMatchObject({ kind: "concept_question", question: "Q?" });
  await send({ text: "answer" }, { text: "Right", calls: [correct] });
  await send({ text: "back to the lesson" }, { text: "Welcome back", calls: [{ name: "advance" }] });
  expect(lesson().review).toBeUndefined();
  expect(lesson().step).toMatchObject({ question: "Main Q" });
});
