import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import { CourseStore } from "../course/store.ts";
import { applyEvent, type LessonEvent } from "../lesson/machine.ts";
import { samplePlan } from "../testing/fixtures.ts";
import { teacherTools, type TurnContext } from "./teacherTools.ts";

let store: CourseStore;
let slug: string;
beforeEach(() => {
  store = new CourseStore(mkdtempSync(join(tmpdir(), "tools-")));
  slug = store.create("Linear Algebra");
  store.writePlan(slug, samplePlan());
  play({ type: "start" }, { type: "explained", conceptId: "c1" });
});

function play(...events: LessonEvent[]) {
  for (const e of events) {
    const r = applyEvent(samplePlan(), store.readProgress(slug), "l1", e, "2026-12-23");
    if (!r.ok) throw new Error(r.reason);
    store.writeProgress(slug, r.progress);
  }
}
function turn(over: Partial<TurnContext> = {}) {
  const ctx = { store, slug, lessonId: "l1", userTyped: true, onShowPage: vi.fn(), onProgress: vi.fn(), onQuestion: vi.fn(), ...over };
  const tools = teacherTools(ctx);
  const call = async (name: string, input: object = {}) => {
    const r = await tools.find((t) => t.name === name)!.handler(input as never, {});
    return { text: (r.content[0] as { text: string }).text, isError: r.isError ?? false };
  };
  return { ctx, call };
}
const step = () => store.readProgress(slug).lessons.l1!.step;
const asked: LessonEvent = { type: "question_asked", question: "Q?", conceptIds: ["c1"] };

test("advance moves on when the user typed, and returns the next instruction", async () => {
  const { ctx, call } = turn();
  const r = await call("advance");
  expect(r.isError).toBe(false);
  expect(r.text).toContain("exactly one exam-style question");
  expect(step().kind).toBe("concept_question");
  expect(ctx.onProgress).toHaveBeenCalledWith(store.readProgress(slug));
});

test("advance is refused on a button turn", async () => {
  expect((await turn({ userTyped: false }).call("advance")).isError).toBe(true);
  expect(step().kind).toBe("teaching");
});

test("advance is refused the second time in one turn", async () => {
  play({ type: "advance" }, asked, { type: "answer_recorded", correct: true, note: "", flag: [] });
  const { call } = turn();
  expect((await call("advance")).isError).toBe(false);
  expect((await call("advance")).isError).toBe(true);
  expect(step()).toEqual({ kind: "teaching", conceptId: "c2", pending: true });
});

test("advance is refused in the same turn as record_answer", async () => {
  play({ type: "advance" }, asked);
  const { call } = turn();
  expect((await call("record_answer", { correct: true, note: "", flag: [] })).isError).toBe(false);
  expect((await call("advance")).isError).toBe(true);
  expect(step().kind).toBe("concept_done");
});

test("a question can be asked in the same turn as advance", async () => {
  const { ctx, call } = turn();
  await call("advance");
  expect((await call("ask_question", { question: "Q?", conceptIds: ["c1"] })).isError).toBe(false);
  expect(step()).toMatchObject({ kind: "concept_question", question: "Q?" });
  expect(ctx.onQuestion).toHaveBeenCalledExactlyOnceWith("Q?");
  expect((await call("ask_question", { question: "Another?", conceptIds: ["c1"] })).isError).toBe(true);
  expect(ctx.onQuestion).toHaveBeenCalledOnce();
});

test("a refused call changes nothing", async () => {
  const file = join(store.dir(slug), "progress.md");
  const before = readFileSync(file, "utf8");
  const { ctx, call } = turn();
  expect((await call("record_answer", { correct: true, note: "", flag: [] })).isError).toBe(true);
  expect(readFileSync(file, "utf8")).toBe(before);
  expect(ctx.onProgress).not.toHaveBeenCalled();
});

test("show_page only opens this lesson's files", async () => {
  const { ctx, call } = turn();
  expect((await call("show_page", { file: "materials/slides/lecture1.pdf", page: 3 })).isError).toBe(false);
  expect(ctx.onShowPage).toHaveBeenCalledWith("slides/lecture1.pdf", 3);
  expect((await call("show_page", { file: "slides/lecture2.pdf", page: 1 })).isError).toBe(true);
});
