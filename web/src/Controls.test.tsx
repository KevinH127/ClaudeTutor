// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { emptyProgress, samplePlan } from "../../server/testing/fixtures.ts";
import type { Progress, Step, TurnInput } from "../../shared/types.ts";
import { Controls } from "./Controls.tsx";

afterEach(cleanup);
const plan = samplePlan();
const at = (step: Step | null, concepts: Progress["concepts"] = {}): Progress => ({
  ...emptyProgress(),
  concepts,
  lessons: step ? { l1: { step, recap: [], sessionId: null, summary: null } } : {},
});
function show(progress: Progress, over: { running?: boolean; unanswered?: boolean } = {}) {
  const onSend = vi.fn<(i: TurnInput) => void>();
  const onOpenLesson = vi.fn();
  render(
    <Controls plan={plan} progress={progress} lessonId="l1" running={false} unanswered={false}
      onSend={onSend} onOpenLesson={onOpenLesson} {...over} />,
  );
  return { onSend, onOpenLesson };
}
const taught = { status: "taught" as const, date: null };

test.each<[string, Progress, string, TurnInput]>([
  ["not started", at(null), "Start lesson", { action: "start" }],
  ["teaching", at({ kind: "teaching", conceptId: "c1" }), "I'm ready for the question", { action: "advance" }],
  ["question asked", at({ kind: "concept_question", conceptId: "c1", question: "Q" }), "Skip question", { action: "skip" }],
  ["concept done", at({ kind: "concept_done", conceptId: "c1" }, { c1: taught }), "Next concept", { action: "advance" }],
  ["last concept done", at({ kind: "concept_done", conceptId: "c2" }, { c1: taught, c2: taught }), "Lesson questions", { action: "advance" }],
  ["question not asked yet", at({ kind: "concept_question", conceptId: "c1", question: null }), "Continue", { action: "retry" }],
  ["summary", at({ kind: "summary" }), "Continue", { action: "retry" }],
])("%s shows the right button", async (_name, progress, label, input) => {
  const { onSend } = show(progress);
  await userEvent.click(screen.getByRole("button", { name: label }));
  expect(onSend).toHaveBeenCalledWith(input);
});

test("a finished lesson offers the next one", async () => {
  const { onOpenLesson } = show(at({ kind: "done" }));
  await userEvent.click(screen.getByRole("button", { name: "Next lesson" }));
  expect(onOpenLesson).toHaveBeenCalledWith("l2");
});

test("a message left without a reply can be continued", async () => {
  const { onSend } = show(at({ kind: "teaching", conceptId: "c1" }), { unanswered: true });
  await userEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(onSend).toHaveBeenCalledWith({ action: "retry" });
});

test("everything is disabled while Claude replies", () => {
  show(at({ kind: "teaching", conceptId: "c1" }), { running: true });
  expect(screen.getByRole("button", { name: "I'm ready for the question" })).toBeDisabled();
  expect(screen.getByRole("textbox")).toBeDisabled();
});

test("Enter sends the message, Shift+Enter adds a line", async () => {
  const { onSend } = show(at({ kind: "teaching", conceptId: "c1" }));
  await userEvent.type(screen.getByRole("textbox"), "why{Shift>}{Enter}{/Shift}so?{Enter}");
  expect(onSend).toHaveBeenCalledExactlyOnceWith({ text: "why\nso?" });
  expect(screen.getByRole("textbox")).toHaveValue("");
});

test("there is no text box before the lesson starts", () => {
  show(at(null));
  expect(screen.queryByRole("textbox")).toBeNull();
});
