// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import * as api from "./api.ts";
import { resetLabel, UsageBars } from "./UsageBars.tsx";

vi.mock("./api.ts");
beforeEach(() => vi.resetAllMocks());
afterEach(cleanup);

test("shows both limits and warns when one is nearly used up", async () => {
  vi.mocked(api.getUsage).mockResolvedValue({ fiveHour: { percent: 92, resetsAt: null }, week: { percent: 21, resetsAt: null } });
  render(<UsageBars checks={0} />);
  expect(await screen.findByRole("meter", { name: "5-hour limit" })).toHaveClass("high");
  expect(screen.getByRole("meter", { name: "Weekly limit" })).not.toHaveClass("high");
  expect(screen.getByText("92%")).toBeInTheDocument();
});

test("says when usage can't be loaded, and stays hidden when paying per use", async () => {
  vi.mocked(api.getUsage).mockResolvedValue({ fiveHour: null, week: null });
  render(<UsageBars checks={0} />);
  expect(await screen.findByText("Usage isn't available right now.")).toBeInTheDocument();
  cleanup();
  vi.mocked(api.getUsage).mockResolvedValue(null);
  const { container } = render(<UsageBars checks={0} />);
  await expect.poll(() => vi.mocked(api.getUsage).mock.calls.length).toBe(2);
  expect(container).toBeEmptyDOMElement();
});

test("reset times name the day only when it isn't today", () => {
  const now = new Date(2026, 11, 23, 20, 0);
  expect(resetLabel(new Date(2026, 11, 23, 22, 10).toISOString(), now)).toMatch(/^Resets 10:10/);
  expect(resetLabel(new Date(2026, 11, 25, 19, 0).toISOString(), now)).toMatch(/^Resets Fri/);
  expect(resetLabel(null, now)).toBe("");
});
