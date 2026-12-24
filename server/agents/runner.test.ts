import { expect, test } from "vitest";
import { agentEnv, failReason } from "./runner.ts";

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
