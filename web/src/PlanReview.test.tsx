// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { emptyProgress, samplePlan } from "../../server/testing/fixtures.ts";
import type { CourseView, Plan } from "../../shared/types.ts";
import * as api from "./api.ts";
import { PlanReview } from "./PlanReview.tsx";

vi.mock("./api.ts");
beforeEach(() => {
  vi.mocked(api.saveDraft).mockImplementation(async (_s, _p, rev) => `${rev}+`);
  vi.mocked(api.approveDraft).mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function show(over: Partial<CourseView> = {}, draft: Plan = samplePlan(), state: "ready" | "reading" | "failed" = "ready") {
  const view: CourseView = {
    slug: "la", name: "Linear Algebra", plan: null, continueLessonId: null, progress: emptyProgress(), unassignedSlides: [],
    materials: { syllabus: true, slides: ["slides/lecture1.pdf", "slides/lecture2.pdf", "slides/lecture2b.pdf"], textbook: ["textbook/lay.pdf"] },
    draft: { state, message: state === "ready" ? "" : "The message", plan: draft, rev: "r" }, ...over,
  };
  const props = { onApproved: vi.fn(), onChanged: vi.fn(), onAddFiles: vi.fn(), onEdited: vi.fn() };
  render(<PlanReview view={view} {...props} />);
  return props;
}

test("lists unassigned slide PDFs and topics without material", () => {
  const plan = samplePlan();
  plan.lessons[0]!.slides = [];
  show({}, plan);
  expect(within(screen.getByRole("region", { name: "Not in any lesson" })).getByText("lecture1.pdf")).toBeInTheDocument();
  expect(screen.getByText("Singular value decomposition")).toBeInTheDocument();
});

test("marks what is new or removed compared with the current plan", () => {
  const draft = samplePlan();
  draft.lessons[0]!.concepts.splice(1, 1, { id: "c4", title: "Trace", goal: "g" });
  show({ plan: samplePlan() }, draft);
  expect(screen.getAllByText("New")).toHaveLength(1);
  expect(screen.getByText(/Removed: Characteristic polynomial/)).toBeInTheDocument();
});

test("a first plan doesn't mark everything as new", () => {
  show();
  expect(screen.queryByText("New")).toBeNull();
});

test("removing a concept already studied asks first", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  show({ plan: samplePlan(), progress: { ...emptyProgress(), concepts: { c1: { status: "taught", date: null } } } });
  await userEvent.click(screen.getByRole("button", { name: "Remove concept 1.1" }));
  expect(confirm).toHaveBeenCalled();
  expect(screen.getByDisplayValue("What an eigenvector is")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Remove concept 1.2" }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(screen.queryByDisplayValue("Characteristic polynomial")).toBeNull();
});

test("Approve saves edits first", async () => {
  const props = show();
  const title = screen.getByRole("textbox", { name: "Title of lesson 1" });
  await userEvent.clear(title);
  await userEvent.type(title, "Intro");
  await userEvent.click(screen.getByRole("button", { name: "Approve plan" }));
  expect(vi.mocked(api.saveDraft).mock.lastCall![1].lessons[0]!.title).toBe("Intro");
  expect(vi.mocked(api.saveDraft).mock.invocationCallOrder.at(-1)).toBeLessThan(vi.mocked(api.approveDraft).mock.invocationCallOrder[0]!);
  expect(props.onApproved).toHaveBeenCalled();
});

test("problems found when approving are shown", async () => {
  vi.mocked(api.approveDraft).mockRejectedValue(new Error("Lesson 2 has no concepts"));
  const props = show();
  await userEvent.click(screen.getByRole("button", { name: "Approve plan" }));
  expect(await screen.findByText("Lesson 2 has no concepts")).toBeInTheDocument();
  expect(props.onApproved).not.toHaveBeenCalled();
});

test("edits are saved when leaving the screen", async () => {
  show();
  await userEvent.type(screen.getByRole("textbox", { name: "Title of lesson 1" }), "!");
  cleanup();
  await expect.poll(() => vi.mocked(api.saveDraft).mock.lastCall?.[1].lessons[0]!.title).toBe("Eigenvalues!");
});

test("shows progress while reading, and offers another try after a failure", async () => {
  show({}, samplePlan(), "reading");
  expect(screen.getByText("The message…")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Approve plan" })).toBeNull();
  cleanup();
  vi.mocked(api.startDraft).mockResolvedValue(undefined);
  const props = show({}, samplePlan(), "failed");
  await userEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(api.startDraft).toHaveBeenCalledWith("la");
  expect(props.onChanged).toHaveBeenCalled();
});

test("each save and the approval name the version they are based on", async () => {
  show();
  const title = screen.getByRole("textbox", { name: "Title of lesson 1" });
  await userEvent.type(title, "!");
  await expect.poll(() => vi.mocked(api.saveDraft).mock.calls.length).toBe(1);
  await userEvent.type(title, "?");
  await userEvent.click(screen.getByRole("button", { name: "Approve plan" }));
  expect(vi.mocked(api.saveDraft).mock.calls.map((c) => c[2])).toEqual(["r", "r+"]);
  expect(api.approveDraft).toHaveBeenCalledWith("la", "r++");
});

test("closing the browser tab warns only while an edit is unsaved", async () => {
  const closing = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  show();
  expect(closing()).toBe(true);
  await userEvent.type(screen.getByRole("textbox", { name: "Title of lesson 1" }), "!");
  expect(closing()).toBe(false);
  await expect.poll(closing).toBe(true);
});

const ask = () => screen.getByRole("textbox", { name: "Ask Claude to change the plan" });

test("asking Claude to change the plan saves edits first", async () => {
  const props = show();
  await userEvent.type(screen.getByRole("textbox", { name: "Title of lesson 1" }), "!");
  await userEvent.type(ask(), "Merge lessons 1 and 2{Enter}");
  expect(api.revisePlan).toHaveBeenCalledWith("la", "Merge lessons 1 and 2", "r+");
  expect(props.onChanged).toHaveBeenCalled();
});

test("Claude's change is explained and can be undone", async () => {
  const before = samplePlan();
  before.lessons[0]!.title = "Before";
  show({ draft: { state: "ready", message: "", plan: samplePlan(), rev: "r", note: "Renamed lesson 1.", undo: before } });
  expect(screen.getByText("Renamed lesson 1.")).toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Undo this change" }));
  expect(screen.getByDisplayValue("Before")).toBeInTheDocument();
  expect(screen.queryByText("Renamed lesson 1.")).toBeNull();
  await expect.poll(() => vi.mocked(api.saveDraft).mock.lastCall?.[1].lessons[0]!.title).toBe("Before");
});

test("a request that failed is still in the box", () => {
  show({ draft: { state: "ready", message: "The plan wasn't changed.", plan: samplePlan(), rev: "r", request: "Merge them" } });
  expect(ask()).toHaveValue("Merge them");
});

test("opening an approved plan to edit starts a draft only once something changes", async () => {
  vi.mocked(api.editPlan).mockResolvedValue("new");
  const props = show({ plan: samplePlan(), draft: null });
  expect(screen.getByRole("button", { name: "Approve plan" })).toBeDisabled();
  await userEvent.click(screen.getByRole("button", { name: "Close" }));
  expect(props.onApproved).toHaveBeenCalled();
  expect(api.editPlan).not.toHaveBeenCalled();
  expect(api.discardDraft).not.toHaveBeenCalled();
  await userEvent.type(ask(), "Merge{Enter}");
  expect(api.revisePlan).toHaveBeenCalledWith("la", "Merge", "new");
  cleanup();
  const again = show({ plan: samplePlan(), draft: null });
  await userEvent.type(screen.getByRole("textbox", { name: "Title of lesson 1" }), "!");
  await userEvent.click(screen.getByRole("button", { name: "Approve plan" }));
  expect(vi.mocked(api.saveDraft).mock.lastCall![2]).toBe("new");
  expect(again.onEdited).toHaveBeenCalled();
  expect(api.approveDraft).toHaveBeenCalledWith("la", "new+");
});

test("the conversation of this edit is shown, the latest part open", async () => {
  show({ draft: { state: "ready", message: "", plan: samplePlan(), rev: "r", note: "Split lesson 2.",
    talk: [{ request: "Split it", reply: "Which lesson?" }, { request: "The second one", reply: "Split lesson 2." }] } });
  expect(screen.getByRole("status")).toHaveTextContent("The second one");
  expect(screen.getByRole("status")).toHaveTextContent("Split lesson 2.");
  expect(screen.getByRole("status")).not.toHaveTextContent("Which lesson?");
  const earlier = screen.getByText("Earlier in this edit (1)").closest("details")!;
  expect(earlier).toHaveTextContent("Split it");
  expect(earlier).toHaveTextContent("Which lesson?");
});

test("one request has nothing earlier to show", () => {
  show({ draft: { state: "ready", message: "", plan: samplePlan(), rev: "r", note: "Done.", talk: [{ request: "Split it", reply: "Done." }] } });
  expect(screen.queryByText(/Earlier in this edit/)).toBeNull();
});
