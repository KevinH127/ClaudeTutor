import { readFileSync } from "node:fs";
import { currentStep } from "../../shared/lesson.ts";
import type { ChatMessage, ChatView, TurnEvent } from "../../shared/types.ts";
import type { AgentRunner } from "../agents/runner.ts";
import { NotFoundError, type CourseStore } from "../course/store.ts";
import type { Settings } from "../settings.ts";
import { fileList } from "./directive.ts";
import { BusyError, failMessage } from "./service.ts";

/** About how much of each chat is shown to Claude, in characters. */
const MAIN_CHAT = 60_000;
const SIDE_CHAT = 20_000;

/**
 * Answers questions next to a lesson. It reads the lesson's chat but has no tools to change the lesson,
 * and each question is a new session, so it always sees where the lesson is now.
 */
export class SideChat {
  /** Questions being answered now. */
  private running = new Map<string, ChatMessage>();

  constructor(
    private store: CourseStore,
    private runner: AgentRunner,
    private settings: Settings,
  ) {}

  isCourseRunning(slug: string): boolean {
    return [...this.running.keys()].some((key) => key.startsWith(`${slug}/`));
  }

  view(slug: string, lessonId: string): ChatView {
    const question = this.running.get(`${slug}/${lessonId}`);
    const messages = this.store.readChat(slug, lessonId, "side.jsonl");
    return { messages: question ? [...messages, question] : messages, running: question !== undefined };
  }

  clear(slug: string, lessonId: string): void {
    if (this.running.has(`${slug}/${lessonId}`)) throw new BusyError("Claude is still answering in the side chat.");
    this.store.clearSideChat(slug, lessonId);
  }

  async ask(slug: string, lessonId: string, text: string, emit: (e: TurnEvent) => void): Promise<void> {
    const key = `${slug}/${lessonId}`;
    if (this.running.has(key)) throw new BusyError("Claude is still answering in the side chat.");
    const prompt = this.prompt(slug, lessonId, text);
    const question: ChatMessage = { role: "user", text, at: new Date().toISOString() };
    this.running.set(key, question);
    try {
      let reply = "";
      const outcome = await this.runner.run(
        {
          courseDir: this.store.dir(slug),
          systemPrompt: readFileSync("prompts/side.md", "utf8"),
          prompt,
          ...this.settings.side,
        },
        (e) => {
          if (e.type !== "text") return;
          reply += e.delta;
          emit({ type: "text", delta: e.delta });
        },
      );
      if (outcome.ok && reply.trim())
        this.store.appendSideChat(slug, lessonId, [
          question,
          { role: "teacher", text: reply.trim(), at: new Date().toISOString() },
        ]);
      else if (outcome.ok) emit({ type: "error", reason: "other", message: "Claude didn't answer. Send it again." });
      else {
        // The lesson's own message says progress is saved, which isn't the point here.
        const message = outcome.reason === "limit" ? "You've reached your Claude usage limit. Try again later." : failMessage(outcome.reason, outcome.message);
        emit({ type: "error", reason: outcome.reason, message });
      }
    } catch (e) {
      emit({ type: "error", reason: "other", message: failMessage("other", (e as Error).message) });
    } finally {
      this.running.delete(key);
      emit({ type: "end" });
    }
  }

  private prompt(slug: string, lessonId: string, text: string): string {
    const { store } = this;
    const plan = store.readPlan(slug);
    const lesson = plan?.lessons.find((l) => l.id === lessonId);
    if (!plan || !lesson) throw new NotFoundError("That lesson isn't in the plan.");
    const progress = store.readProgress(slug);
    const record = progress.lessons[lessonId];
    const step = record && currentStep(record);
    const now = step && "conceptId" in step && lesson.concepts.find((c) => c.id === step.conceptId);
    const waiting = [record?.review, record?.step].flatMap((s) => (s && "question" in s && s.question ? [s.question] : []));
    const concepts = lesson.concepts.map((c) => {
      const status = progress.concepts[c.id]?.status ?? "not_started";
      return `- ${c.title} (${status.replace("_", " ")}): ${c.goal}`;
    });
    const said = (messages: ChatMessage[], tutor: string) =>
      messages.map((m) => {
        const photos = (m.images ?? []).map((name) => `[photo: sessions/${lessonId}.photos/${name}]`);
        // The code of a visual is long, and says less than the words around it.
        const text = m.text.replace(/^```visual\n[\s\S]*?(^```$|$(?![\s\S]))/gm, "[interactive visual]");
        return [`${m.role === "user" ? "Student" : tutor}:`, ...photos, text].join("\n");
      });
    const main = latest(said(store.readChat(slug, lessonId), "Tutor"), MAIN_CHAT);
    const side = latest(said(store.readChat(slug, lessonId, "side.jsonl"), "You"), SIDE_CHAT);
    return [
      `Course: ${plan.name}. ${plan.details}`,
      `Lesson: "${lesson.title}". ${fileList(lesson)}\nIts concepts:\n${concepts.join("\n")}`,
      now && `The lesson is now on: ${now.title}.`,
      ...waiting.map((q) => `The tutor is waiting for an answer to this exam question, which the student hasn't answered yet: "${q}"`),
      main ? `The lesson's chat so far:\n<lesson_chat>\n${main}\n</lesson_chat>` : "The lesson hasn't started yet.",
      side && `This side chat so far:\n<side_chat>\n${side}\n</side_chat>`,
      `The student now asks you, in the side chat:\n${text}`,
    ]
      .filter(Boolean)
      .join("\n\n");
  }
}

/** The latest whole messages that fit, and always the last one. */
function latest(messages: string[], room: number): string {
  let from = messages.length;
  for (let used = 0; from > 0; from--) {
    used += messages[from - 1]!.length;
    if (used > room && from < messages.length) break;
  }
  return [...(from > 0 ? ["(Earlier messages are left out.)"] : []), ...messages.slice(from)].join("\n\n");
}
