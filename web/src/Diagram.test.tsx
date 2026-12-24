// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";
import { Chat } from "./Chat.tsx";

afterEach(cleanup);
const say = (text: string) => [{ role: "teacher" as const, text, at: "1" }];
const dot = 'digraph { rankdir=LR; q1 [label=<q<SUB>1</SUB>>]; q2 [shape=doublecircle]; q1 -> q2 [label="0,ε"]; }';
const drawing = (alt: RegExp) => screen.findByRole("img", { name: alt });
const source = async () => decodeURIComponent((await drawing(/diagram/i)).getAttribute("src")!);

test("a described graph is drawn as a picture", async () => {
  render(<Chat messages={say("Here:\n\n```dot\n" + dot + "\n```\n\nDone")} photoUrl={String} streaming={null} />);
  const src = await source();
  expect(src).toMatch(/^data:image\/svg\+xml/);
  expect(src).toContain("0,ε");
  expect(src.match(/<ellipse/g)).toHaveLength(3); // one circle, one double circle
  expect(screen.queryByText(/digraph/)).toBeNull();
});

test("a drawn picture is shown as an image, so nothing inside it can run", async () => {
  const svg = '<svg viewBox="0 0 10 10"><script>alert(1)</script><circle cx="5" cy="5" r="4"/></svg>';
  const { container } = render(<Chat messages={say("```svg\n" + svg + "\n```")} photoUrl={String} streaming={null} />);
  expect(await source()).toContain('xmlns="http://www.w3.org/2000/svg"');
  expect(container.querySelector("script, svg circle")).toBeNull();
});

test("a diagram still being written shows a placeholder, not code", () => {
  render(<Chat messages={[]} photoUrl={String} streaming={"Look:\n\n```dot\ndigraph { q1 -> "} />);
  expect(screen.getByText("Drawing…")).toBeInTheDocument();
  expect(screen.queryByText(/digraph/)).toBeNull();
});

test("a diagram that can't be drawn says so and keeps its description", async () => {
  render(<Chat messages={say("```dot\ndigraph { q1 -> \n```")} photoUrl={String} streaming={null} />);
  expect(await screen.findByText(/couldn't be drawn/)).toBeInTheDocument();
  expect(screen.getByText(/digraph/)).toBeInTheDocument();
});

test("ordinary code is still shown as code", () => {
  render(<Chat messages={say("```python\nprint(1)\n```")} photoUrl={String} streaming={null} />);
  expect(screen.getByText("print(1)")).toBeInTheDocument();
});

test("a picture is shown at the size it was drawn", async () => {
  render(<Chat messages={say('```svg\n<svg viewBox="0 0 600 130"><rect width="5" height="5"/></svg>\n```')} photoUrl={String} streaming={null} />);
  expect(await source()).toContain('width="600" height="130"');
});
