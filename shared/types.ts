export type Concept = { id: string; title: string; goal: string };
/** `file` paths, here and in Lesson.slides, are relative to the course's materials folder. */
export type TextbookRef = { file: string; startPage: number; endPage: number; label: string };
export type Lesson = {
  id: string;
  title: string;
  slides: string[];
  textbook: TextbookRef[];
  concepts: Concept[];
};
export type Exam = { name: string; date: string | null; weight: string | null };
export type Plan = {
  name: string;
  details: string;
  exams: Exam[];
  lessons: Lesson[];
  uncoveredTopics: string[];
};

export type Step =
  /** `pending` until a reply explaining the concept has finished. */
  | { kind: "teaching"; conceptId: string; pending?: boolean }
  | { kind: "concept_question"; conceptId: string; question: string | null }
  | { kind: "concept_done"; conceptId: string }
  | { kind: "lesson_question"; number: 1 | 2; question: string | null; conceptIds: string[] }
  | { kind: "summary" }
  | { kind: "done" };

export type ConceptStatus = "not_started" | "in_progress" | "taught" | "needs_review";
export type QuestionResult = {
  lessonId: string;
  conceptIds: string[];
  scope: "concept" | "lesson";
  question: string;
  outcome: "correct" | "incorrect" | "skipped";
  note: string;
  flagged: string[];
  date: string;
};
export type LessonRecord = {
  step: Step;
  /** An earlier concept being gone over again. `step` keeps the student's place in the lesson. */
  review?: Review;
  recap: string[];
  sessionId: string | null;
  summary: string | null;
};
export type Progress = {
  currentLessonId: string | null;
  lessons: Record<string, LessonRecord>;
  concepts: Record<string, { status: ConceptStatus; date: string | null }>;
  results: QuestionResult[];
};

/** `rev` changes with every save, so an out-of-date page can't overwrite newer edits. */
export type Draft = {
  state: "empty" | "reading" | "ready" | "failed";
  message: string;
  plan: Plan;
  rev: string;
  /** A change the student asked Claude to make, until it has been made. */
  request?: string;
  /** What was asked and answered in this edit. It ends with the draft, when the plan is approved or discarded. */
  talk?: { request: string; reply: string }[];
  /** What Claude says about the last change it made. */
  note?: string;
  /** The plan before that change. */
  undo?: Plan;
};
/** `images` are photo names, served by the lesson's photos route. */
export type Review = Extract<Step, { conceptId: string }>;
export type ChatMessage = {
  role: "user" | "teacher";
  text: string;
  at: string;
  images?: string[];
  /** A reply that stopped partway. */
  cut?: boolean;
  /** The stepKey of the student's place when this was sent, or when the reply ended. */
  step?: string;
};

export type FailReason = "limit" | "auth" | "network" | "session_missing" | "other";
export type TurnInput =
  | { text: string; images?: string[] }
  | { action: "start" | "retry" }
  /** `at` is the stepKey of the step on screen, so an out-of-date page can't move the lesson. */
  | { action: "advance" | "skip" | "back"; at?: string }
  | { action: "review"; conceptId: string; how: "explain" | "question"; at?: string };
export type TurnEvent =
  | { type: "text"; delta: string }
  | { type: "page"; file: string; page: number }
  | { type: "progress"; progress: Progress }
  | { type: "error"; reason: FailReason; message: string }
  | { type: "end" };
export type CourseSummary = { slug: string; name: string; error: string | null };
/** A course as shown on the home page. */
export type HomeCourse = CourseSummary & {
  /** Its name and description, for choosing an icon. */
  about: string;
  /** A plan being made or waiting to be approved. */
  draft: Draft["state"] | null;
  /** How many concepts have been taught, out of all of them. */
  covered: number;
  concepts: number;
  /** When a message was last sent or answered. */
  lastStudied: string | null;
  /** The lesson to continue. `concept` is the one being taught there. */
  next: { lessonId: string; number: number; title: string; started: boolean; concept: string | null } | null;
  review: { lessonId: string; conceptId: string; title: string }[];
  exams: Exam[];
};
export type CourseView = {
  slug: string;
  name: string;
  plan: Plan | null;
  progress: Progress;
  draft: Draft | null;
  materials: Materials;
  unassignedSlides: string[];
  continueLessonId: string | null;
};
export type Status = { login: string; poppler: boolean };
/** `running` is true while a reply is still being written. */
export type ChatView = { messages: ChatMessage[]; running: boolean };

/** A plan being written or edited. New lessons and concepts have no ID yet. */
export type ConceptInput = Omit<Concept, "id"> & { id: string | null };
export type LessonInput = Omit<Lesson, "id" | "concepts"> & { id: string | null; concepts: ConceptInput[] };
export type PlanInput = Omit<Plan, "lessons"> & { lessons: LessonInput[] };
export type FileKind = "syllabus" | "slides" | "textbook";
export type Materials = { syllabus: boolean; slides: string[]; textbook: string[] };

export type UsageLimit = { percent: number; resetsAt: string | null };
/** How much of the Claude plan is used. A limit is null when Claude doesn't report it. */
export type Usage = { fiveHour: UsageLimit | null; week: UsageLimit | null };
