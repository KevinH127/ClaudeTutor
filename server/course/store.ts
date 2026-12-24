import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { ChatMessage, Draft, Materials, Plan, Progress } from "../../shared/types.ts";
import { CourseFileError, parsePlan, parseProgress, renderPlan, renderProgress } from "./markdown.ts";
import { withoutFile } from "./plan.ts";

export class NotFoundError extends Error {}

/** Writes to a temporary file first, so a crash can't leave a half-written one. */
export function writeFileSafely(path: string, text: string): void {
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

/** Uses the Mac's own Trash, so anything deleted by mistake can be put back. */
function moveToTrash(path: string): void {
  try {
    execFileSync("/usr/bin/trash", ["-s", resolve(path)], { stdio: "pipe" });
  } catch (e) {
    console.error(e);
    throw new Error("It couldn't be moved to the Trash, so it wasn't deleted.");
  }
}

/** Reads and writes course folders. Every method is synchronous, so updates can't interleave. */
export class CourseStore {
  constructor(
    private root: string,
    private trash: (path: string) => void = moveToTrash,
  ) {}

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

  /** Moves the whole course to the Trash, including its progress and chats. */
  delete(slug: string): void {
    this.trash(this.dir(slug));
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

  /** Moves a file, or "syllabus", to the Trash and takes it out of the plan. Lessons and progress stay. */
  deleteMaterial(slug: string, file: string): void {
    const { slides, textbook } = this.materials(slug);
    const files =
      file === "syllabus"
        ? ["syllabus.pdf", "syllabus.md"].filter((f) => existsSync(this.materialPath(slug, f)))
        : [...slides, ...textbook].filter((f) => f === file);
    if (!files.length) throw new NotFoundError("That file isn't in this course.");
    // Read first, so a course file broken by hand stops this before anything is moved.
    const plan = this.readPlan(slug);
    const draft = this.readDraft(slug);
    for (const f of files) this.trash(this.materialPath(slug, f));
    if (file === "syllabus") return;
    if (plan) this.writePlan(slug, withoutFile(plan, file));
    if (draft) {
      const undo = draft.undo && withoutFile(draft.undo, file);
      this.writeDraft(slug, { ...draft, plan: withoutFile(draft.plan, file), ...(undo ? { undo } : {}) });
    }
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

  /** When any lesson's chat last changed. */
  lastStudied(slug: string): Date | null {
    const dir = join(this.dir(slug), "sessions");
    if (!existsSync(dir)) return null;
    const times = readdirSync(dir)
      .filter((f) => f.endsWith(".jsonl"))
      .map((f) => statSync(join(dir, f)).mtimeMs);
    return times.length ? new Date(Math.max(...times)) : null;
  }

  /** `chat` is "jsonl" for the lesson itself, or "side.jsonl" for its side chat. */
  readChat(slug: string, lessonId: string, chat: "jsonl" | "side.jsonl" = "jsonl"): ChatMessage[] {
    const path = this.sessionPath(slug, lessonId, chat);
    if (!existsSync(path)) return [];
    return readFileSync(path, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as ChatMessage);
  }

  appendChat(slug: string, lessonId: string, m: ChatMessage): void {
    appendFileSync(this.sessionPath(slug, lessonId, "jsonl"), JSON.stringify(m) + "\n");
  }

  /** Saves a question asked in the side chat with its answer. */
  appendSideChat(slug: string, lessonId: string, messages: ChatMessage[]): void {
    appendFileSync(this.sessionPath(slug, lessonId, "side.jsonl"), messages.map((m) => JSON.stringify(m) + "\n").join(""));
  }

  clearSideChat(slug: string, lessonId: string): void {
    rmSync(this.sessionPath(slug, lessonId, "side.jsonl"), { force: true });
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
