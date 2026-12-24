import { expect, test } from "vitest";
import type { ChatMessage } from "./types.ts";
import { samplePlan } from "../server/testing/fixtures.ts";
import { conceptStart, topicHeadings } from "./lesson.ts";

const lesson = samplePlan().lessons[0]!;
const m = (step?: string, text = ""): ChatMessage => ({ role: "teacher", text, at: "", ...(step ? { step } : {}) });

test("headings mark where each concept starts and where the chat goes back", () => {
  const steps = ["teaching/c1", "concept_done/c1", "teaching/c2", "review/teaching/c1", "teaching/c2", "lesson_question/1", "lesson_question/2", "done"];
  expect(topicHeadings(lesson, 1, steps.map((s) => m(s)))).toEqual([
    "1.1 What an eigenvector is", null, "1.2 Characteristic polynomial", "Back to 1.1 What an eigenvector is",
    "Back to 1.2 Characteristic polynomial", "Lesson questions", null, null,
  ]);
});

test("a concept is found where it was first taught, also in chats saved before places were", () => {
  expect(conceptStart(lesson, "c2", [m("teaching/c1"), m("teaching/c2"), m("review/teaching/c1")], [])).toBe(1);
  const old = [m(), m(undefined, "Q one"), m(), m(undefined, "Here:\n\nQ  two"), m("review/teaching/c1"), m("review/teaching/c2")];
  const asked = [{ conceptId: "c1", question: "Q one" }, { conceptId: "c2", question: "Q two" }];
  expect(conceptStart(lesson, "c1", old, asked)).toBe(0);
  expect(conceptStart(lesson, "c2", old, asked)).toBe(3);
  expect(conceptStart(lesson, "c2", [m()], [])).toBe(-1);
});
