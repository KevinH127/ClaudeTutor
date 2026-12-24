import { existsSync, readFileSync } from "node:fs";
import type { FailReason, Plan, Progress, TurnEvent, TurnInput } from "../../shared/types.ts";
import type { AgentOutcome, AgentRunner } from "../agents/runner.ts";
import { teacherTools } from "../agents/teacherTools.ts";
import { NotFoundError, type CourseStore } from "../course/store.ts";
import type { Settings } from "../settings.ts";
import { today } from "./date.ts";
import { directive } from "./directive.ts";
import { applyEvent } from "./machine.ts";

type Message = { text: string; images: string[] };

export class BusyError extends Error {
  constructor(message = "Claude is still replying in this lesson.") {
    super(message);
  }
}

export function failMessage(reason: FailReason, detail: string): string {
  switch (reason) {
    case "limit":
      return "You've reached your Claude usage limit. Your progress is saved, so you can continue later.";
    case "auth":
      return "Claude isn't logged in.";
    case "network":
      return "Couldn't reach Claude. Check your connection and try again.";
    default:
      return `Something went wrong: ${detail}`;
  }
}

/** Runs lesson chat turns, one at a time per lesson. */
export class LessonService {
  private running = new Set<string>();

  constructor(
    private store: CourseStore,
    private runner: AgentRunner,
    private settings: Settings,
  ) {}

  isRunning(slug: string, lessonId: string): boolean {
    return this.running.has(`${slug}/${lessonId}`);
  }

  async turn(slug: string, lessonId: string, input: TurnInput, emit: (e: TurnEvent) => void): Promise<void> {
    const plan = this.store.readPlan(slug);
    if (!plan?.lessons.some((l) => l.id === lessonId)) throw new NotFoundError("That lesson isn't in the plan.");
    const key = `${slug}/${lessonId}`;
    if (this.running.has(key)) throw new BusyError();
    this.running.add(key);
    try {
      await this.runTurn(slug, lessonId, input, emit);
    } catch (e) {
      emit({ type: "error", reason: "other", message: failMessage("other", (e as Error).message) });
    } finally {
      this.running.delete(key);
      emit({ type: "end" });
    }
  }

  private async runTurn(slug: string, lessonId: string, input: TurnInput, emit: (e: TurnEvent) => void) {
    const { store } = this;
    let message: Message | null = null;

    if ("text" in input) {
      if (!store.readProgress(slug).lessons[lessonId]) throw new Error("Start the lesson first.");
      message = { text: input.text, images: input.images ?? [] };
      if (!message.images.every((name) => existsSync(store.photoPath(slug, lessonId, name))))
        throw new Error("That photo is missing. Add it again.");
      const images = message.images.length ? { images: message.images } : {};
      store.appendChat(slug, lessonId, { role: "user", text: message.text, at: new Date().toISOString(), ...images });
    } else if (input.action === "retry") {
      // A message left without a reply is sent again.
      const last = store.readChat(slug, lessonId).at(-1);
      if (last?.role === "user") message = { text: last.text, images: last.images ?? [] };
    } else {
      const progress = store.readProgress(slug);
      const alreadyStarted = input.action === "start" && progress.lessons[lessonId] !== undefined;
      const result = applyEvent(store.readPlan(slug)!, progress, lessonId, { type: input.action }, today());
      if (!result.ok) return emit({ type: "error", reason: "other", message: result.reason });
      store.writeProgress(slug, result.progress);
      emit({ type: "progress", progress: result.progress });
      if (alreadyStarted) return;
    }

    let reply = "";
    let afterQuestion = false;
    const onText = (delta: string) => {
      if (afterQuestion) {
        delta = delta.trimStart();
        if (!delta) return;
        delta = `\n\n${delta}`;
        afterQuestion = false;
      }
      reply += delta;
      emit({ type: "text", delta });
    };
    const onQuestion = (question: string) => {
      const plain = (t: string) => t.replace(/\s+/g, " ").trim();
      if (!plain(reply).includes(plain(question))) onText((reply ? "\n\n" : "") + question);
      afterQuestion = true;
    };
    try {
      let outcome = await this.ask(slug, lessonId, message, "", onText, onQuestion, emit);
      if (outcome.ok && this.stepUnfinished(slug, lessonId)) {
        if (reply) onText("\n\n");
        const nudge = "You stopped before finishing this step. If you already wrote the question or closing words, don't repeat them; just call the tool. ";
        outcome = await this.ask(slug, lessonId, null, nudge, onText, onQuestion, emit);
      }
      if (!outcome.ok)
        emit({ type: "error", reason: outcome.reason, message: failMessage(outcome.reason, outcome.message) });
    } finally {
      const text = reply.trim();
      if (text) store.appendChat(slug, lessonId, { role: "teacher", text, at: new Date().toISOString() });
    }
  }

  /** Runs the teacher once, falling back to a new session if the old one is gone. */
  private async ask(
    slug: string,
    lessonId: string,
    message: Message | null,
    nudge: string,
    onText: (delta: string) => void,
    onQuestion: (question: string) => void,
    emit: (e: TurnEvent) => void,
  ): Promise<AgentOutcome> {
    const { store } = this;
    const photos = message?.images.length ?? 0;
    const instructions = readFileSync("prompts/teacher.md", "utf8");
    // Claude keeps the instructions a chat began with, so later changes are sent as a message.
    const changed = store.readInstructions(slug, lessonId) !== instructions;
    const run = async (resume: string | undefined) => {
      const plan = store.readPlan(slug)!;
      const progress = store.readProgress(slug);
      const context = resume
        ? changed
          ? `Teaching instructions have changed. Follow these from now on, even where your earlier replies did something else:\n\n${instructions}\n\n---\n\n`
          : ""
        : intro(plan, progress, lessonId);
      const app = `[App] ${context}${nudge}${directive(plan, progress, lessonId)}`;
      const outcome = await this.runner.run(
        {
          courseDir: store.dir(slug),
          systemPrompt: instructions,
          prompt: message ? `${message.text}\n\n${photos ? `(The student attached ${photos} photo${photos > 1 ? "s" : ""}.)\n\n` : ""}${app}` : app,
          images: message?.images.map((name) => store.photoPath(slug, lessonId, name)),
          ...this.settings.teacher,
          resume,
          tools: teacherTools({
            store,
            slug,
            lessonId,
            userTyped: message !== null,
            onShowPage: (file, page) => emit({ type: "page", file, page }),
            onQuestion,
            onProgress: (p) => emit({ type: "progress", progress: p }),
          }),
        },
        (e) => {
          if (e.type === "text") return onText(e.delta);
          const p = store.readProgress(slug);
          if (p.lessons[lessonId]!.sessionId === e.id) return;
          p.lessons[lessonId]!.sessionId = e.id;
          store.writeProgress(slug, p);
        },
      );
      if (outcome.ok && changed) store.writeInstructions(slug, lessonId, instructions);
      return outcome;
    };

    const saved = store.readProgress(slug).lessons[lessonId]?.sessionId ?? undefined;
    const outcome = await run(saved);
    if (!outcome.ok && outcome.reason === "session_missing" && saved) return run(undefined);
    return outcome;
  }

  private stepUnfinished(slug: string, lessonId: string): boolean {
    const step = this.store.readProgress(slug).lessons[lessonId]!.step;
    return step.kind === "summary" || ("question" in step && step.question === null);
  }
}

/** What a teacher in a new chat needs to know about the course so far. */
function intro(plan: Plan, progress: Progress, lessonId: string): string {
  const lines = [`This is a new chat for the course "${plan.name}". ${plan.details}`];
  for (const l of plan.lessons) {
    const summary = progress.lessons[l.id]?.summary;
    if (summary && l.id !== lessonId) lines.push(`Notes from the lesson "${l.title}": ${summary}`);
  }
  const lesson = plan.lessons.find((l) => l.id === lessonId)!;
  const taught = lesson.concepts.filter((c) =>
    ["taught", "needs_review"].includes(progress.concepts[c.id]?.status ?? ""),
  );
  if (taught.length)
    lines.push(`This lesson is already under way. Already taught: ${taught.map((c) => c.title).join("; ")}.`);
  else if (progress.lessons[lessonId]!.sessionId)
    lines.push("This lesson is already under way, but the earlier chat couldn't be reopened.");
  return lines.join("\n") + "\n\n";
}
