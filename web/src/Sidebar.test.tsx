// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import { emptyProgress, samplePlan } from "../../server/testing/fixtures.ts";
import type { CourseView } from "../../shared/types.ts";
import { Sidebar } from "./Sidebar.tsx";

afterEach(cleanup);
const view: CourseView = {
  slug: "la", name: "Linear Algebra", plan: samplePlan(), draft: null, materials: { syllabus: true, slides: [], textbook: [] }, unassignedSlides: [], continueLessonId: "l1",
  progress: {
    ...emptyProgress(),
    currentLessonId: "l1",
    concepts: { c1: { status: "needs_review", date: null }, c2: { status: "in_progress", date: null } },
    lessons: { l1: { step: { kind: "teaching", conceptId: "c2" }, recap: [], sessionId: null, summary: null } },
  },
};
const courses = [
  { slug: "la", name: "Linear Algebra", error: null },
  { slug: "bio", name: "Biology", error: "course.md has a problem" },
];
function show() {
  const props = { onOpenCourse: vi.fn(), onOpenLesson: vi.fn(), onAddCourse: vi.fn(), onAddMaterials: vi.fn() };
  render(<Sidebar courses={courses} view={view} lessonId="l1" {...props} />);
  return props;
}

test("numbers lessons and concepts, and shows how each went", () => {
  show();
  expect(screen.getByText("1.1 What an eigenvector is").closest("li")).toHaveTextContent("!");
  expect(screen.getByText("1.2 Characteristic polynomial").closest("li")).toHaveTextContent("▶");
  expect(screen.getByRole("button", { name: /2\. Diagonalization/ })).toBeInTheDocument();
});

test("Continue opens the lesson to continue", async () => {
  const props = show();
  await userEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(props.onOpenLesson).toHaveBeenCalledWith("l1");
});

test("a broken course says what is wrong", () => {
  show();
  expect(screen.getByText("course.md has a problem")).toBeInTheDocument();
});

test("a plan waiting for review can be opened, without blocking lessons", async () => {
  const onReview = vi.fn();
  const waiting = { ...view, draft: { state: "ready" as const, message: "", plan: samplePlan(), rev: "r" } };
  render(<Sidebar courses={courses} view={waiting} lessonId="l1" onOpenCourse={vi.fn()} onOpenLesson={vi.fn()} onReview={onReview} />);
  expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Review new plan" }));
  expect(onReview).toHaveBeenCalled();
});

test("covered and current concepts can be opened, later ones can't", async () => {
  const onOpenConcept = vi.fn();
  const later = structuredClone(view);
  later.plan!.lessons[0]!.concepts.push({ id: "c9", title: "Later", goal: "" });
  render(<Sidebar courses={courses} view={later} lessonId="l1" onOpenCourse={vi.fn()} onOpenLesson={vi.fn()} onOpenConcept={onOpenConcept} />);
  await userEvent.click(screen.getByRole("button", { name: "1.1 What an eigenvector is" }));
  expect(onOpenConcept).toHaveBeenCalledWith("c1");
  expect(screen.getByRole("button", { name: "1.2 Characteristic polynomial" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "1.3 Later" })).toBeNull();
});
