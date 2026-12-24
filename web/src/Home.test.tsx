// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test, vi } from "vitest";
import type { HomeCourse } from "../../shared/types.ts";
import * as api from "./api.ts";
import { daysUntil, Home } from "./Home.tsx";

vi.mock("./api.ts");
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const course = (name: string, more: Partial<HomeCourse> = {}): HomeCourse => ({
  slug: name.toLowerCase(), name, about: name, error: null, draft: null, covered: 2, concepts: 8, lastStudied: "2026-12-23T10:00:00Z",
  next: { lessonId: "l2", number: 2, title: "Lists", started: true, concept: "2.1 Arrays" }, review: [], exams: [], ...more,
});
const show = (...all: HomeCourse[]) => {
  vi.mocked(api.getHome).mockResolvedValue(all);
  const props = { onOpen: vi.fn(), onAddCourse: vi.fn() };
  render(<Home courses={[]} {...props} />);
  return props;
};

test("offers to continue the course studied last", async () => {
  const { onOpen } = show(course("Algorithms"), course("Biology"));
  const hero = await screen.findByRole("region", { name: "Continue studying" });
  expect(hero).toHaveTextContent("Algorithms");
  expect(hero).toHaveTextContent("2.1 Arrays");
  await userEvent.click(within(hero).getByRole("button", { name: "Continue" }));
  expect(onOpen).toHaveBeenCalledWith("algorithms", "l2");
});

test("a course that hasn't been started says Start", async () => {
  show(course("Algorithms", { lastStudied: null, covered: 0, next: { lessonId: "l1", number: 1, title: "Big-O", started: false, concept: null } }));
  expect(await screen.findByRole("button", { name: "Start" })).toBeInTheDocument();
});

test("each course has an icon, its progress, and opens", async () => {
  const { onOpen, onAddCourse } = show(course("Algorithms"), course("Biology", { draft: "ready" }));
  const card = await screen.findByRole("button", { name: "Open Algorithms" });
  expect(card.querySelector("svg")).not.toBeNull();
  expect(card).toHaveTextContent("2 of 8 concepts");
  expect(screen.getByRole("button", { name: "Open Biology" })).toHaveTextContent("New plan to review");
  await userEvent.click(card);
  expect(onOpen).toHaveBeenCalledWith("algorithms");
  await userEvent.click(screen.getByRole("button", { name: "Add a course" }));
  expect(onAddCourse).toHaveBeenCalled();
});

test("a concept to review opens at that concept", async () => {
  const { onOpen } = show(course("Algorithms", { review: [{ lessonId: "l1", conceptId: "c1", title: "1.1 Big-O" }] }));
  await userEvent.click(await screen.findByRole("button", { name: /1\.1 Big-O/ }));
  expect(onOpen).toHaveBeenCalledWith("algorithms", "l1", "c1");
});

test("shows exams that are still to come, soonest first, and nothing when there are none", async () => {
  const at = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  };
  const exam = (name: string, date: string | null) => ({ name, date, weight: "30%" });
  show(course("Algorithms", { exams: [exam("Final", at(40)), exam("Quiz", at(-2)), exam("Midterm", at(1)), exam("Test", "in week 6"), exam("Other", null)] }));
  const rows = within(await screen.findByRole("region", { name: "Coming up" })).getAllByRole("listitem");
  expect(rows.map((r) => r.textContent)).toEqual([
    expect.stringMatching(/Midterm.*Tomorrow/), expect.stringMatching(/Final.*In 40 days/), expect.stringMatching(/Test.*in week 6/),
  ]);
  cleanup();
  show(course("Algorithms"));
  await screen.findByRole("button", { name: "Open Algorithms" });
  expect(screen.queryByRole("region", { name: "Coming up" })).toBeNull();
  expect(screen.queryByRole("region", { name: "To review" })).toBeNull();
});

test("days are counted by the calendar, not by the hour", () => {
  expect(daysUntil("2027-03-15", new Date(2027, 2, 14, 23, 30))).toBe(1);
  expect(daysUntil("2027-03-14", new Date(2027, 2, 14, 23, 30))).toBe(0);
  expect(daysUntil("week 6", new Date())).toBeNull();
});

test("with no courses, explains how to begin", async () => {
  const { onAddCourse } = show();
  await userEvent.click(await screen.findByRole("button", { name: "Add your first course" }));
  expect(onAddCourse).toHaveBeenCalled();
});
