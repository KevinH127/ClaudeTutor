// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { emptyProgress, samplePlan } from "../../server/testing/fixtures.ts";
import type { ChatMessage, CourseView, Progress, Step, TurnEvent } from "../../shared/types.ts";
import * as api from "./api.ts";
import { App } from "./App.tsx";

vi.mock("./PdfViewer.tsx", () => ({ PdfViewer: () => null }));
vi.mock("./api.ts", async (original) => {
  const real = await original<typeof api>();
  return {
    ...Object.fromEntries(Object.keys(real).map((k) => [k, vi.fn()])),
    NotSentError: real.NotSentError,
  };
});

const progressAt = (step: Step | null): Progress => ({
  ...emptyProgress(),
  currentLessonId: step && "l1",
  lessons: step ? { l1: { step, recap: [], sessionId: null, summary: null } } : {},
});
const course = (slug: string, progress: Progress): CourseView => ({
  slug, name: slug, plan: samplePlan(), progress, draft: null, continueLessonId: "l1", unassignedSlides: [],
  materials: { syllabus: true, slides: [], textbook: [] },
});
let courses: Record<string, CourseView>;
let messages: ChatMessage[];
beforeEach(() => {
  localStorage.clear();
  courses = { A: course("A", progressAt({ kind: "teaching", conceptId: "c1" })), B: course("B", progressAt(null)) };
  messages = [{ role: "teacher", text: "Welcome", at: "1" }];
  vi.mocked(api.getStatus).mockResolvedValue({ login: "Claude plan", poppler: true });
  vi.mocked(api.getUsage).mockResolvedValue({ fiveHour: { percent: 44, resetsAt: null }, week: null });
  vi.mocked(api.getCourses).mockResolvedValue(["A", "B"].map((slug) => ({ slug, name: slug, error: null })));
  vi.mocked(api.getCourse).mockImplementation(async (slug) => courses[slug]!);
  vi.mocked(api.getHome).mockImplementation(async () =>
    ["A", "B"].map((slug) => ({
      slug, name: slug, about: "", error: null, draft: null, covered: 1, concepts: 3, lastStudied: "1", exams: [],
      next: { lessonId: "l1", number: 1, title: "Eigenvalues", started: true, concept: null },
      review: slug === "A" ? [{ lessonId: "l1", conceptId: "c1", title: "1.1 What an eigenvector is" }] : [],
    })));
  vi.mocked(api.getSideChat).mockResolvedValue({ messages: [], running: false });
  vi.mocked(api.getChat).mockImplementation(async (slug) => ({ messages: slug === "A" ? messages : [], running: false }));
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const open = async (name: string) => userEvent.click(await screen.findByRole("button", { name }));

test("a reply still running in one course doesn't change another", async () => {
  let emit!: (e: TurnEvent) => void;
  vi.mocked(api.sendTurn).mockImplementation((_s, _l, _i, onEvent) => {
    emit = onEvent;
    return new Promise(() => {});
  });
  render(<App />);
  await open("A");
  await open("I'm ready for the question");
  await open("B");
  await screen.findByRole("button", { name: "Start lesson" });
  act(() => emit({ type: "progress", progress: progressAt({ kind: "concept_question", conceptId: "c1", question: "Q" }) }));
  expect(screen.getByRole("button", { name: "Start lesson" })).toBeInTheDocument();
});

test("a message that never arrived goes back in the box instead of looking sent", async () => {
  vi.mocked(api.sendTurn).mockRejectedValue(new api.NotSentError("Couldn't reach the app.", 0));
  render(<App />);
  await open("A");
  await screen.findByText("Welcome");
  await userEvent.type(screen.getByRole("textbox"), "my answer{Enter}");
  expect(await screen.findByText("Couldn't reach the app.")).toBeInTheDocument();
  expect(screen.getByRole("textbox")).toHaveValue("my answer");
  expect(document.querySelectorAll(".student")).toHaveLength(0);
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

test("a page that is out of date catches up", async () => {
  render(<App />);
  await open("A");
  await screen.findByText("Welcome");
  vi.mocked(api.sendTurn).mockRejectedValue(new api.NotSentError("This lesson has moved on.", 409));
  courses.A = course("A", progressAt({ kind: "concept_question", conceptId: "c1", question: "Q" }));
  messages = [...messages, { role: "teacher", text: "Here is Q", at: "2" }];
  await open("I'm ready for the question");
  expect(await screen.findByText("Here is Q")).toBeInTheDocument();
  expect(await screen.findByRole("button", { name: "Skip question" })).toBeInTheDocument();
  expect(screen.getByText("This lesson has moved on.")).toBeInTheDocument();
});

test("Continue follows progress made since the course was opened", async () => {
  vi.mocked(api.sendTurn).mockImplementation(async (_s, _l, _i, onEvent) =>
    onEvent({ type: "progress", progress: progressAt({ kind: "done" }) }));
  render(<App />);
  await open("A");
  await open("I'm ready for the question");
  await open("Continue lesson 2");
  expect(await screen.findByRole("heading", { name: /Lesson 2/ })).toBeInTheDocument();
});

test("a reply that was cut off can still be continued after reopening the page", async () => {
  messages = [{ role: "user", text: "my answer", at: "1" }, { role: "teacher", text: "You got", at: "2", cut: true }];
  render(<App />);
  await open("A");
  await screen.findByText("You got");
  expect(screen.getByRole("button", { name: "Continue" })).toBeInTheDocument();
});

test("opening the review that is already open keeps edits still being typed", async () => {
  courses.A = { ...courses.A!, draft: { state: "ready", message: "", plan: samplePlan(), rev: "r" } };
  vi.mocked(api.saveDraft).mockResolvedValue("r2");
  render(<App />);
  await open("A");
  await open("Review new plan");
  await userEvent.type(await screen.findByRole("textbox", { name: "Title of lesson 1" }), "!");
  courses.A = { ...courses.A!, draft: { ...courses.A!.draft!, rev: "r1" } };
  await open("Review new plan");
  expect(screen.getByRole("textbox", { name: "Title of lesson 1" })).toHaveValue("Eigenvalues!");
});

test("the notice that Claude is still replying goes away once the reply is shown", async () => {
  render(<App />);
  await open("A");
  await screen.findByText("Welcome");
  vi.mocked(api.sendTurn).mockRejectedValue(new api.NotSentError("Claude is still replying in this lesson.", 409));
  vi.mocked(api.getChat).mockResolvedValueOnce({ messages, running: true });
  await userEvent.type(screen.getByRole("textbox"), "hi{Enter}");
  expect(await screen.findByText("Claude is still replying in this lesson.")).toBeInTheDocument();
  await expect.poll(() => screen.queryByText("Claude is still replying in this lesson."), { timeout: 4000 }).toBeNull();
});

test("approving a first plan opens its first lesson", async () => {
  const draft = { state: "ready" as const, message: "", plan: samplePlan(), rev: "r" };
  courses.A = { ...courses.A!, plan: null, progress: progressAt(null), draft };
  vi.mocked(api.approveDraft).mockImplementation(async () => {
    courses.A = course("A", progressAt(null));
  });
  render(<App />);
  await open("A");
  await open("Approve plan");
  expect(await screen.findByRole("button", { name: "Start lesson" })).toBeInTheDocument();
});

test("a cut reply that asked a new question leaves that question open", async () => {
  vi.mocked(api.sendTurn).mockImplementation(async (_s, _l, _i, onEvent) => {
    onEvent({ type: "text", delta: "Second?" });
    onEvent({ type: "progress", progress: progressAt({ kind: "lesson_question", number: 2, question: "Second?", conceptIds: ["c1"] }) });
    onEvent({ type: "error", reason: "limit", message: "Limit" });
    return undefined;
  });
  render(<App />);
  await open("A");
  await screen.findByText("Welcome");
  await userEvent.type(screen.getByRole("textbox"), "answer{Enter}");
  expect(await screen.findByRole("button", { name: "Skip question" })).toBeInTheDocument();
});

test("usage is shown, and checked again after each reply", async () => {
  vi.mocked(api.sendTurn).mockResolvedValue(undefined);
  render(<App />);
  expect(await screen.findByRole("meter", { name: "5-hour limit" })).toHaveAttribute("aria-valuenow", "44");
  await open("A");
  await screen.findByText("Welcome");
  vi.mocked(api.getUsage).mockResolvedValue({ fiveHour: { percent: 46, resetsAt: null }, week: null });
  await open("I'm ready for the question");
  await expect.poll(() => screen.getByRole("meter", { name: "5-hour limit" }).getAttribute("aria-valuenow")).toBe("46");
});

test("the lesson shows how far along it is", async () => {
  render(<App />);
  await open("A");
  expect(await screen.findByText("Concept 1 of 2 · Learning")).toBeInTheDocument();
});

test("the divider between chat and slides can be moved with the keyboard, and stays there", async () => {
  courses.A!.plan!.lessons[0]!.slides = ["slides/lecture1.pdf"];
  render(<App />);
  await open("A");
  const divider = await screen.findByRole("separator");
  const before = Number(divider.getAttribute("aria-valuenow"));
  divider.focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(Number(divider.getAttribute("aria-valuenow"))).toBeGreaterThan(before);
  const moved = divider.getAttribute("aria-valuenow");
  cleanup();
  render(<App />);
  await open("A");
  expect(await screen.findByRole("separator")).toHaveAttribute("aria-valuenow", moved);
});

test("the course list can be closed, stays closed, and comes back", async () => {
  render(<App />);
  await open("Hide course list");
  expect(screen.queryByRole("navigation")).toBeNull();
  cleanup();
  render(<App />);
  expect(screen.queryByRole("navigation")).toBeNull();
  await open("Show course list");
  expect(screen.getByRole("navigation")).toBeInTheDocument();
});

test("the slides can be closed without losing a half-typed answer, and stay closed", async () => {
  courses.A!.plan!.lessons[0]!.slides = ["slides/lecture1.pdf"];
  render(<App />);
  await open("A");
  await screen.findByText("Welcome");
  await userEvent.type(screen.getByRole("textbox"), "half an ans");
  await open("Hide slides");
  expect(screen.queryByRole("separator")).toBeNull();
  expect(screen.getByRole("textbox")).toHaveValue("half an ans");
  cleanup();
  render(<App />);
  await open("A");
  await open("Show slides");
  expect(screen.getByRole("separator")).toBeInTheDocument();
});

test("a lesson without slides has no slides button", async () => {
  courses.A!.plan!.lessons[0]!.slides = [];
  courses.A!.plan!.lessons[0]!.textbook = [];
  render(<App />);
  await open("A");
  await screen.findByText("Welcome");
  expect(screen.queryByRole("button", { name: /slides/ })).toBeNull();
});

const secondConcept = (): Progress => ({
  ...progressAt({ kind: "teaching", conceptId: "c2" }),
  concepts: { c1: { status: "needs_review", date: null }, c2: { status: "in_progress", date: null } },
});

test("rereading an old concept uses nothing, and going back returns to the lesson", async () => {
  courses.A = course("A", secondConcept());
  messages = [{ role: "teacher", text: "Welcome", at: "1", step: "teaching/c1" }, { role: "teacher", text: "Second", at: "2", step: "teaching/c2" }];
  render(<App />);
  await open("A");
  await screen.findByText("Second");
  await open("1.1 What an eigenvector is");
  expect(screen.getByText("Looking back at 1.1")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "I'm ready for the question" })).toBeNull();
  await open("Back to 1.2");
  expect(screen.queryByText("Looking back at 1.1")).toBeNull();
  expect(screen.getByRole("button", { name: "I'm ready for the question" })).toBeInTheDocument();
  expect(api.sendTurn).not.toHaveBeenCalled();
});

test("a new question on an old concept, then back to the lesson", async () => {
  courses.A = course("A", secondConcept());
  const during = secondConcept();
  during.lessons.l1!.review = { kind: "concept_done", conceptId: "c1" };
  vi.mocked(api.sendTurn).mockImplementation(async (_s, _l, input, onEvent) => {
    onEvent({ type: "progress", progress: "action" in input && input.action === "back" ? secondConcept() : during });
  });
  render(<App />);
  await open("A");
  await open("1.1 What an eigenvector is");
  await open("New question");
  expect(vi.mocked(api.sendTurn).mock.calls[0]![2]).toEqual({ action: "review", conceptId: "c1", how: "question", at: "teaching/c2" });
  expect(await screen.findByText("Going over 1.1 again")).toBeInTheDocument();
  await open("Back to 1.2");
  expect(vi.mocked(api.sendTurn).mock.calls[1]![2]).toEqual({ action: "back", at: "review/concept_done/c1" });
  await expect.poll(() => screen.queryByText("Going over 1.1 again")).toBeNull();
});

test("a message left unanswered while going back isn't offered again in the lesson", async () => {
  courses.A = course("A", secondConcept());
  messages = [{ role: "user", text: "about c1", at: "1", step: "review/concept_question/c1" }];
  render(<App />);
  await open("A");
  await screen.findByText("about c1");
  expect(await screen.findByRole("button", { name: "I'm ready for the question" })).toBeInTheDocument();
});

test("clicking the lesson ends rereading, and so does opening another course", async () => {
  courses.A = course("A", secondConcept());
  render(<App />);
  await open("A");
  await open("1.1 What an eigenvector is");
  await open("1. Eigenvalues");
  expect(screen.queryByText("Looking back at 1.1")).toBeNull();
  await open("1.1 What an eigenvector is");
  await open("B");
  await open("A");
  await screen.findByText("Welcome");
  expect(screen.queryByText("Looking back at 1.1")).toBeNull();
});

test("deleting the open course asks first, then closes it", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  render(<App />);
  await open("A");
  await open("Delete A");
  expect(api.deleteCourse).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  vi.mocked(api.getCourses).mockResolvedValue([{ slug: "B", name: "B", error: null }]);
  await open("Delete A");
  expect(api.deleteCourse).toHaveBeenCalledWith("A");
  expect(await screen.findByRole("heading", { name: "Your courses" })).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "A" })).toBeNull();
});

test("a course that couldn't be deleted stays open", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.mocked(api.deleteCourse).mockRejectedValue(new Error("Claude is still replying."));
  render(<App />);
  await open("A");
  await open("Delete A");
  expect(await screen.findByText("Claude is still replying.")).toBeInTheDocument();
  expect(screen.getByText("Welcome")).toBeInTheDocument();
});

test("editing an approved plan, then leaving without a change, leaves nothing waiting", async () => {
  render(<App />);
  await open("A");
  await open("Edit plan");
  await screen.findByRole("textbox", { name: "Ask Claude to change the plan" });
  await open("Continue lesson 1");
  await screen.findByText("Welcome");
  expect(api.editPlan).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Edit plan" })).toBeInTheDocument();
});

test("a change made to an approved plan is waiting after going back to the lesson", async () => {
  vi.mocked(api.editPlan).mockResolvedValue("new");
  vi.mocked(api.saveDraft).mockResolvedValue("new2");
  render(<App />);
  await open("A");
  await open("Edit plan");
  await userEvent.type(await screen.findByRole("textbox", { name: "Title of lesson 1" }), "!");
  await open("Continue lesson 1");
  expect(await screen.findByRole("button", { name: "Review new plan" })).toBeInTheDocument();
});

test("the side chat answers without touching the lesson", async () => {
  vi.mocked(api.askSide).mockImplementation(async (_s, _l, _t, onEvent) => onEvent({ type: "text", delta: "Q is the states." }));
  render(<App />);
  await open("A");
  await screen.findByText("Welcome");
  await userEvent.type(screen.getByRole("textbox", { name: "Message" }), "half an ans");
  await open("Side chat");
  await userEvent.type(screen.getByRole("textbox", { name: "Side question" }), "What is Q?{Enter}");
  expect(await screen.findByText("Q is the states.")).toBeInTheDocument();
  expect(vi.mocked(api.askSide).mock.calls[0]!.slice(0, 3)).toEqual(["A", "l1", "What is Q?"]);
  expect(api.sendTurn).not.toHaveBeenCalled();
  expect(screen.getByRole("textbox", { name: "Message" })).toHaveValue("half an ans");
  await open("Close side chat");
  expect(screen.queryByText("Q is the states.")).toBeNull();
});

test("a side question that failed goes back in the box", async () => {
  vi.mocked(api.askSide).mockImplementation(async (_s, _l, _t, onEvent) => onEvent({ type: "error", reason: "limit", message: "Limit reached" }));
  render(<App />);
  await open("A");
  await open("Side chat");
  await userEvent.type(screen.getByRole("textbox", { name: "Side question" }), "What is Q?{Enter}");
  expect(await screen.findByText("Limit reached")).toBeInTheDocument();
  expect(screen.getByRole("textbox", { name: "Side question" })).toHaveValue("What is Q?");
});

test("the side chat shares its place with the slides", async () => {
  courses.A!.plan!.lessons[0]!.slides = ["slides/lecture1.pdf"];
  render(<App />);
  await open("A");
  await open("Side chat");
  await open("Show slides");
  expect(screen.queryByRole("textbox", { name: "Side question" })).toBeNull();
  expect(screen.getByRole("button", { name: "Hide slides" })).toBeInTheDocument();
});

test("a side answer still being written when the page was closed is picked up", async () => {
  vi.mocked(api.getSideChat)
    .mockResolvedValueOnce({ messages: [{ role: "user", text: "Q?", at: "1" }], running: true })
    .mockResolvedValue({ messages: [{ role: "user", text: "Q?", at: "1" }, { role: "teacher", text: "States.", at: "2" }], running: false });
  render(<App />);
  await open("A");
  await open("Side chat");
  expect(await screen.findByText("Q?")).toBeInTheDocument();
  expect(await screen.findByText("States.", {}, { timeout: 4000 })).toBeInTheDocument();
});

test("deleting another course leaves the open one alone", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  render(<App />);
  await open("A");
  await screen.findByText("Welcome");
  await open("Delete B");
  expect(api.deleteCourse).toHaveBeenCalledWith("B");
  expect(screen.getByText("Welcome")).toBeInTheDocument();
});

test("the app opens on the home page, and Home comes back to it", async () => {
  render(<App />);
  await open("Open A");
  await screen.findByText("Welcome");
  expect(screen.queryByRole("heading", { name: "Your courses" })).toBeNull();
  await open("Home");
  expect(await screen.findByRole("heading", { name: "Your courses" })).toBeInTheDocument();
  expect(screen.queryByText("Welcome")).toBeNull();
  // Also with the course list closed.
  await open("Open A");
  await screen.findByText("Welcome");
  await open("Hide course list");
  await open("Home");
  expect(await screen.findByRole("heading", { name: "Your courses" })).toBeInTheDocument();
});

test("reviewing from the home page goes straight to that concept", async () => {
  courses.A = course("A", secondConcept());
  render(<App />);
  await userEvent.click(await screen.findByRole("button", { name: /1\.1 What an eigenvector is/ }));
  expect(await screen.findByText("Looking back at 1.1")).toBeInTheDocument();
});
