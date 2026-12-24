import { currentStep } from "../../shared/lesson.ts";
import { practiceKind } from "../../shared/practice.ts";
import type { Concept, Lesson, Plan, Progress, Review } from "../../shared/types.ts";

/** The lesson's files, as paths the teacher can open. */
export function fileList(lesson: Lesson): string {
  const files = [
    ...lesson.slides.map((s) => `materials/${s}`),
    ...lesson.textbook.map((t) => `materials/${t.file}, pages ${t.startPage}-${t.endPage} (${t.label})`),
  ];
  return files.length ? `Lesson files: ${files.join("; ")}.` : "This lesson has no files.";
}

/** Tells the teacher what to do at the lesson's current step. */
export function directive(plan: Plan, progress: Progress, lessonId: string): string {
  const lesson = plan.lessons.find((l) => l.id === lessonId)!;
  const record = progress.lessons[lessonId]!;
  if (record.review) return reviewDirective(lesson, progress, record.review);
  const step = currentStep(record);
  const { recap } = record;
  const all = plan.lessons.flatMap((l) => l.concepts);
  const concept = (id: string) => all.find((c) => c.id === id)!;
  const ids = lesson.concepts.map((c) => `${c.id} = ${c.title}`).join("; ");

  switch (step.kind) {
    case "teaching": {
      const c = concept(step.conceptId);
      const first = lesson.concepts.every((x) =>
        ["not_started", "in_progress"].includes(progress.concepts[x.id]?.status ?? "not_started"),
      );
      return [
        `The lesson is "${lesson.title}". ${fileList(lesson)}`,
        first &&
          `If you haven't yet, list the lesson's concepts first: ${lesson.concepts.map((x) => x.title).join("; ")}.`,
        recap.length &&
          `Before the new material, briefly recap what the student found hard earlier, without asking questions: ${recap.map((id) => concept(id).title).join("; ")}.`,
        `Teach only: ${c.title}. Goal: ${c.goal}. ${step.pending ? "It hasn't been fully explained yet, so explain it now." : "You have already explained it, so just respond to the student."}`,
        `Then invite questions and stop. If the student says they are ready for the question, call advance.`,
      ]
        .filter(Boolean)
        .join("\n");
    }
    case "concept_question":
      if (practiceKind(concept(step.conceptId)))
        return step.question === null
          ? setPractice(plan, lesson, concept(step.conceptId))
          : reviewPractice(step.question, concept(step.conceptId));
      if (step.question === null)
        return `Ask exactly one exam-style question on "${concept(step.conceptId).title}" by calling ask_question with conceptIds ["${step.conceptId}"]. Then stop and wait for the answer.`;
      return marking(step.question, `on "${concept(step.conceptId).title}"`);
    case "concept_done":
      return `The question on "${concept(step.conceptId).title}" is finished. Do not start the next concept. Answer anything the student asks. If they ask to move on, call advance.`;
    case "lesson_question":
      if (step.question === null)
        return `All concepts are taught. Ask an exam-style question on the lesson as a whole, question ${step.number} of 2, combining ideas from more than one concept where possible${step.number === 2 ? " and different from the first" : ""}. Ask it by calling ask_question with the IDs of the concepts it tests. Then stop and wait for the answer. Concept IDs: ${ids}.`;
      return marking(step.question, `on the whole lesson, ${step.number} of 2. Concept IDs: ${ids}`);
    case "summary":
      return `The lesson's questions are finished. Close the lesson in two or three sentences, then call save_summary with a short note for the next lesson's teacher: what was covered, what the student found hard, and which explanations helped.`;
    case "done":
      return `This lesson is finished. Answer anything the student asks about it. If they want the next lesson, point them to the Next lesson button.`;
  }
}

/** What to do while the student goes over a covered concept again. */
function reviewDirective(lesson: Lesson, progress: Progress, step: Review): string {
  const c = lesson.concepts.find((x) => x.id === step.conceptId)!;
  const past = progress.results.filter((r) => r.lessonId === lesson.id && r.conceptIds.includes(c.id));
  const missed = past.filter((r) => r.outcome === "incorrect" && r.flagged.includes(c.id) && r.note).map((r) => r.note);
  const place = `The student has gone back to a concept covered earlier: "${c.title}". Their place in the lesson is saved, so don't continue the lesson.`;
  switch (step.kind) {
    case "teaching":
      return [
        `${place} ${fileList(lesson)}`,
        step.pending
          ? practiceKind(c)
            ? `Walk through a full solution now, step by step, starting from what the student tried. Goal: ${c.goal}.`
            : `Explain it again now, in a different way from before and with a new example. Goal: ${c.goal}.`
          : "You have already explained it again, so just respond to the student.",
        step.pending && missed.length && `Focus on what they got wrong: ${missed.join("; ")}.`,
        "Then invite questions and stop. If the student says they are ready for a question, call advance.",
      ]
        .filter(Boolean)
        .join("\n");
    case "concept_question":
      if (step.question !== null && practiceKind(c)) return `${place}\n${reviewPractice(step.question, c)}`;
      if (step.question !== null) return `${place}\n${marking(step.question, `on "${c.title}"`)}`;
      return [
        place,
        `${practiceKind(c) ? "Set one new problem that is similar and uses the same ideas" : "Ask exactly one new exam-style question on it"} by calling ask_question with conceptIds ["${c.id}"]. Then stop and wait for the answer.`,
        past.length && `Make it clearly different from the ones already asked:\n${past.map((r) => `- ${r.question}`).join("\n")}`,
      ]
        .filter(Boolean)
        .join("\n");
    case "concept_done":
      return `${place} The new question on it is finished. Answer anything the student asks. If they ask to return to the lesson, call advance.`;
  }
}

/** Hands over a practice problem or build task without teaching it. */
function setPractice(plan: Plan, lesson: Lesson, c: Concept): string {
  const what = practiceKind(c) === "build" ? "build task" : "practice";
  const before = plan.lessons
    .slice(0, plan.lessons.indexOf(lesson))
    .flatMap((l) => l.concepts.filter((x) => practiceKind(x) === "problem").map((x) => `- ${l.title}: ${x.title} (${x.goal})`));
  const again = /\b(again|past|earlier|previous|re-?solve|random)\b/i.test(`${c.title} ${c.goal}`) && before.length > 0;
  return [
    `Now set this ${what} for the student to try on their own: "${c.title}". ${c.goal} ${fileList(lesson)}`,
    `Give it by calling ask_question once with conceptIds ["${c.id}"], with everything needed to start. If it covers several problems, put them all in that one question, numbered in order. Don't explain how to solve it, and give no hints. Then stop and wait for their work.`,
    again && `Earlier problems, if this goes back to any:\n${before.join("\n")}`,
  ]
    .filter(Boolean)
    .join("\n");
}

const reviewPractice = (question: string, c: Concept) =>
  `The student is working on "${c.title}". They were given: "${question}"
If they send their work, review it. If something fails, show an input where it goes wrong and let them try again, without giving the solution; don't call record_answer yet. Once everything works, or they give up or ask for the solution, finish the review and call record_answer. If they ask something, help without giving the solution away.`;

const marking = (question: string, about: string) =>
  `The student has been asked this question (${about}): "${question}"\nIf their message is an attempt, mark it, explain any mistake, and call record_answer. If it isn't, help without giving the answer away.`;
