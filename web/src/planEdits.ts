import type { ConceptInput, LessonInput, Plan, PlanInput, TextbookRef } from "../../shared/types.ts";

const withLesson = (p: PlanInput, i: number, change: (l: LessonInput) => LessonInput): PlanInput => ({
  ...p,
  lessons: p.lessons.map((l, n) => (n === i ? change(l) : l)),
});
const newConcept = (): ConceptInput => ({ id: null, title: "", goal: "" });

export const renameLesson = (p: PlanInput, i: number, title: string) => withLesson(p, i, (l) => ({ ...l, title }));

export function moveLesson(p: PlanInput, i: number, by: 1 | -1): PlanInput {
  if (!p.lessons[i + by]) return p;
  const lessons = [...p.lessons];
  lessons.splice(i + by, 0, ...lessons.splice(i, 1));
  return { ...p, lessons };
}

export const addLesson = (p: PlanInput): PlanInput => ({
  ...p,
  lessons: [...p.lessons, { id: null, title: "", slides: [], textbook: [], concepts: [newConcept()] }],
});

export const removeLesson = (p: PlanInput, i: number): PlanInput => ({ ...p, lessons: p.lessons.filter((_, n) => n !== i) });

export const setConcept = (p: PlanInput, i: number, j: number, change: Partial<Pick<ConceptInput, "title" | "goal">>) =>
  withLesson(p, i, (l) => ({ ...l, concepts: l.concepts.map((c, n) => (n === j ? { ...c, ...change } : c)) }));

export const addConcept = (p: PlanInput, i: number) =>
  withLesson(p, i, (l) => ({ ...l, concepts: [...l.concepts, newConcept()] }));

export const removeConcept = (p: PlanInput, i: number, j: number) =>
  withLesson(p, i, (l) => ({ ...l, concepts: l.concepts.filter((_, n) => n !== j) }));

/** Past the first or last concept, it moves into the lesson before or after. */
export function moveConcept(p: PlanInput, i: number, j: number, by: 1 | -1): PlanInput {
  const lesson = p.lessons[i]!;
  const concept = lesson.concepts[j]!;
  const without = lesson.concepts.filter((_, n) => n !== j);
  if (lesson.concepts[j + by])
    return withLesson(p, i, (l) => ({ ...l, concepts: without.toSpliced(j + by, 0, concept) }));
  if (!p.lessons[i + by]) return p;
  return withLesson(withLesson(p, i, (l) => ({ ...l, concepts: without })), i + by, (l) => ({
    ...l,
    concepts: by === 1 ? [concept, ...l.concepts] : [...l.concepts, concept],
  }));
}

/** Gives a whole slide PDF to one lesson, or to none. */
export const assignSlides = (p: PlanInput, file: string, lesson: number | null): PlanInput => ({
  ...p,
  lessons: p.lessons.map((l, n) => {
    if (n === lesson) return l.slides.includes(file) ? l : { ...l, slides: [...l.slides, file] };
    return { ...l, slides: l.slides.filter((f) => f !== file) };
  }),
});

export const setTextbook = (p: PlanInput, i: number, textbook: TextbookRef[]) => withLesson(p, i, (l) => ({ ...l, textbook }));

/** Titles of the current plan's lessons and concepts that are no longer in the new one. */
export function removedFrom(current: Plan, next: PlanInput): string[] {
  const lessons = new Set(next.lessons.map((l) => l.id));
  const concepts = new Set(next.lessons.flatMap((l) => l.concepts.map((c) => c.id)));
  return current.lessons.flatMap((l) => [
    ...(lessons.has(l.id) ? [] : [l.title]),
    ...l.concepts.filter((c) => !concepts.has(c.id)).map((c) => c.title),
  ]);
}
