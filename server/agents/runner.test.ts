import { expect, test } from "vitest";
import { agentEnv, failReason, usageFrom } from "./runner.ts";

const env = { PATH: "/bin", ANTHROPIC_API_KEY: "k", ANTHROPIC_AUTH_TOKEN: "t", ANTHROPIC_BASE_URL: "u", CLAUDE_CODE_USE_BEDROCK: "1" };

test("plan mode ignores API keys set in the shell", () => {
  expect(agentEnv("plan", env)).toEqual({ PATH: "/bin" });
});

test("api-key mode keeps the key", () => {
  expect(agentEnv("api-key", env).ANTHROPIC_API_KEY).toBe("k");
});

test("maps failures to reasons the app can explain", () => {
  expect(failReason("rate_limit", "")).toBe("limit");
  expect(failReason("billing_error", "")).toBe("limit");
  expect(failReason("authentication_failed", "")).toBe("auth");
  expect(failReason(undefined, "No conversation found with session ID: x")).toBe("session_missing");
  expect(failReason(undefined, "connect ECONNREFUSED")).toBe("network");
  expect(failReason(undefined, "boom")).toBe("other");
});

test("keeps only the 5-hour and weekly limits, whatever else Claude reports", () => {
  const limits = {
    five_hour: { utilization: 44, utilization_precise: 43.7, resets_at: "2026-12-24T05:10:00Z" },
    seven_day: { utilization: 21, resets_at: null },
    seven_day_opus: null,
  };
  expect(usageFrom(limits)).toEqual({
    fiveHour: { percent: 44, resetsAt: "2026-12-24T05:10:00Z" },
    week: { percent: 21, resetsAt: null },
  });
  expect(usageFrom({ five_hour: { utilization: null, resets_at: null } })).toEqual({ fiveHour: null, week: null });
  expect(usageFrom(null)).toEqual({ fiveHour: null, week: null });
});
