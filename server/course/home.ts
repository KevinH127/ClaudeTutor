import { continueLessonId, currentStep } from "../../shared/lesson.ts";
import type { HomeCourse } from "../../shared/types.ts";
import type { CourseStore } from "./store.ts";

/** Every course for the home page, the one studied last first. */
export function homeCourses(store: CourseStore): HomeCourse[] {
  const courses = store.list().map((summary): HomeCourse => {
    const { slug, name, error } = summary;
    const nothing = { about: name, draft: null, covered: 0, concepts: 0, lastStudied: null, next: null, review: [], exams: [] };
    if (error) return { ...summary, ...nothing };
    const plan = store.readPlan(slug);
    const lastStudied = store.lastStudied(slug)?.toISOString() ?? null;
    const draft = store.readDraft(slug)?.state ?? null;
    if (!plan) return { ...summary, ...nothing, draft, lastStudied };

    const progress = store.readProgress(slug);
    const concepts = plan.lessons.flatMap((l, i) =>
      l.concepts.map((c, j) => ({
        lessonId: l.id,
        conceptId: c.id,
        title: `${i + 1}.${j + 1} ${c.title}`,
        status: progress.concepts[c.id]?.status ?? "not_started",
      })),
    );
    const nextId = continueLessonId(plan, progress);
    const number = plan.lessons.findIndex((l) => l.id === nextId) + 1;
    const record = nextId ? progress.lessons[nextId] : undefined;
    const step = record && currentStep(record);
    return {
      ...summary,
      about: `${name} ${plan.details}`,
      draft,
      covered: concepts.filter((c) => c.status === "taught" || c.status === "needs_review").length,
      concepts: concepts.length,
      lastStudied,
      next: nextId
        ? {
            lessonId: nextId,
            number,
            title: plan.lessons[number - 1]!.title,
            started: record !== undefined,
            concept: (step && "conceptId" in step && concepts.find((c) => c.conceptId === step.conceptId)?.title) || null,
          }
        : null,
      review: concepts.filter((c) => c.status === "needs_review").map(({ status: _, ...c }) => c),
      exams: plan.exams,
    };
  });
  // Courses come sorted by name, which decides between those not studied yet.
  return courses.sort((a, b) => (b.lastStudied ?? "").localeCompare(a.lastStudied ?? ""));
}
