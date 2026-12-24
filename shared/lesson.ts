import type { Plan, Progress, Step } from "./types.ts";

/** Names a step, so a button can say which step it was pressed on. */
export function stepKey(step: Step): string {
  if ("conceptId" in step) return `${step.kind}/${step.conceptId}`;
  return step.kind === "lesson_question" ? `${step.kind}/${step.number}` : step.kind;
}

/** The unfinished lesson to open next, preferring the current one. */
export function continueLessonId(plan: Plan, progress: Progress): string | null {
  const open = plan.lessons.filter((l) => progress.lessons[l.id]?.step.kind !== "done");
  return (open.find((l) => l.id === progress.currentLessonId) ?? open[0])?.id ?? null;
}
