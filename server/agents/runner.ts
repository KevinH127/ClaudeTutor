import { readFileSync } from "node:fs";
import {
  createSdkMcpServer,
  query,
  type Options,
  type SdkMcpToolDefinition,
  type Query,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { FailReason, Usage } from "../../shared/types.ts";
import type { Effort, Settings } from "../settings.ts";
import { checkToolCall } from "./guard.ts";

export type AgentRequest = {
  courseDir: string;
  systemPrompt: string;
  prompt: string;
  /** Paths of JPEG photos to show with the prompt. */
  images?: string[];
  model: string;
  effort: Effort;
  tools?: SdkMcpToolDefinition<any>[];
  resume?: string;
  outputSchema?: Record<string, unknown>;
};
export type AgentEvent = { type: "session"; id: string } | { type: "text"; delta: string };
export type AgentOutcome =
  | { ok: true; sessionId: string; text: string; structured?: unknown }
  | { ok: false; reason: FailReason; message: string };

export interface AgentRunner {
  run(req: AgentRequest, onEvent: (e: AgentEvent) => void): Promise<AgentOutcome>;
}

/** In plan mode, API keys and other providers are removed so usage can never be billed by surprise. */
export function agentEnv(auth: Settings["auth"], env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  if (auth === "api-key") return { ...env };
  return Object.fromEntries(Object.entries(env).filter(([name]) => !/^(ANTHROPIC_|CLAUDE_CODE_USE_)/.test(name)));
}

export function failReason(code: string | undefined, message: string): FailReason {
  if (code === "rate_limit" || code === "billing_error") return "limit";
  if (code === "authentication_failed" || code === "oauth_org_not_allowed") return "auth";
  if (/no conversation found/i.test(message)) return "session_missing";
  if (/not logged in|invalid api key|\/login/i.test(message)) return "auth";
  if (/usage limit|hit your .*limit/i.test(message)) return "limit";
  if (/ECONNREFUSED|ENOTFOUND|ECONNRESET|ETIMEDOUT|fetch failed|connection error|unable to connect/i.test(message))
    return "network";
  return "other";
}

/** One message with photos. It stays open until the reply is finished, so tools keep working. */
async function* withImages(text: string, images: string[], finished: Promise<void>): AsyncGenerator<SDKUserMessage> {
  const content = [
    ...images.map((path) => ({
      type: "image" as const,
      source: { type: "base64" as const, media_type: "image/jpeg" as const, data: readFileSync(path, "base64") },
    })),
    { type: "text" as const, text },
  ];
  yield { type: "user", message: { role: "user", content }, parent_tool_use_id: null };
  await finished;
}

export function createSdkRunner(settings: Settings): AgentRunner {
  return {
    async run(req, onEvent) {
      const options: Options = {
        cwd: req.courseDir,
        systemPrompt: req.systemPrompt,
        model: req.model,
        effort: req.effort,
        tools: ["Read"],
        settingSources: [],
        strictMcpConfig: true,
        includePartialMessages: true,
        env: agentEnv(settings.auth, process.env),
        resume: req.resume,
        mcpServers: req.tools
          ? { tutor: createSdkMcpServer({ name: "tutor", tools: req.tools, alwaysLoad: true }) }
          : {},
        outputFormat: req.outputSchema ? { type: "json_schema", schema: req.outputSchema } : undefined,
        hooks: {
          PreToolUse: [
            {
              hooks: [
                async (input) => {
                  if (input.hook_event_name !== "PreToolUse") return {};
                  const decision = checkToolCall(req.courseDir, input.tool_name, input.tool_input);
                  return {
                    hookSpecificOutput: {
                      hookEventName: "PreToolUse" as const,
                      permissionDecision: decision.allow ? ("allow" as const) : ("deny" as const),
                      permissionDecisionReason: decision.allow ? undefined : decision.reason,
                    },
                  };
                },
              ],
            },
          ],
        },
      };

      let sessionId = "";
      let text = "";
      let errorCode: string | undefined;
      const fail = (message: string): AgentOutcome => ({ ok: false, reason: failReason(errorCode, message), message });

      let finish = () => {};
      const finished = new Promise<void>((r) => (finish = r));
      try {
        const prompt = req.images?.length ? withImages(req.prompt, req.images, finished) : req.prompt;
        for await (const m of query({ prompt, options })) {
          if (m.type === "system" && m.subtype === "init") {
            sessionId = m.session_id;
            onEvent({ type: "session", id: sessionId });
          } else if (m.type === "stream_event") {
            const e = m.event;
            let delta = "";
            // Separate text written before and after a tool call.
            if (e.type === "content_block_start" && e.content_block.type === "text" && text) delta = "\n\n";
            if (e.type === "content_block_delta" && e.delta.type === "text_delta") delta = e.delta.text;
            if (delta) {
              text += delta;
              onEvent({ type: "text", delta });
            }
          } else if (m.type === "assistant" && m.error) {
            errorCode = m.error;
          } else if (m.type === "result") {
            if (m.subtype !== "success") return fail(m.errors.join("\n") || m.subtype);
            if (m.is_error) return fail(m.result);
            return { ok: true, sessionId: m.session_id, text: text.trim(), structured: m.structured_output };
          }
        }
        return fail("Claude stopped without finishing.");
      } catch (e) {
        return fail(e instanceof Error ? e.message : String(e));
      } finally {
        finish();
      }
    },
  };
}

/** Asks Claude Code something about the account, without sending Claude a message. */
async function askAccount<T>(settings: Settings, ask: (q: Query) => Promise<T>): Promise<T> {
  let finish = () => {};
  const done = new Promise<void>((r) => (finish = r));
  async function* noMessages(): AsyncGenerator<SDKUserMessage> {
    await done;
  }
  const q = query({
    prompt: noMessages(),
    options: { tools: [], settingSources: [], strictMcpConfig: true, env: agentEnv(settings.auth, process.env) },
  });
  try {
    return await ask(q);
  } finally {
    finish();
    q.close();
  }
}

/** A short description of the login in use. */
export async function loginLabel(settings: Settings): Promise<string> {
  try {
    const info = await askAccount(settings, (q) => q.accountInfo());
    if (info.subscriptionType) return `Claude plan (${info.subscriptionType})`;
    if (info.apiKeySource && info.apiKeySource !== "none") return "API key (billed per use)";
  } catch {
    // Treated as not logged in.
  }
  return "Not logged in";
}

type Window = { utilization: number | null; resets_at: string | null } | null;
export function usageFrom(limits: { five_hour?: Window; seven_day?: Window } | null): Usage {
  const limit = (w: Window | undefined) =>
    typeof w?.utilization === "number" ? { percent: w.utilization, resetsAt: w.resets_at ?? null } : null;
  return { fiveHour: limit(limits?.five_hour), week: limit(limits?.seven_day) };
}

/** Plan usage, or null when paying per use, where plan limits don't apply. */
export async function planUsage(settings: Settings): Promise<Usage | null> {
  if (settings.auth !== "plan") return null;
  try {
    // The SDK calls this experimental. If it changes, the app only loses its usage bars.
    const usage = await askAccount(settings, (q) =>
      q.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET({ skipBehaviors: true }),
    );
    return usageFrom(usage.rate_limits);
  } catch {
    return usageFrom(null);
  }
}
