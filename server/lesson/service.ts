import { existsSync, readFileSync } from "node:fs";
import { currentStep, isOpen, stepKey } from "../../shared/lesson.ts";
import type { FailReason, Plan, Progress, TurnEvent, TurnInput } from "../../shared/types.ts";
import type { AgentOutcome, AgentRunner } from "../agents/runner.ts";
import { teacherTools } from "../agents/teacherTools.ts";
import { NotFoundError, type CourseStore } from "../course/store.ts";
import type { Settings } from "../settings.ts";
import { today } from "./date.ts";
import { directive } from "./directive.ts";
import { applyEvent, type LessonEvent } from "./machine.ts";

type Message = { text: string; images: string[] };

export class BusyError extends Error {
  constructor(message = "Claude is still replying in this lesson.") {
    super(message);
  }
}

/** The page that sent this was showing an earlier step. */
export class OutdatedError extends BusyError {
  constructor() {
    super("This lesson has moved on since this page was loaded. Here is where it is now.");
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

  /** True while a reply is being written in any of the course's lessons. */
  isCourseRunning(slug: string): boolean {
    return [...this.running].some((key) => key.startsWith(`${slug}/`));
  }

  async turn(slug: string, lessonId: string, input: TurnInput, emit: (e: TurnEvent) => void): Promise<void> {
    const plan = this.store.readPlan(slug);
    if (!plan?.lessons.some((l) => l.id === lessonId)) throw new NotFoundError("That lesson isn't in the plan.");
    const key = `${slug}/${lessonId}`;
    if (this.running.has(key)) throw new BusyError();
    const place = this.store.readProgress(slug).lessons[lessonId];
    if ("at" in input && input.at && (!place || stepKey(place) !== input.at)) throw new OutdatedError();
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
      const place = store.readProgress(slug).lessons[lessonId];
      if (!place) throw new Error("Start the lesson first.");
      message = { text: input.text, images: input.images ?? [] };
      if (!message.images.every((name) => existsSync(store.photoPath(slug, lessonId, name))))
        throw new Error("That photo is missing. Add it again.");
      const images = message.images.length ? { images: message.images } : {};
      store.appendChat(slug, lessonId, { role: "user", text: message.text, at: new Date().toISOString(), step: stepKey(place), ...images });
    } else if (input.action === "retry") {
      // A message left without a full reply is sent again, unless the student has since gone somewhere else.
      const place = store.readProgress(slug).lessons[lessonId];
      const last = store.readChat(slug, lessonId).findLast((m) => !m.cut);
      if (last?.role === "user" && place && isOpen(last, place)) message = { text: last.text, images: last.images ?? [] };
    } else {
      const progress = store.readProgress(slug);
      const alreadyStarted = input.action === "start" && progress.lessons[lessonId] !== undefined;
      const result = applyEvent(store.readPlan(slug)!, progress, lessonId, eventFor(input), today());
      if (!result.ok) return emit({ type: "error", reason: "other", message: result.reason });
      store.writeProgress(slug, result.progress);
      emit({ type: "progress", progress: result.progress });
      if (alreadyStarted || input.action === "back") return;
    }

    const current = store.readProgress(slug);
    const record = current.lessons[lessonId];
    if (record && record.step.kind !== "done" && current.currentLessonId !== lessonId) {
      current.currentLessonId = lessonId;
      store.writeProgress(slug, current);
      emit({ type: "progress", progress: current });
    }

    // The concept this reply is about, which changes if the teacher moves the lesson on.
    let teaching: string | null = null;
    const follow = (p: Progress) => {
      const place = p.lessons[lessonId];
      const step = place && currentStep(place);
      teaching = step?.kind === "teaching" ? step.conceptId : null;
    };
    follow(current);
    let moved = false;
    const onProgress = (p: Progress) => {
      moved = true;
      follow(p);
      emit({ type: "progress", progress: p });
    };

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
    let failed = true;
    try {
      let outcome = await this.ask(slug, lessonId, message, "", onText, onQuestion, onProgress, emit);
      if (outcome.ok && this.stepUnfinished(slug, lessonId)) {
        if (reply) onText("\n\n");
        const nudge = "You stopped before finishing this step. If you already wrote the question or closing words, don't repeat them; just call the tool. ";
        outcome = await this.ask(slug, lessonId, null, nudge, onText, onQuestion, onProgress, emit);
      }
      failed = !outcome.ok;
      if (outcome.ok && reply.trim() && teaching) this.markExplained(slug, lessonId, teaching, emit);
      if (!outcome.ok)
        emit({ type: "error", reason: outcome.reason, message: failMessage(outcome.reason, outcome.message) });
    } finally {
      // Once a reply has moved the lesson on, the student's message is dealt with and must not be sent again.
      const cut = failed && !moved;
      const text = reply.trim() || (failed && moved ? "*This reply was interrupted.*" : "");
      const step = stepKey(store.readProgress(slug).lessons[lessonId]!);
      if (text) store.appendChat(slug, lessonId, { role: "teacher", text, at: new Date().toISOString(), step, ...(cut ? { cut } : {}) });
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
    onProgress: (p: Progress) => void,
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
            onProgress,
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

  private markExplained(slug: string, lessonId: string, conceptId: string, emit: (e: TurnEvent) => void) {
    const progress = this.store.readProgress(slug);
    const place = progress.lessons[lessonId];
    const step = place && currentStep(place);
    if (step?.kind !== "teaching" || !step.pending) return;
    const result = applyEvent(this.store.readPlan(slug)!, progress, lessonId, { type: "explained", conceptId }, today());
    if (!result.ok) return;
    this.store.writeProgress(slug, result.progress);
    emit({ type: "progress", progress: result.progress });
  }

  private stepUnfinished(slug: string, lessonId: string): boolean {
    const step = currentStep(this.store.readProgress(slug).lessons[lessonId]!);
    return step.kind === "summary" || ("question" in step && step.question === null);
  }
}

function eventFor(input: Exclude<TurnInput, { text: string }>): LessonEvent {
  return input.action === "review"
    ? { type: "review", conceptId: input.conceptId, how: input.how }
    : { type: input.action as "start" | "advance" | "skip" | "back" };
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
