import { z } from "zod";
import type { Plan, PlanInput, Progress } from "../../shared/types.ts";

const id = z.string().nullable().describe("The existing ID, or null for something new");
export const planInputSchema: z.ZodType<PlanInput> & z.ZodObject = z.object({
  name: z.string(),
  details: z.string().describe("Two to four sentences a tutor should know about the course: level, textbook, aims, marking"),
  exams: z
    .array(z.object({ name: z.string(), date: z.string().nullable(), weight: z.string().nullable() }))
    .describe("Tests and exams, only as the syllabus or slides state them"),
  lessons: z.array(
    z.object({
      id,
      title: z.string(),
      slides: z.array(z.string()).describe("Whole slide PDFs, such as slides/lecture1.pdf"),
      textbook: z.array(
        z.object({
          file: z.string(),
          startPage: z.number().int().describe("Page position in the PDF, not the printed number"),
          endPage: z.number().int(),
          label: z.string().describe("Such as Section 5.1"),
        }),
      ),
      concepts: z.array(z.object({ id, title: z.string(), goal: z.string().describe("What the student should be able to do") })),
    }),
  ),
  uncoveredTopics: z.array(z.string()).describe("Syllabus topics that no uploaded file covers"),
});

/** Keeps the IDs of lessons and concepts found in the `existing` plans, and gives new ones to the rest. */
export function assignIds(input: PlanInput, existing: (Plan | null)[], progress: Progress): Plan {
  const lessons = existing.flatMap((p) => p?.lessons ?? []);
  const lessonIds = new Set(lessons.map((l) => l.id));
  const conceptIds = new Set(lessons.flatMap((l) => l.concepts.map((c) => c.id)));
  const counter = (prefix: string, used: Iterable<string>) => {
    let last = Math.max(0, ...[...used].map((x) => Number(x.slice(prefix.length)) || 0));
    return () => `${prefix}${++last}`;
  };
  const newLesson = counter("l", [...lessonIds, ...Object.keys(progress.lessons)]);
  const newConcept = counter("c", [...conceptIds, ...Object.keys(progress.concepts)]);
  // Each known ID can be claimed once.
  const claim = (known: Set<string>, wanted: string | null, create: () => string) =>
    wanted !== null && known.delete(wanted) ? wanted : create();

  return {
    ...input,
    lessons: input.lessons.map((l) => ({
      ...l,
      id: claim(lessonIds, l.id, newLesson),
      concepts: l.concepts.map((c) => ({ ...c, id: claim(conceptIds, c.id, newConcept) })),
    })),
  };
}

/** What must be fixed before a plan can be used. `files` maps each uploaded PDF to its page count. */
export function planProblems(plan: Plan, files: Record<string, number>): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  plan.lessons.forEach((l, i) => {
    const name = `Lesson ${i + 1}`;
    if (!l.title.trim()) problems.push(`${name} needs a title`);
    for (const f of l.slides) {
      if (!(f in files)) problems.push(`${name} uses ${f}, which isn't uploaded`);
      else if (seen.has(f)) problems.push(`${f} is in more than one lesson`);
      seen.add(f);
    }
    for (const t of l.textbook) {
      const pages = files[t.file];
      if (pages === undefined) problems.push(`${name} uses ${t.file}, which isn't uploaded`);
      else if (t.startPage < 1 || t.endPage < t.startPage || t.endPage > pages)
        problems.push(`${name} uses pages ${t.startPage}-${t.endPage} of ${t.file}, which has ${pages} pages`);
    }
    if (!l.concepts.length) problems.push(`${name} has no concepts`);
    if (l.concepts.some((c) => !c.title.trim())) problems.push(`${name} has a concept without a title`);
  });
  return problems;
}

/** The plan without a file. Its lessons and concepts stay. */
export function withoutFile(plan: Plan, file: string): Plan {
  return {
    ...plan,
    lessons: plan.lessons.map((l) => ({
      ...l,
      slides: l.slides.filter((f) => f !== file),
      textbook: l.textbook.filter((t) => t.file !== file),
    })),
  };
}

export function unassignedSlides(plan: Plan, slideFiles: string[]): string[] {
  const used = new Set(plan.lessons.flatMap((l) => l.slides));
  return slideFiles.filter((f) => !used.has(f));
}
