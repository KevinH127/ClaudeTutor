import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { z } from "zod";
import type { Draft, Plan } from "../../shared/types.ts";
import { coursePages } from "../course/pdf.ts";
import { assignIds, planInputSchema, planProblems } from "../course/plan.ts";
import { writeFileSafely, type CourseStore } from "../course/store.ts";
import { BusyError, failMessage } from "../lesson/service.ts";
import type { Settings } from "../settings.ts";
import type { AgentOutcome, AgentRunner } from "./runner.ts";

const outlineSchema = z.object({
  title: z.string(),
  concepts: z.array(z.object({ title: z.string(), goal: z.string() })),
});
type Outline = z.infer<typeof outlineSchema>;
const planSchema = planInputSchema.omit({ name: true });
const changeSchema = planSchema.extend({
  summary: z.string().describe("One or two sentences telling the student what you changed, or why you changed nothing"),
});
const jsonSchema = (s: z.ZodType) => z.toJSONSchema(s, { target: "draft-7" }) as Record<string, unknown>;

const AT_ONCE = 3;

/** What happened earlier in this edit: the conversation, and anything taken out of the plan since. */
function soFar(plan: Plan, talk: NonNullable<Draft["talk"]>, before: (Plan | null | undefined)[]): string {
  const kept = new Set(plan.lessons.flatMap((l) => l.concepts.map((c) => c.id)));
  const removed = before.flatMap((p) => p?.lessons ?? []).flatMap((l) => {
    const concepts = l.concepts.filter((c) => !kept.has(c.id));
    for (const c of concepts) kept.add(c.id);
    return concepts.length ? [{ id: l.id, title: l.title, slides: l.slides, textbook: l.textbook, concepts }] : [];
  });
  const parts = [
    talk.length &&
      `Earlier in this edit (the student may have undone or changed things since, so the plan above is how it is now):\n${talk.map((t) => `Student: ${t.request}\nYou: ${t.reply}`).join("\n\n")}`,
    removed.length && `Removed in this edit, in case the student wants it back:\n${JSON.stringify(removed)}`,
  ];
  return parts.filter(Boolean).map((p) => `${p}\n\n`).join("");
}

/** Stops the whole read, with a message for the user. */
class ReadError extends Error {}

/** Turns a course's files into a plan draft for the user to review. */
export class Reader {
  private running = new Set<string>();

  constructor(
    private store: CourseStore,
    private runner: AgentRunner,
    private settings: Settings,
  ) {
    for (const { slug, error } of store.list()) {
      const draft = error ? null : store.readDraft(slug);
      if (draft?.state !== "reading") continue;
      if (draft.request)
        store.writeDraft(slug, { ...draft, state: "ready", message: "Changing the plan was interrupted. Try again." });
      else
        store.writeDraft(slug, { ...draft, state: "failed", message: "Reading was interrupted. Try again." });
    }
  }

  isRunning(slug: string): boolean {
    return this.running.has(slug);
  }

  async buildDraft(slug: string): Promise<void> {
    if (this.running.has(slug)) throw new BusyError("Your files are already being read.");
    const { store } = this;
    const current = store.readPlan(slug);
    const old = store.readDraft(slug);
    // Edits waiting in a draft are kept, rather than going back to the approved plan.
    const base = old && old.plan.lessons.length ? old.plan : current;
    const empty = old?.plan ?? current!;
    const save = (state: Draft["state"], message: string, plan: Plan = base ?? empty) =>
      store.writeDraft(slug, { state, message, plan, ...(old?.talk ? { talk: old.talk } : {}) });
    this.running.add(slug);
    try {
      // Saved before anything slow, so the app shows that reading has started.
      save("reading", "Opening your files");
      const { outlines, unread } = await this.outlineAll(slug, (m) => save("reading", m));
      save("reading", "Putting the plan together");
      const plan = await this.combine(slug, base, outlines);
      const names = unread.map((f) => basename(f)).join(", ");
      save("ready", unread.length ? `Couldn't read ${names}, so it isn't in the plan.` : "", {
        ...plan,
        name: (base ?? empty).name,
      });
    } catch (e) {
      if (!(e instanceof ReadError)) console.error(e);
      save("failed", e instanceof ReadError ? e.message : failMessage("other", (e as Error).message));
    } finally {
      this.running.delete(slug);
    }
  }

  /** Changes the plan being reviewed the way the student asked. If that fails, the plan stays as it was. */
  async revisePlan(slug: string, request: string): Promise<void> {
    if (this.running.has(slug)) throw new BusyError("Claude is already working on this plan.");
    const { store } = this;
    const { plan: old, talk = [], undo } = store.readDraft(slug)!;
    this.running.add(slug);
    try {
      store.writeDraft(slug, { state: "reading", message: "Changing the plan", plan: old, talk, request });
      const prompt = await this.describe(slug, "Change the course plan the way the student asks.", old, this.savedOutlines(slug));
      const { plan, answer } = await this.askForPlan(slug, `${prompt}\n\n${soFar(old, talk, [store.readPlan(slug), undo])}The student asks:\n${request}`, old, changeSchema);
      const changed = JSON.stringify(plan) !== JSON.stringify(old);
      const note = String(answer.summary);
      store.writeDraft(slug, {
        state: "ready", message: "", plan, note, talk: [...talk, { request, reply: note }], ...(changed ? { undo: old } : {}),
      });
    } catch (e) {
      if (!(e instanceof ReadError)) console.error(e);
      const message = e instanceof ReadError ? e.message : failMessage("other", (e as Error).message);
      store.writeDraft(slug, { state: "ready", message: `The plan wasn't changed. ${message}`, plan: old, talk, request });
    } finally {
      this.running.delete(slug);
    }
  }

  private run(slug: string, prompt: string, schema: z.ZodType, resume?: string): Promise<AgentOutcome> {
    return this.runner.run(
      {
        courseDir: this.store.dir(slug),
        systemPrompt: readFileSync("prompts/reader.md", "utf8"),
        prompt,
        ...this.settings.reader,
        outputSchema: jsonSchema(schema),
        resume,
      },
      () => {},
    );
  }

  private outlinePath(slug: string, file: string): string {
    const hash = createHash("sha256").update(readFileSync(this.store.materialPath(slug, file))).digest("hex");
    return join(this.store.dir(slug), "outlines", `${hash}.json`);
  }

  /** Outlines made earlier. Files without one are left out. */
  private savedOutlines(slug: string): Record<string, Outline> {
    const outlines: Record<string, Outline> = {};
    for (const file of this.store.materials(slug).slides) {
      const saved = this.outlinePath(slug, file);
      if (existsSync(saved)) outlines[file] = outlineSchema.parse(JSON.parse(readFileSync(saved, "utf8")));
    }
    return outlines;
  }

  /** Outlines each slide PDF. Outlines are saved by file contents, so unchanged files are never read twice. */
  private async outlineAll(slug: string, report: (message: string) => void) {
    mkdirSync(join(this.store.dir(slug), "outlines"), { recursive: true });
    const { slides } = this.store.materials(slug);
    const pages = await coursePages(this.store, slug);
    const outlines = this.savedOutlines(slug);
    const unread: string[] = [];
    const queue: { file: string; saved: string }[] = [];

    for (const file of slides) if (!outlines[file]) queue.push({ file, saved: this.outlinePath(slug, file) });

    const total = queue.length;
    let done = 0;
    let stop: ReadError | null = null;
    const progress = () => report(`Reading slides: ${done} of ${total} done`);
    if (total) progress();
    else report("Reading the syllabus");

    const worker = async () => {
      for (let next = queue.shift(); next && !stop; next = queue.shift()) {
        const { file, saved } = next;
        const count = pages[file] ? `It has ${pages[file]} pages.` : "";
        const outcome = await this.run(slug, `Outline the slide PDF materials/${file}. ${count}`, outlineSchema);
        const outline = outcome.ok ? outlineSchema.safeParse(outcome.structured) : null;
        if (outline?.success) {
          outlines[file] = outline.data;
          writeFileSafely(saved, JSON.stringify(outline.data, null, 2));
        } else if (!outcome.ok && outcome.reason !== "other") {
          stop ??= new ReadError(
            outcome.reason === "limit"
              ? "You've reached your Claude usage limit. Try again later; files already read are kept."
              : failMessage(outcome.reason, outcome.message),
          );
        } else unread.push(file);
        done++;
        if (!stop) progress();
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    if (stop) throw stop;
    // Keep the uploaded order, whichever finished first.
    return { outlines: Object.fromEntries(slides.filter((f) => outlines[f]).map((f) => [f, outlines[f]!])), unread };
  }

  private async combine(slug: string, base: Plan | null, outlines: Record<string, Outline>): Promise<Plan> {
    const prompt = await this.describe(slug, "Build the course plan.", base, outlines);
    return (await this.askForPlan(slug, prompt, base, planSchema)).plan;
  }

  /** The task, with everything known about the course. */
  private async describe(slug: string, task: string, base: Plan | null, outlines: Record<string, Outline>) {
    const { store } = this;
    const pages = await coursePages(store, slug);
    const { slides, textbook } = store.materials(slug);
    const unread = slides.filter((f) => !outlines[f]);
    const syllabus = store.syllabus(slug);
    return [
      task,
      syllabus.text !== null && `The syllabus:\n<syllabus>\n${syllabus.text}\n</syllabus>`,
      syllabus.pdf && `Read the syllabus in materials/${syllabus.pdf}.`,
      `Outlines of the slide PDFs:\n${JSON.stringify(outlines)}`,
      unread.length > 0 && `Slide PDFs without an outline: ${unread.map((f) => JSON.stringify(f)).join(", ")}. They are in materials/.`,
      textbook.length
        ? `Textbooks: ${textbook.map((t) => `materials/${t} (${pages[t] ?? "unknown"} pages; call it ${t} in the plan)`).join(", ")}.`
        : "No textbook is uploaded, so leave every lesson's textbook list empty.",
      base && `The existing plan, to be kept and extended:\n${JSON.stringify(base)}`,
    ]
      .filter(Boolean)
      .join("\n\n");
  }

  /** Asks for a whole plan, and once more if it has problems. */
  private async askForPlan(slug: string, prompt: string, base: Plan | null, schema: typeof planSchema) {
    const { store } = this;
    const pages = await coursePages(store, slug);
    let resume: string | undefined;
    let request = prompt;
    let problems: string[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const outcome = await this.run(slug, request, schema, resume);
      if (!outcome.ok) throw new ReadError(failMessage(outcome.reason, outcome.message));
      const parsed = schema.safeParse(outcome.structured);
      if (parsed.success) {
        const answer = parsed.data as Record<string, unknown>;
        const input = planInputSchema.parse({ ...answer, name: base?.name ?? "" });
        const plan = assignIds(input, [base, store.readPlan(slug)], store.readProgress(slug));
        problems = planProblems(plan, pages);
        if (!problems.length) return { plan, answer };
      } else problems = [z.prettifyError(parsed.error)];
      resume = outcome.sessionId;
      request = `That plan has problems. Fix them and give the whole plan again:\n- ${problems.join("\n- ")}`;
    }
    throw new ReadError(`The plan didn't come out right, so nothing was changed. Try again.\n${problems.join("\n")}`);
  }
}
