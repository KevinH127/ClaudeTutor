// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { emptyProgress, samplePlan } from "../../server/testing/fixtures.ts";
import type { Step } from "../../shared/types.ts";
import { Controls } from "./Controls.tsx";
import { LessonProgress } from "./LessonProgress.tsx";

afterEach(cleanup);
function setup(step: Step, titles: [string, string], taught: string[] = []) {
  const plan = samplePlan();
  plan.lessons[0]!.concepts.forEach((c, i) => (c.title = titles[i]!));
  const progress = {
    ...emptyProgress(),
    concepts: Object.fromEntries(taught.map((id) => [id, { status: "taught" as const, date: null }])),
    lessons: { l1: { step, recap: [], sessionId: null, summary: null } },
  };
  return { plan, progress };
}
const bar = (...args: Parameters<typeof setup>) => {
  const { plan, progress } = setup(...args);
  return render(<LessonProgress lesson={plan.lessons[0]!} progress={progress} />).container;
};
const button = (...args: Parameters<typeof setup>) => {
  const { plan, progress } = setup(...args);
  render(<Controls plan={plan} progress={progress} lessonId="l1" running={false} unanswered={false}
    onSend={async () => true} onOpenLesson={() => {}} onUpload={async () => ""} photoUrl={() => ""} />);
};

test("a lesson with problems has no segments for lesson questions", () => {
  const step: Step = { kind: "concept_question", conceptId: "c2", question: "Q" };
  expect(bar(step, ["Joins", "LeetCode: X"]).querySelectorAll(".segments i")).toHaveLength(2);
  expect(screen.getByText("Concept 2 of 2 · Practice problem")).toBeInTheDocument();
  cleanup();
  expect(bar(step, ["Joins", "Self joins"]).querySelectorAll(".segments i")).toHaveLength(4);
  expect(screen.getByText("Concept 2 of 2 · Exam question")).toBeInTheDocument();
});

test.each<[string, Step, [string, string], string[], string]>([
  ["a problem comes next", { kind: "concept_done", conceptId: "c1" }, ["Joins", "LeetCode: X"], ["c1"], "Next problem"],
  ["a build task comes next", { kind: "concept_done", conceptId: "c1" }, ["Joins", "Build: X"], ["c1"], "Next task"],
  ["the last problem is done", { kind: "concept_done", conceptId: "c2" }, ["Joins", "LeetCode: X"], ["c1", "c2"], "Finish lesson"],
  ["a problem is waiting", { kind: "concept_question", conceptId: "c2", question: "Q" }, ["Joins", "LeetCode: X"], ["c1"], "Skip problem"],
  ["a task is waiting", { kind: "concept_question", conceptId: "c2", question: "Q" }, ["Joins", "Build: X"], ["c1"], "Skip task"],
])("the button when %s", (_, step, titles, taught, label) => {
  button(step, titles, taught);
  expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
});
