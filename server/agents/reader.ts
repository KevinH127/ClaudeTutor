import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { z } from "zod";
import type { Draft, Plan, PlanInput } from "../../shared/types.ts";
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
const jsonSchema = (s: z.ZodType) => z.toJSONSchema(s, { target: "draft-7" }) as Record<string, unknown>;

const AT_ONCE = 3;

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
      if (draft?.state === "reading")
        store.writeDraft(slug, { ...draft, state: "failed", message: "Reading was interrupted. Try again." });
    }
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
      store.writeDraft(slug, { state, message, plan });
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

  /** Outlines each slide PDF. Outlines are saved by file contents, so unchanged files are never read twice. */
  private async outlineAll(slug: string, report: (message: string) => void) {
    const dir = join(this.store.dir(slug), "outlines");
    mkdirSync(dir, { recursive: true });
    const { slides } = this.store.materials(slug);
    const pages = await coursePages(this.store, slug);
    const outlines: Record<string, Outline> = {};
    const unread: string[] = [];
    const queue: { file: string; saved: string }[] = [];

    for (const file of slides) {
      const hash = createHash("sha256").update(readFileSync(this.store.materialPath(slug, file))).digest("hex");
      const saved = join(dir, `${hash}.json`);
      if (existsSync(saved)) outlines[file] = outlineSchema.parse(JSON.parse(readFileSync(saved, "utf8")));
      else queue.push({ file, saved });
    }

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
    const { store } = this;
    const pages = await coursePages(store, slug);
    const { textbook } = store.materials(slug);
    const syllabus = store.syllabus(slug);
    const prompt = [
      "Build the course plan.",
      syllabus.text !== null && `The syllabus:\n<syllabus>\n${syllabus.text}\n</syllabus>`,
      syllabus.pdf && `Read the syllabus in materials/${syllabus.pdf}.`,
      `Outlines of the slide PDFs:\n${JSON.stringify(outlines)}`,
      textbook.length
        ? `Textbooks: ${textbook.map((t) => `materials/${t} (${pages[t] ?? "unknown"} pages; call it ${t} in the plan)`).join(", ")}.`
        : "No textbook is uploaded, so leave every lesson's textbook list empty.",
      base && `The existing plan, to be kept and extended:\n${JSON.stringify(base)}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    let resume: string | undefined;
    let request = prompt;
    let problems: string[] = [];
    for (let attempt = 0; attempt < 2; attempt++) {
      const outcome = await this.run(slug, request, planSchema, resume);
      if (!outcome.ok) throw new ReadError(failMessage(outcome.reason, outcome.message));
      const parsed = planSchema.safeParse(outcome.structured);
      if (parsed.success) {
        const input = { ...parsed.data, name: base?.name ?? "" } as PlanInput;
        const plan = assignIds(input, [base, store.readPlan(slug)], store.readProgress(slug));
        problems = planProblems(plan, pages);
        if (!problems.length) return plan;
      } else problems = [z.prettifyError(parsed.error)];
      resume = outcome.sessionId;
      request = `That plan has problems. Fix them and give the whole plan again:\n- ${problems.join("\n- ")}`;
    }
    throw new ReadError(`The plan didn't come out right, so nothing was changed. Try again.\n${problems.join("\n")}`);
  }
}
