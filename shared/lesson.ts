import type { ChatMessage, Lesson, LessonRecord, Plan, Progress, QuestionResult, Step } from "./types.ts";

/** Where the student is now: an earlier concept they went back to, or else the lesson's own step. */
export const currentStep = (record: LessonRecord): Step => record.review ?? record.step;

/** Names the place the student is at, so a button can say where it was pressed. */
export function stepKey(record: LessonRecord): string {
  const step = currentStep(record);
  const back = record.review ? "review/" : "";
  if ("conceptId" in step) return `${back}${step.kind}/${step.conceptId}`;
  return step.kind === "lesson_question" ? `${step.kind}/${step.number}` : step.kind;
}

/** The unfinished lesson to open next, preferring the current one. */
export function continueLessonId(plan: Plan, progress: Progress): string | null {
  const open = plan.lessons.filter((l) => progress.lessons[l.id]?.step.kind !== "done");
  return (open.find((l) => l.id === progress.currentLessonId) ?? open[0])?.id ?? null;
}

/** Whether a message was left unanswered at the place the student is at now. */
export const isOpen = (m: ChatMessage | undefined, record: LessonRecord): boolean =>
  !m?.step || m.step === stepKey(record);

/** The concept a saved place is about, or null for the lesson as a whole. */
function conceptOf(lesson: Lesson, step: string): string | null {
  const id = step.split("/").at(-1);
  return lesson.concepts.find((c) => c.id === id)?.id ?? null;
}

/** The heading above each message, or null where the topic stays the same. */
export function topicHeadings(
  lesson: Lesson,
  lessonNumber: number,
  messages: Pick<ChatMessage, "step">[],
): (string | null)[] {
  const seen = new Set<string | null>();
  let topic: string | null | undefined;
  return messages.map(({ step }) => {
    if (!step) return null;
    const now = conceptOf(lesson, step);
    if (now === topic) return null;
    topic = now;
    const i = lesson.concepts.findIndex((c) => c.id === now);
    const name = now === null ? "Lesson questions" : `${lessonNumber}.${i + 1} ${lesson.concepts[i]!.title}`;
    const again = seen.has(now) || step.startsWith("review/");
    seen.add(now);
    return again ? `Back to ${now === null ? "the lesson" : name}` : name;
  });
}

const plain = (text: string) => text.replace(/\s+/g, " ").trim();
export const asksQuestion = (m: Pick<ChatMessage, "text">, question: string) => plain(m.text).includes(plain(question));

/** The message where a concept was first taught, or -1. Older chats didn't save places, so their questions are used. */
export function conceptStart(
  lesson: Lesson,
  conceptId: string,
  messages: ChatMessage[],
  asked: { conceptId: string; question: string }[],
): number {
  if (messages[0] && !messages[0].step && lesson.concepts[0]?.id === conceptId) return 0;
  const questions = asked.filter((a) => a.conceptId === conceptId);
  return messages.findIndex((m) =>
    m.step
      ? conceptOf(lesson, m.step) === conceptId
      : m.role === "teacher" && questions.some((a) => asksQuestion(m, a.question)),
  );
}

/** Questions asked on a single concept, from its results and the steps still open. */
export function conceptQuestions(lessonId: string, results: QuestionResult[], record: LessonRecord | undefined) {
  const open = [record?.step, record?.review].flatMap((s) =>
    s?.kind === "concept_question" && s.question ? [{ conceptId: s.conceptId, question: s.question }] : [],
  );
  const past = results.filter((r) => r.lessonId === lessonId && r.scope === "concept");
  return [...past.map((r) => ({ conceptId: r.conceptIds[0]!, question: r.question })), ...open];
}
