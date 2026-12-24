import { parse, stringify } from "yaml";
import { z } from "zod";
import type { ConceptStatus, Plan, Progress } from "../../shared/types.ts";

export class CourseFileError extends Error {
  constructor(
    public file: string,
    problem: string,
  ) {
    super(`${file} has a problem: ${problem}`);
  }
}

const planSchema: z.ZodType<Plan> = z.object({
  name: z.string().min(1),
  details: z.string(),
  exams: z.array(z.object({ name: z.string(), date: z.string().nullable(), weight: z.string().nullable() })),
  lessons: z.array(
    z.object({
      id: z.string().regex(/^[a-z0-9]+$/),
      title: z.string(),
      slides: z.array(z.string()),
      textbook: z.array(
        z.object({ file: z.string(), startPage: z.number().int(), endPage: z.number().int(), label: z.string() }),
      ),
      concepts: z.array(z.object({ id: z.string().regex(/^[a-z0-9]+$/), title: z.string(), goal: z.string() })),
    }),
  ),
  uncoveredTopics: z.array(z.string()),
});

const conceptId = z.string();
const question = z.string().nullable();
const conceptSteps = [
  z.object({ kind: z.literal("teaching"), conceptId, pending: z.boolean().optional() }),
  z.object({ kind: z.literal("concept_question"), conceptId, question }),
  z.object({ kind: z.literal("concept_done"), conceptId }),
] as const;
const stepSchema = z.discriminatedUnion("kind", [
  ...conceptSteps,
  z.object({
    kind: z.literal("lesson_question"),
    number: z.union([z.literal(1), z.literal(2)]),
    question,
    conceptIds: z.array(z.string()),
  }),
  z.object({ kind: z.literal("summary") }),
  z.object({ kind: z.literal("done") }),
]);
const progressSchema: z.ZodType<Progress> = z.object({
  currentLessonId: z.string().nullable(),
  lessons: z.record(
    z.string(),
    z.object({
      step: stepSchema,
      review: z.discriminatedUnion("kind", conceptSteps).optional(),
      recap: z.array(z.string()),
      sessionId: z.string().nullable(),
      summary: z.string().nullable(),
    }),
  ),
  concepts: z.record(
    z.string(),
    z.object({
      status: z.enum(["not_started", "in_progress", "taught", "needs_review"]),
      date: z.string().nullable(),
    }),
  ),
  results: z.array(
    z.object({
      lessonId: z.string(),
      conceptIds: z.array(z.string()),
      scope: z.enum(["concept", "lesson"]),
      question: z.string(),
      outcome: z.enum(["correct", "incorrect", "skipped"]),
      note: z.string(),
      flagged: z.array(z.string()),
      date: z.string(),
    }),
  ),
});

function readBlock<T>(file: string, text: string, schema: z.ZodType<T>): T {
  const block = /^---\n([\s\S]*?\n)---(\n|$)/.exec(text.replaceAll("\r\n", "\n"))?.[1];
  if (!block) throw new CourseFileError(file, "the data block between the --- lines at the top is missing.");
  let data: unknown;
  try {
    data = parse(block);
  } catch (e) {
    throw new CourseFileError(file, (e as Error).message);
  }
  const parsed = schema.safeParse(data);
  if (!parsed.success) throw new CourseFileError(file, z.prettifyError(parsed.error));
  return parsed.data;
}

const withBlock = (data: unknown, body: string[]) =>
  [
    `---\n${stringify(data, { aliasDuplicateObjects: false, lineWidth: 0 })}---`,
    "<!-- ClaudeTutor rewrites everything below this line. To change something, edit the block above. -->",
    ...body,
  ].join("\n\n") + "\n";

export const parsePlan = (text: string) => readBlock("course.md", text, planSchema);
export const parseProgress = (text: string) => readBlock("progress.md", text, progressSchema);

export function renderPlan(p: Plan): string {
  const body = [`# ${p.name}`, p.details];
  if (p.exams.length)
    body.push(
      "## Exams",
      p.exams.map((e) => `- ${[e.name, e.date, e.weight].filter(Boolean).join(", ")}`).join("\n"),
    );
  p.lessons.forEach((l, i) => {
    const sources = [
      ...l.slides.map((s) => `- Slides: ${s}`),
      ...l.textbook.map((t) => `- Textbook: ${t.file}, ${t.label} (PDF pages ${t.startPage}-${t.endPage})`),
    ];
    body.push(`## Lesson ${i + 1}: ${l.title}`, sources.join("\n"));
    body.push(l.concepts.map((c, j) => `${i + 1}.${j + 1} **${c.title}**: ${c.goal}`).join("\n\n"));
  });
  if (p.uncoveredTopics.length)
    body.push("## In the syllabus, but no material uploaded yet", p.uncoveredTopics.map((t) => `- ${t}`).join("\n"));
  return withBlock(p, body.filter(Boolean));
}

const statusText: Record<ConceptStatus, string> = {
  not_started: "not started",
  in_progress: "in progress",
  taught: "taught",
  needs_review: "needs review",
};

export function renderProgress(p: Progress, plan: Plan): string {
  const body = [`# Progress: ${plan.name}`];
  plan.lessons.forEach((l, i) => {
    const lines = l.concepts.map((c, j) => {
      const record = p.concepts[c.id];
      const date = record?.date ? ` (${record.date})` : "";
      return `- ${i + 1}.${j + 1} ${c.title}: ${statusText[record?.status ?? "not_started"]}${date}`;
    });
    body.push(`## Lesson ${i + 1}: ${l.title}`, lines.join("\n"));
    const summary = p.lessons[l.id]?.summary;
    if (summary) body.push(`Summary: ${summary}`);
    const results = p.results.filter((r) => r.lessonId === l.id);
    if (results.length)
      body.push(
        results.map((r) => `- ${r.scope} question, ${r.outcome}${r.note ? `: ${r.note}` : ""}`).join("\n"),
      );
  });
  return withBlock(p, body.filter(Boolean));
}
