// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, test } from "vitest";
import { Chat } from "./Chat.tsx";

afterEach(cleanup);
const html = "<p id=x>hi</p><script>steps(3, (i) => (x.textContent = i))</script>";
const show = (streaming: string | null = null) =>
  render(<Chat messages={streaming ? [] : [{ role: "teacher", text: "Look:\n\n```visual\n" + html + "\n```", at: "1" }]} streaming={streaming} />);
const frame = () => screen.getByTitle<HTMLIFrameElement>("Interactive visual");
const post = (data: unknown, source: Window | null) => act(() => void window.dispatchEvent(new MessageEvent("message", { data, source })));

test("a visual runs on its own, unable to reach the app or the internet", () => {
  show();
  expect(frame().getAttribute("sandbox")).toBe("allow-scripts");
  const page = frame().getAttribute("srcdoc")!;
  expect(page).toContain(html);
  expect(page).toContain("default-src 'none'");
  expect(page.indexOf("Content-Security-Policy")).toBeLessThan(page.indexOf(html));
  expect(document.querySelector("#x")).toBeNull();
});

test("a visual fits its content, and only listens to itself", () => {
  show();
  post({ height: 333 }, window);
  expect(frame().style.height).not.toBe("333px");
  post({ height: 333 }, frame().contentWindow);
  expect(frame().style.height).toBe("333px");
  post({ height: 1e6 }, frame().contentWindow);
  expect(parseInt(frame().style.height)).toBeLessThan(2000);
});

test("a visual that breaks says so", () => {
  show();
  post({ problem: "x is not defined" }, frame().contentWindow);
  expect(screen.getByText(/Ask Claude to fix it/)).toHaveTextContent("x is not defined");
});

test("a visual still being written shows a placeholder, not code", () => {
  show("Look:\n\n```visual\n<p>");
  expect(screen.getByText("Building an interactive visual…")).toBeInTheDocument();
  expect(screen.queryByText(/<p>/)).toBeNull();
});

test("a visual can be opened larger without starting over, and Escape closes it", async () => {
  show();
  const before = frame();
  await userEvent.click(screen.getByRole("button", { name: "Open larger" }));
  expect(frame()).toBe(before);
  expect(before.closest(".large")).not.toBeNull();
  await userEvent.keyboard("{Escape}");
  expect(before.closest(".large")).toBeNull();
  await userEvent.click(screen.getByRole("button", { name: "Open larger" }));
  post({ escape: true }, frame().contentWindow);
  expect(before.closest(".large")).toBeNull();
  expect(frame()).toBe(before);
});
