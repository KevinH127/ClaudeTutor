// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { samplePlan, emptyProgress } from "../../server/testing/fixtures.ts";
import * as api from "./api.ts";
import { App } from "./App.tsx";
import userEvent from "@testing-library/user-event";

vi.mock("./api.ts");
vi.mock("react-pdf", () => ({
  pdfjs: { GlobalWorkerOptions: {} },
  Page: () => null,
  Document: () => {
    throw new Error("missing PDF");
  },
}));
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test("a slide PDF that can't be opened doesn't take the lesson down with it", async () => {
  vi.stubGlobal("ResizeObserver", class { observe() {} disconnect() {} });
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(api.getStatus).mockResolvedValue({ login: "Claude plan", poppler: true });
  vi.mocked(api.getUsage).mockResolvedValue(null);
  vi.mocked(api.getHome).mockResolvedValue([]);
  vi.mocked(api.getCourses).mockResolvedValue([{ slug: "a", name: "A", error: null }]);
  vi.mocked(api.getCourse).mockResolvedValue({
    slug: "a", name: "A", plan: samplePlan(), progress: emptyProgress(), draft: null, continueLessonId: "l1", unassignedSlides: [],
    materials: { syllabus: true, slides: [], textbook: [] },
  });
  vi.mocked(api.getChat).mockResolvedValue({ messages: [{ role: "teacher", text: "Welcome", at: "1" }], running: false });
  render(<App />);
  await userEvent.click(await screen.findByRole("button", { name: "A" }));
  expect(await screen.findByText(/This PDF couldn't be opened/)).toBeInTheDocument();
  expect(screen.getByText("Welcome")).toBeInTheDocument();
  expect(screen.getByRole("combobox", { name: "File" })).toBeInTheDocument();
});
