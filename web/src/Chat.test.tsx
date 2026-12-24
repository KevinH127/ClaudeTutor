// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Chat } from "./Chat.tsx";

afterEach(cleanup);
const teacher = (text: string) => [{ role: "teacher" as const, text, at: "1" }];

test("renders math and formatting", () => {
  const { container } = render(<Chat messages={teacher("So **$x^2$** is\n\n$$\n\\lambda = 2\n$$")} streaming={null} />);
  expect(container.querySelectorAll(".katex").length).toBe(2);
  expect(container.querySelector("strong")).not.toBeNull();
});

test("doesn't render raw HTML", () => {
  const { container } = render(<Chat messages={teacher('<img src="x" onerror="alert(1)"> hi')} streaming={null} />);
  expect(container.querySelector("img")).toBeNull();
});

test("shows the student's text as typed", () => {
  render(<Chat messages={[{ role: "user", text: "is 2 * 3 * 4 ok?", at: "1" }]} streaming={null} />);
  expect(screen.getByText("is 2 * 3 * 4 ok?")).toBeInTheDocument();
});

test("shows that Claude is working before any text arrives", () => {
  render(<Chat messages={[]} streaming="" />);
  expect(screen.getByRole("status")).toHaveTextContent("Claude is thinking");
});
