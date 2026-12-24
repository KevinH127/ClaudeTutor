import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { ChatMessage, Draft, Materials, Plan, Progress } from "../../shared/types.ts";
import { CourseFileError, parsePlan, parseProgress, renderPlan, renderProgress } from "./markdown.ts";

export class NotFoundError extends Error {}

/** Writes to a temporary file first, so a crash can't leave a half-written one. */
export function writeFileSafely(path: string, text: string): void {
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

/** Reads and writes course folders. Every method is synchronous, so updates can't interleave. */
export class CourseStore {
  constructor(private root: string) {}

  list(): { slug: string; name: string; error: string | null }[] {
    if (!existsSync(this.root)) return [];
    return readdirSync(this.root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && /^[a-z0-9-]+$/.test(e.name))
      .map(({ name: slug }) => {
        let name = slug;
        try {
          const draft = this.readDraft(slug);
          if (draft) name = draft.plan.name;
          const plan = this.readPlan(slug);
          if (plan) name = plan.name;
          this.readProgress(slug);
          return { slug, name, error: null };
        } catch (e) {
          return { slug, name, error: (e as Error).message };
        }
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  create(name: string): string {
    const trimmed = name.trim();
    if (!trimmed) throw new Error("The course needs a name.");
    const base =
      trimmed
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "")
        .slice(0, 60) || "course";
    let slug = base;
    for (let n = 2; existsSync(join(this.root, slug)); n++) slug = `${base}-${n}`;
    for (const sub of ["materials/slides", "materials/textbook", "sessions"])
      mkdirSync(join(this.root, slug, sub), { recursive: true });
    const plan: Plan = { name: trimmed, details: "", exams: [], lessons: [], uncoveredTopics: [] };
    this.writeDraft(slug, { state: "empty", message: "", plan });
    return slug;
  }

  dir(slug: string): string {
    const path = join(this.root, slug);
    if (!/^[a-z0-9-]+$/.test(slug) || !existsSync(path)) throw new NotFoundError(`There is no course called ${slug}.`);
    return path;
  }

  /** The course's files. Slides and textbooks are paths like slides/lecture1.pdf. */
  materials(slug: string): Materials {
    const pdfs = (folder: string) =>
      readdirSync(join(this.dir(slug), "materials", folder))
        .filter((f) => f.toLowerCase().endsWith(".pdf") && !f.startsWith("."))
        .sort(new Intl.Collator("en", { numeric: true }).compare)
        .map((f) => `${folder}/${f}`);
    const { text, pdf } = this.syllabus(slug);
    return { syllabus: text !== null || pdf !== null, slides: pdfs("slides"), textbook: pdfs("textbook") };
  }

  materialPath(slug: string, file: string): string {
    return join(this.dir(slug), "materials", file);
  }

  /** The syllabus can be pasted text, a PDF, or both. */
  syllabus(slug: string): { text: string | null; pdf: string | null } {
    return {
      text: this.read(slug, "materials/syllabus.md"),
      pdf: existsSync(this.materialPath(slug, "syllabus.pdf")) ? "syllabus.pdf" : null,
    };
  }

  writeSyllabus(slug: string, text: string): void {
    writeFileSafely(this.materialPath(slug, "syllabus.md"), text);
  }

  removeSyllabus(slug: string, kind: "text" | "pdf"): void {
    rmSync(this.materialPath(slug, kind === "text" ? "syllabus.md" : "syllabus.pdf"), { force: true });
  }

  readPlan(slug: string): Plan | null {
    const text = this.read(slug, "course.md");
    return text === null ? null : parsePlan(text);
  }

  writePlan(slug: string, p: Plan): void {
    this.readPlan(slug); // refuses to overwrite a file broken by hand
    writeFileSafely(join(this.dir(slug), "course.md"), renderPlan(p));
  }

  readProgress(slug: string): Progress {
    const text = this.read(slug, "progress.md");
    return text === null ? { currentLessonId: null, lessons: {}, concepts: {}, results: [] } : parseProgress(text);
  }

  writeProgress(slug: string, p: Progress): void {
    this.readProgress(slug);
    const plan = this.readPlan(slug);
    if (!plan) throw new Error("This course doesn't have a plan yet.");
    writeFileSafely(join(this.dir(slug), "progress.md"), renderProgress(p, plan));
  }

  readDraft(slug: string): Draft | null {
    const text = this.read(slug, "draft.json");
    if (text === null) return null;
    try {
      return { rev: "", ...JSON.parse(text) } as Draft;
    } catch (e) {
      throw new CourseFileError("draft.json", (e as Error).message);
    }
  }

  writeDraft(slug: string, d: Omit<Draft, "rev"> | null): void {
    const path = join(this.dir(slug), "draft.json");
    if (d) writeFileSafely(path, JSON.stringify({ ...d, rev: randomUUID() }, null, 2));
    else rmSync(path, { force: true });
  }

  readChat(slug: string, lessonId: string): ChatMessage[] {
    const path = this.sessionPath(slug, lessonId, "jsonl");
    if (!existsSync(path)) return [];
    return readFileSync(path, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as ChatMessage);
  }

  appendChat(slug: string, lessonId: string, m: ChatMessage): void {
    appendFileSync(this.sessionPath(slug, lessonId, "jsonl"), JSON.stringify(m) + "\n");
  }

  photoPath(slug: string, lessonId: string, name: string): string {
    if (!/^[a-f0-9-]+\.jpg$/.test(name)) throw new NotFoundError("Unknown photo.");
    const dir = this.sessionPath(slug, lessonId, "photos");
    mkdirSync(dir, { recursive: true });
    return join(dir, name);
  }

  /** The teaching instructions this lesson's chat last received. */
  readInstructions(slug: string, lessonId: string): string | null {
    const path = this.sessionPath(slug, lessonId, "instructions.md");
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  }

  writeInstructions(slug: string, lessonId: string, text: string): void {
    writeFileSafely(this.sessionPath(slug, lessonId, "instructions.md"), text);
  }

  private sessionPath(slug: string, lessonId: string, end: string): string {
    if (!/^[a-z0-9]+$/.test(lessonId)) throw new NotFoundError("Unknown lesson.");
    return join(this.dir(slug), "sessions", `${lessonId}.${end}`);
  }

  private read(slug: string, file: string): string | null {
    const path = join(this.dir(slug), file);
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  }
}
