// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { emptyProgress, samplePlan } from "../../server/testing/fixtures.ts";
import type { CourseView } from "../../shared/types.ts";
import { AddCourse } from "./AddCourse.tsx";
import * as api from "./api.ts";

vi.mock("./api.ts");
beforeEach(() => {
  vi.mocked(api.createCourse).mockResolvedValue("bio");
  vi.mocked(api.uploadFile).mockResolvedValue("saved");
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});
const pdf = (name: string) => new File(["%PDF"], name, { type: "application/pdf" });
const build = () => screen.getByRole("button", { name: "Build the plan" });
const onCreated = vi.fn();
const show = (view: CourseView | null = null) => {
  const onStarted = vi.fn();
  render(<AddCourse view={view} onStarted={onStarted} onCreated={onCreated} />);
  return onStarted;
};

test("needs a name and a syllabus; slides and textbook are optional", async () => {
  const onStarted = show();
  expect(build()).toBeDisabled();
  await userEvent.type(screen.getByLabelText("Course name"), "Biology");
  expect(build()).toBeDisabled();
  await userEvent.upload(screen.getByLabelText("Syllabus PDF"), pdf("s.pdf"));
  await userEvent.click(build());
  expect(api.createCourse).toHaveBeenCalledWith("Biology");
  expect(api.uploadFile).toHaveBeenCalledWith("bio", "syllabus", expect.any(File), false, false);
  expect(onCreated).toHaveBeenCalled();
  expect(api.startDraft).toHaveBeenCalledWith("bio");
  expect(onStarted).toHaveBeenCalledWith("bio");
});

test("the syllabus can be pasted", async () => {
  show();
  await userEvent.type(screen.getByLabelText("Course name"), "Biology");
  await userEvent.type(screen.getByLabelText("Or paste the syllabus"), "Week 1");
  await userEvent.upload(screen.getByLabelText("Slides"), [pdf("a.pdf"), pdf("b.pdf")]);
  await userEvent.click(build());
  expect(api.saveSyllabus).toHaveBeenCalledWith("bio", "Week 1", false);
  expect(api.uploadFile).toHaveBeenCalledTimes(2);
});

test("a refused file is explained, and trying again doesn't repeat what worked", async () => {
  vi.mocked(api.uploadFile).mockImplementation(async (_s, _k, f) => {
    if (f.name === "bad.pdf") throw new Error("bad.pdf couldn't be opened.");
    return "saved";
  });
  const onStarted = show();
  await userEvent.type(screen.getByLabelText("Course name"), "Biology");
  await userEvent.type(screen.getByLabelText("Or paste the syllabus"), "Week 1");
  await userEvent.upload(screen.getByLabelText("Slides"), [pdf("bad.pdf"), pdf("ok.pdf")]);
  await userEvent.click(build());
  expect(await screen.findByText("bad.pdf couldn't be opened.")).toBeInTheDocument();
  expect(onStarted).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole("button", { name: "Remove bad.pdf" }));
  await userEvent.click(build());
  expect(onStarted).toHaveBeenCalled();
  expect(api.createCourse).toHaveBeenCalledTimes(1);
  expect(vi.mocked(api.uploadFile).mock.calls.filter((c) => c[2].name === "ok.pdf")).toHaveLength(1);
});

test("a file that is already in the course asks whether to replace it", async () => {
  vi.mocked(api.uploadFile).mockImplementation(async (_s, _k, _f, replace) => (replace ? "saved" : "exists"));
  const view: CourseView = {
    slug: "la", name: "Linear Algebra", plan: samplePlan(), draft: null, continueLessonId: null, progress: emptyProgress(),
    unassignedSlides: [], materials: { syllabus: true, slides: ["slides/lecture1.pdf"], textbook: [] },
  };
  const onStarted = show(view);
  expect(screen.getByText("lecture1.pdf")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "Save and update the plan" })).toBeNull();
  await userEvent.upload(screen.getByLabelText("Slides"), pdf("lecture1.pdf"));
  const update = screen.getByRole("button", { name: "Save and update the plan" });
  await userEvent.click(update);
  expect(onStarted).not.toHaveBeenCalled();
  await userEvent.click(await screen.findByRole("button", { name: "Replace lecture1.pdf" }));
  await userEvent.click(update);
  expect(api.uploadFile).toHaveBeenLastCalledWith("la", "slides", expect.any(File), true, false);
  expect(onStarted).toHaveBeenCalledWith("la");
  expect(api.createCourse).not.toHaveBeenCalled();
});

test("a corrected syllabus replaces the old one, unless both kinds are given together", async () => {
  const view: CourseView = {
    slug: "la", name: "LA", plan: samplePlan(), draft: null, continueLessonId: null, progress: emptyProgress(),
    unassignedSlides: [], materials: { syllabus: true, slides: [], textbook: [] },
  };
  show(view);
  await userEvent.type(screen.getByLabelText("Or paste the syllabus"), "Fixed");
  await userEvent.click(screen.getByRole("button", { name: "Save and update the plan" }));
  expect(api.saveSyllabus).toHaveBeenLastCalledWith("la", "Fixed", true);
  cleanup();
  show(view);
  await userEvent.type(screen.getByLabelText("Or paste the syllabus"), "Fixed");
  await userEvent.upload(screen.getByLabelText("Syllabus PDF"), pdf("s.pdf"));
  await userEvent.click(screen.getByRole("button", { name: "Save and update the plan" }));
  expect(api.saveSyllabus).toHaveBeenLastCalledWith("la", "Fixed", false);
});

test("choosing to keep the old syllabus PDF really keeps it", async () => {
  vi.mocked(api.uploadFile).mockResolvedValue("exists");
  show({
    slug: "la", name: "LA", plan: samplePlan(), draft: null, continueLessonId: null, progress: emptyProgress(),
    unassignedSlides: [], materials: { syllabus: true, slides: [], textbook: [] },
  });
  await userEvent.type(screen.getByLabelText("Or paste the syllabus"), "More");
  await userEvent.upload(screen.getByLabelText("Syllabus PDF"), pdf("s.pdf"));
  const update = screen.getByRole("button", { name: "Save and update the plan" });
  await userEvent.click(update);
  await userEvent.click(await screen.findByRole("button", { name: "Remove s.pdf" }));
  await userEvent.click(update);
  expect(vi.mocked(api.saveSyllabus).mock.calls.map((c) => c[2])).toEqual([false, false]);
});

test("choosing another syllabus PDF after keeping the old one replaces it fully", async () => {
  vi.mocked(api.uploadFile).mockImplementation(async (_s, _k, _f, replace) => (replace ? "saved" : "exists"));
  show({
    slug: "la", name: "LA", plan: samplePlan(), draft: null, continueLessonId: null, progress: emptyProgress(),
    unassignedSlides: [], materials: { syllabus: true, slides: [], textbook: [] },
  });
  await userEvent.upload(screen.getByLabelText("Syllabus PDF"), pdf("a.pdf"));
  const button = () => screen.getByRole("button", { name: "Save and update the plan" });
  await userEvent.click(button());
  await userEvent.click(await screen.findByRole("button", { name: "Remove a.pdf" }));
  await userEvent.upload(screen.getByLabelText("Syllabus PDF"), pdf("b.pdf"));
  await userEvent.click(button());
  await userEvent.click(await screen.findByRole("button", { name: "Replace b.pdf" }));
  await userEvent.click(button());
  expect(api.uploadFile).toHaveBeenLastCalledWith("la", "syllabus", expect.any(File), true, true);
});

const existing: CourseView = {
  slug: "la", name: "Linear Algebra", plan: samplePlan(), draft: null, continueLessonId: null, progress: emptyProgress(),
  unassignedSlides: [], materials: { syllabus: true, slides: ["slides/lecture1.pdf", "slides/extra.pdf"], textbook: ["textbook/lay.pdf"] },
};

test("a file is deleted only after confirming, which says where it is used", async () => {
  const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
  const onChanged = vi.fn();
  render(<AddCourse view={existing} onStarted={vi.fn()} onCreated={vi.fn()} onChanged={onChanged} />);
  const button = screen.getByRole("button", { name: "Delete lecture1.pdf" });
  await userEvent.click(button);
  expect(confirm.mock.calls[0]![0]).toContain("Lesson 1");
  expect(api.deleteMaterial).not.toHaveBeenCalled();
  confirm.mockReturnValue(true);
  await userEvent.click(button);
  expect(api.deleteMaterial).toHaveBeenCalledWith("la", "slides/lecture1.pdf");
  expect(onChanged).toHaveBeenCalledTimes(1);
  await userEvent.click(screen.getByRole("button", { name: "Delete syllabus" }));
  expect(api.deleteMaterial).toHaveBeenCalledWith("la", "syllabus");
});

test("a file that couldn't be deleted is explained", async () => {
  vi.spyOn(window, "confirm").mockReturnValue(true);
  vi.mocked(api.deleteMaterial).mockRejectedValue(new Error("Claude is still replying."));
  render(<AddCourse view={existing} onStarted={vi.fn()} onCreated={vi.fn()} onChanged={vi.fn()} />);
  await userEvent.click(screen.getByRole("button", { name: "Delete lay.pdf" }));
  expect(await screen.findByText("Claude is still replying.")).toBeInTheDocument();
});

test("a course whose syllabus was deleted needs a new one before its plan is updated", async () => {
  show({ ...existing, materials: { ...existing.materials, syllabus: false } });
  await userEvent.upload(screen.getByLabelText("Slides"), pdf("new.pdf"));
  expect(screen.getByRole("button", { name: "Save and update the plan" })).toBeDisabled();
  await userEvent.type(screen.getByLabelText("Or paste the syllabus"), "Week 1");
  expect(screen.getByRole("button", { name: "Save and update the plan" })).toBeEnabled();
});

test("each file says which lesson uses it", () => {
  show(existing);
  expect(screen.getByText("lecture1.pdf").closest("li")).toHaveTextContent("Lesson 1");
  expect(screen.getByText("extra.pdf").closest("li")).toHaveTextContent("Not in a lesson");
});
