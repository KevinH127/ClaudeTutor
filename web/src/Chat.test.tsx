// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Chat } from "./Chat.tsx";

afterEach(cleanup);
const teacher = (text: string) => [{ role: "teacher" as const, text, at: "1" }];

test("renders math and formatting", () => {
  const { container } = render(<Chat messages={teacher("So **$x^2$** is\n\n$$\n\\lambda = 2\n$$")} photoUrl={(n) => `/p/${n}`} streaming={null} />);
  expect(container.querySelectorAll(".katex").length).toBe(2);
  expect(container.querySelector("strong")).not.toBeNull();
});

test("doesn't render raw HTML", () => {
  const { container } = render(<Chat messages={teacher('<img src="x" onerror="alert(1)"> hi')} photoUrl={(n) => `/p/${n}`} streaming={null} />);
  expect(container.querySelector("img")).toBeNull();
});

test("shows the student's text as typed", () => {
  render(<Chat messages={[{ role: "user", text: "is 2 * 3 * 4 ok?", at: "1" }]} photoUrl={(n) => `/p/${n}`} streaming={null} />);
  expect(screen.getByText("is 2 * 3 * 4 ok?")).toBeInTheDocument();
});

test("shows that Claude is working before any text arrives", () => {
  render(<Chat messages={[]} photoUrl={String} streaming="" />);
  expect(screen.getByRole("status")).toHaveTextContent("Claude is thinking");
});

test("math on its own line is centered, including inside lists and over several lines", () => {
  const text = "Then\n$$A v = \\lambda v.$$\nand\n\n1. first\n\n   $$x = 1$$\n2. second\n\n$$\\begin{pmatrix} 1 \\\\\n2 \\end{pmatrix}$$";
  const { container } = render(<Chat messages={teacher(text)} photoUrl={(n) => `/p/${n}`} streaming={null} />);
  expect(container.querySelectorAll(".katex-display").length).toBe(3);
  expect(container.querySelectorAll(".katex-error").length).toBe(0);
  expect(container.querySelectorAll("ol > li").length).toBe(2);
});

test("tables are shown as tables", () => {
  const { container } = render(<Chat messages={teacher("| δ | 0 |\n|---|---|\n| $q_1$ | $q_2$ |")} photoUrl={(n) => `/p/${n}`} streaming={null} />);
  expect(container.querySelectorAll("table td")).toHaveLength(2);
});

test("photos the student sent are shown", () => {
  render(<Chat messages={[{ role: "user", text: "", at: "1", images: ["a.jpg"] }]} photoUrl={(n) => `/p/${n}`} streaming={null} />);
  expect(screen.getByRole("img", { name: "Your photo" })).toHaveAttribute("src", "/p/a.jpg");
});

test("every message is its own labelled block, even two from the tutor in a row", () => {
  render(<Chat messages={[...teacher("One"), ...teacher("Two"), { role: "user", text: "Hi", at: "2" }]} photoUrl={String} streaming={null} />);
  const blocks = screen.getAllByRole("article");
  expect(blocks.map((b) => b.getAttribute("aria-label"))).toEqual(["Tutor", "Tutor", "You"]);
  expect(blocks[0]).not.toHaveTextContent("Two");
});

test("a message that asks an exam question is marked as one", () => {
  render(<Chat messages={[...teacher("Hello"), ...teacher("Here:\n\nFind  $k$.\n\nGood luck")]} questions={["Find $k$."]} photoUrl={String} streaming={null} />);
  expect(screen.getAllByRole("article").map((b) => b.getAttribute("aria-label"))).toEqual(["Tutor", "Exam question"]);
});
