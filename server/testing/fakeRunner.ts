import type { AgentEvent, AgentOutcome, AgentRequest, AgentRunner } from "../agents/runner.ts";

export type Call = { name: string; input?: object };
export type Reply = {
  text?: string;
  calls?: Call[];
  /** Text written after the calls. */
  after?: string;
  /** Fails after any text and calls above. */
  fail?: Extract<AgentOutcome, { ok: false }>;
  structured?: unknown;
  /** Holds the reply back until this resolves. */
  wait?: Promise<void>;
};

/** Stands in for Claude: gives each scripted reply in turn, calling the app's real tools. */
export class FakeRunner implements AgentRunner {
  requests: AgentRequest[] = [];
  toolResults: { name: string; isError: boolean }[] = [];
  constructor(public replies: (Reply | ((req: AgentRequest) => Reply))[] = []) {}

  async run(req: AgentRequest, onEvent: (e: AgentEvent) => void): Promise<AgentOutcome> {
    this.requests.push(req);
    const next = this.replies.shift();
    if (!next) throw new Error("FakeRunner has no reply left.");
    const reply = typeof next === "function" ? next(req) : next;
    await reply.wait;
    if (reply.fail && !reply.text && !reply.calls) return reply.fail;
    const sessionId = req.resume ?? `session-${this.requests.length}`;
    onEvent({ type: "session", id: sessionId });
    if (reply.text) onEvent({ type: "text", delta: reply.text });
    for (const c of reply.calls ?? []) {
      const r = await req.tools!.find((t) => t.name === c.name)!.handler((c.input ?? {}) as never, {});
      this.toolResults.push({ name: c.name, isError: r.isError ?? false });
    }
    if (reply.fail) return reply.fail;
    if (reply.after) onEvent({ type: "text", delta: reply.after });
    return { ok: true, sessionId, text: reply.text ?? "", structured: reply.structured };
  }
}
