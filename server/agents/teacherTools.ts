import { tool, type SdkMcpToolDefinition } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import type { Progress } from "../../shared/types.ts";
import type { CourseStore } from "../course/store.ts";
import { today } from "../lesson/date.ts";
import { directive } from "../lesson/directive.ts";
import { applyEvent, type LessonEvent } from "../lesson/machine.ts";

export type TurnContext = {
  store: CourseStore;
  slug: string;
  lessonId: string;
  /** False when the turn came from a button. */
  userTyped: boolean;
  onShowPage: (file: string, page: number) => void;
  onProgress: (p: Progress) => void;
  /** Shows an accepted question to the student. */
  onQuestion: (question: string) => void;
};

const say = (text: string, isError = false) => ({ content: [{ type: "text" as const, text }], isError });

/** The teacher's only way to change progress. Each call is checked against the lesson's current step. */
export function teacherTools(ctx: TurnContext): SdkMcpToolDefinition<any>[] {
  const { store, slug, lessonId } = ctx;
  let stepChanged = false;

  function apply(event: LessonEvent) {
    const plan = store.readPlan(slug)!;
    const result = applyEvent(plan, store.readProgress(slug), lessonId, event, today());
    if (!result.ok) return say(result.reason, true);
    store.writeProgress(slug, result.progress);
    stepChanged = true;
    ctx.onProgress(result.progress);
    return say(`Saved. ${directive(plan, result.progress, lessonId)}`);
  }

  return [
    tool(
      "show_page",
      "Turn the student's viewer to a page of one of this lesson's files.",
      { file: z.string().describe("Path of the PDF"), page: z.number().int().min(1).describe("PDF page position") },
      async ({ file, page }) => {
        const name = file.replace(/^.*materials\//, "");
        const lesson = store.readPlan(slug)!.lessons.find((l) => l.id === lessonId)!;
        if (![...lesson.slides, ...lesson.textbook.map((t) => t.file)].includes(name))
          return say("That file isn't part of this lesson.", true);
        ctx.onShowPage(name, page);
        return say("Shown.");
      },
    ),
    tool(
      "ask_question",
      "Ask the student an exam-style question, or set a practice problem or build task. This shows it to them, so don't also write it in your message.",
      { question: z.string().describe("The full question, formatted like your messages"), conceptIds: z.array(z.string()).describe("Concepts the question tests") },
      async (input) => {
        const result = apply({ type: "question_asked", ...input });
        if (!result.isError) ctx.onQuestion(input.question);
        return result;
      },
    ),
    tool(
      "record_answer",
      "Record how the student did on the current question, after you have marked it.",
      {
        correct: z.boolean(),
        note: z.string().describe("What went wrong, in a sentence. Empty if nothing did."),
        flag: z.array(z.string()).describe("For a lesson question: concepts they got wrong. Otherwise empty."),
      },
      async (input) => apply({ type: "answer_recorded", ...input }),
    ),
    tool("advance", "Move the lesson on. Only when the student has just asked to.", {}, async () => {
      if (!ctx.userTyped || stepChanged)
        return say("Only the student can move the lesson on. Wait for their next message.", true);
      return apply({ type: "advance" });
    }),
    tool(
      "save_summary",
      "Save a short note about this lesson for the next one.",
      { summary: z.string() },
      async (input) => apply({ type: "summary_saved", ...input }),
    ),
  ];
}
