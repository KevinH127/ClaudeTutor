import { copyFileSync, existsSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import express, { type ErrorRequestHandler, type NextFunction, type RequestHandler, type Response } from "express";
import multer from "multer";
import { z } from "zod";
import { continueLessonId } from "../shared/lesson.ts";
import type { ChatView, CourseView, FileKind, Status, TurnEvent, Usage } from "../shared/types.ts";
import { Reader } from "./agents/reader.ts";
import type { AgentRunner } from "./agents/runner.ts";
import { CourseFileError } from "./course/markdown.ts";
import { homeCourses } from "./course/home.ts";
import { coursePages, pageCount } from "./course/pdf.ts";
import { assignIds, planInputSchema, planProblems, unassignedSlides } from "./course/plan.ts";
import { NotFoundError, type CourseStore } from "./course/store.ts";
import { reconcile } from "./lesson/machine.ts";
import { BusyError, LessonService } from "./lesson/service.ts";
import { SideChat } from "./lesson/side.ts";
import { savePhoto } from "./lesson/photos.ts";
import type { Settings } from "./settings.ts";

export type AppDeps = {
  store: CourseStore;
  runner: AgentRunner;
  settings: Settings;
  status: () => Promise<Status>;
  usage: () => Promise<Usage | null>;
};

class BadRequest extends Error {}

const uploads = join(tmpdir(), "claude-tutor-uploads");
const uploadPdf = multer({ dest: uploads, limits: { fileSize: 500 * 1024 * 1024 }, defParamCharset: "utf8" });

/** Where an uploaded file goes, keeping its name readable but safe. */
function materialName(kind: FileKind, original: string): string {
  if (kind === "syllabus") return "syllabus.pdf";
  const name = basename(original)
    .normalize("NFC")
    .replace(/[^\p{L}\p{N} ._()&+,-]/gu, "_")
    .replace(/^\.+/, "_");
  return `${kind}/${name}`;
}

const upload = multer({ dest: uploads, defParamCharset: "utf8", limits: { fileSize: 40 * 1024 * 1024 } });

const turnInput = z.union([
  z
    .strictObject({ text: z.string().trim(), images: z.array(z.string().regex(/^[a-f0-9-]+\.jpg$/)).max(5).optional() })
    .refine((m) => m.text || m.images?.length),
  z.strictObject({ action: z.enum(["start", "retry"]) }),
  z.strictObject({ action: z.enum(["advance", "skip", "back"]), at: z.string().optional() }),
  z.strictObject({
    action: z.literal("review"),
    conceptId: z.string(),
    how: z.enum(["explain", "question"]),
    at: z.string().optional(),
  }),
]);

export function createApp({ store, runner, settings, status, usage }: AppDeps): express.Express {
  const app = express();
  const lessons = new LessonService(store, runner, settings);
  const reader = new Reader(store, runner, settings);
  const side = new SideChat(store, runner, settings);
  app.use(localOnly);
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/status", async (_req, res) => {
    res.json(await status());
  });

  app.get("/api/usage", async (_req, res) => {
    res.json(await usage());
  });

  app.get("/api/courses", (_req, res) => {
    res.json(store.list());
  });

  app.get("/api/home", (_req, res) => {
    res.json(homeCourses(store));
  });

  app.post("/api/courses", (req, res) => {
    const name = z.string().trim().min(1).max(200).safeParse(req.body?.name);
    if (!name.success) throw new BadRequest("The course needs a name.");
    res.json({ slug: store.create(name.data) });
  });

  app.post("/api/courses/:slug/files", uploadPdf.single("file"), async (req, res) => {
    const slug = req.params.slug as string;
    if (!req.file) throw new BadRequest("Choose a file first.");
    const { path, originalname } = req.file;
    try {
      const kind = z.enum(["syllabus", "slides", "textbook"]).safeParse(req.query.kind);
      if (!kind.success) throw new BadRequest("Say what kind of file this is.");
      if (!originalname.toLowerCase().endsWith(".pdf"))
        throw new BadRequest(`${originalname} isn't a PDF. Export it as a PDF first.`);
      await pageCount(path).catch(() => {
        throw new BadRequest(`${originalname} couldn't be opened. It may be damaged or need a password.`);
      });
      const file = materialName(kind.data, originalname);
      const target = store.materialPath(slug, file);
      if (existsSync(target) && req.query.replace !== "1") {
        res.status(409).json({ error: `${basename(file)} is already in this course.` });
        return;
      }
      copyFileSync(path, `${target}.tmp`);
      renameSync(`${target}.tmp`, target);
      if (kind.data === "syllabus" && req.query.only === "1") store.removeSyllabus(slug, "text");
      res.json({ file });
    } finally {
      rmSync(path, { force: true });
    }
  });

  app.put("/api/courses/:slug/syllabus", (req, res) => {
    const text = z.string().trim().min(1).safeParse(req.body?.text);
    if (!text.success) throw new BadRequest("Paste the syllabus first.");
    store.writeSyllabus(req.params.slug, text.data);
    if (req.body.only === true) store.removeSyllabus(req.params.slug, "pdf");
    res.json({});
  });

  /** Answers once the reader has started, and lets it carry on. */
  const answerOnceStarted = (work: Promise<void>, res: Response, next: NextFunction) => {
    let answered = false;
    // Only a refusal to start arrives here. Problems while reading are saved in the draft.
    work.catch((e) => {
      if (!answered) next(e);
      else console.error(e);
    });
    setImmediate(() => {
      if (res.headersSent) return;
      answered = true;
      res.status(202).json({});
    });
  };

  app.post("/api/courses/:slug/draft", (req, res, next) => {
    const { slug } = req.params;
    if (!store.materials(slug).syllabus) throw new BadRequest("Add the syllabus first.");
    answerOnceStarted(reader.buildDraft(slug), res, next);
  });

  const readyDraft = (slug: string, rev: unknown) => {
    const draft = store.readDraft(slug);
    if (draft?.state !== "ready") throw new BadRequest("There is no plan to review.");
    if (typeof rev === "string" && rev !== draft.rev)
      throw new BusyError("This plan was changed in another tab. Reload the page to see the latest version.");
    return draft;
  };

  /** Starts a draft from the approved plan, unless one is already waiting. */
  app.post("/api/courses/:slug/draft/edit", (req, res) => {
    const { slug } = req.params;
    if (!store.readDraft(slug)) {
      const plan = store.readPlan(slug);
      if (!plan) throw new BadRequest("There is no plan to edit.");
      store.writeDraft(slug, { state: "ready", message: "", plan });
    }
    res.json({ rev: store.readDraft(slug)!.rev });
  });

  app.post("/api/courses/:slug/draft/revise", (req, res, next) => {
    const { slug } = req.params;
    const change = z.string().trim().min(1).max(10_000).safeParse(req.body?.request);
    if (!change.success) throw new BadRequest("Say what to change first.");
    readyDraft(slug, req.query.rev);
    answerOnceStarted(reader.revisePlan(slug, change.data), res, next);
  });

  app.put("/api/courses/:slug/draft", (req, res) => {
    const { slug } = req.params;
    const draft = readyDraft(slug, req.query.rev);
    const input = planInputSchema.safeParse(req.body);
    if (!input.success) throw new BadRequest(z.prettifyError(input.error));
    const plan = assignIds(input.data, [draft.plan, draft.undo ?? null, store.readPlan(slug)], store.readProgress(slug));
    store.writeDraft(slug, { ...draft, plan });
    res.json({ plan, rev: store.readDraft(slug)!.rev });
  });

  app.post("/api/courses/:slug/draft/approve", async (req, res) => {
    const { slug } = req.params;
    readyDraft(slug, req.query.rev);
    const pages = await coursePages(store, slug);
    const { plan } = readyDraft(slug, req.query.rev);
    const problems = planProblems(plan, pages);
    if (problems.length) throw new BadRequest(problems.join("\n"));
    const progress = reconcile(plan, store.readProgress(slug));
    store.writePlan(slug, plan);
    store.writeProgress(slug, progress);
    store.writeDraft(slug, null);
    res.json({});
  });

  app.delete("/api/courses/:slug/draft", (req, res) => {
    const { slug } = req.params;
    if (!store.readPlan(slug)) throw new BadRequest("This course doesn't have an approved plan to go back to.");
    if (store.readDraft(slug)?.state === "reading") throw new BusyError("Your files are still being read.");
    store.writeDraft(slug, null);
    res.json({});
  });

  app.get("/api/courses/:slug", (req, res) => {
    const { slug } = req.params;
    const plan = store.readPlan(slug);
    const draft = store.readDraft(slug);
    const progress = store.readProgress(slug);
    const materials = store.materials(slug);
    const shown = draft?.state === "ready" ? draft.plan : plan;
    const view: CourseView = {
      slug,
      name: (plan ?? draft?.plan)?.name ?? slug,
      plan,
      progress,
      draft,
      materials,
      unassignedSlides: shown ? unassignedSlides(shown, materials.slides) : materials.slides,
      continueLessonId: plan ? continueLessonId(plan, progress) : null,
    };
    res.json(view);
  });

  /** Claude may be using any of the course's files while it replies or reads. */
  const refuseIfBusy = (slug: string) => {
    if (lessons.isCourseRunning(slug) || side.isCourseRunning(slug)) throw new BusyError("Claude is still replying in this course. Try again when it's done.");
    if (reader.isRunning(slug)) throw new BusyError("Your files are still being read. Try again when that's done.");
  };

  app.delete("/api/courses/:slug", (req, res) => {
    refuseIfBusy(req.params.slug);
    store.delete(req.params.slug);
    res.json({});
  });

  app.delete("/api/courses/:slug/materials/*path", (req, res) => {
    const slug = req.params.slug as string;
    refuseIfBusy(slug);
    store.deleteMaterial(slug, (req.params.path as unknown as string[]).join("/"));
    res.json({});
  });

  app.get("/api/courses/:slug/materials/*path", (req, res, next) => {
    const path = (req.params.path as unknown as string[]).join("/");
    if (!path.toLowerCase().endsWith(".pdf")) throw new NotFoundError("Only PDFs can be opened.");
    res.sendFile(path, { root: join(store.dir(req.params.slug), "materials") }, (e) => {
      if (e && !res.headersSent) next(new NotFoundError("That file isn't in this course."));
    });
  });

  app.get("/api/courses/:slug/lessons/:id/chat", (req, res) => {
    const { slug, id } = req.params;
    const view: ChatView = { messages: store.readChat(slug, id), running: lessons.isRunning(slug, id) };
    res.json(view);
  });

  app.post("/api/courses/:slug/lessons/:id/photos", upload.single("photo"), async (req, res) => {
    if (!req.file) {
      res.status(400).json({ error: "Choose a photo first." });
      return;
    }
    const { slug, id } = req.params as { slug: string; id: string };
    try {
      res.json({ name: await savePhoto(store, slug, id, req.file.path) });
    } catch (e) {
      if (e instanceof NotFoundError) throw e;
      res.status(400).json({ error: `${req.file.originalname} couldn't be read as a photo.` });
    } finally {
      rmSync(req.file.path, { force: true });
    }
  });

  app.get("/api/courses/:slug/lessons/:id/photos/:name", (req, res, next) => {
    res.sendFile(resolve(store.photoPath(req.params.slug, req.params.id, req.params.name)), (e) => {
      if (e && !res.headersSent) next(new NotFoundError("That photo isn't in this lesson."));
    });
  });

  app.post("/api/courses/:slug/lessons/:id/turn", async (req, res) => {
    const input = turnInput.safeParse(req.body);
    if (!input.success) {
      res.status(400).json({ error: "Type a message first." });
      return;
    }
    await stream(res, (emit) => lessons.turn(req.params.slug, req.params.id, input.data, emit));
  });

  app.get("/api/courses/:slug/lessons/:id/side", (req, res) => {
    res.json(side.view(req.params.slug, req.params.id));
  });

  app.post("/api/courses/:slug/lessons/:id/side", async (req, res) => {
    const text = z.string().trim().min(1).safeParse(req.body?.text);
    if (!text.success) throw new BadRequest("Type a question first.");
    await stream(res, (emit) => side.ask(req.params.slug, req.params.id, text.data, emit));
  });

  app.delete("/api/courses/:slug/lessons/:id/side", (req, res) => {
    side.clear(req.params.slug, req.params.id);
    res.json({});
  });

  if (existsSync("dist")) app.use(express.static("dist"));

  const onError: ErrorRequestHandler = (e, _req, res, _next) => {
    const code =
      e instanceof NotFoundError ? 404 : e instanceof multer.MulterError || e instanceof BadRequest ? 400 : e instanceof BusyError ? 409 : e instanceof CourseFileError ? 422 : (e.status ?? 500);
    if (code === 500) console.error(e);
    if (res.headersSent) res.end();
    else res.status(code).json({ error: e.message });
  };
  app.use(onError);
  return app;
}

/** Passes on events as they happen. If the page is closed they are dropped, but the work still finishes and is saved. */
async function stream(res: Response, start: (emit: (e: TurnEvent) => void) => Promise<void>): Promise<void> {
  const open = () => {
    if (res.headersSent) return;
    res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
    res.flushHeaders();
  };
  const work = start((e) => {
    if (res.destroyed) return;
    open();
    res.write(`data: ${JSON.stringify(e)}\n\n`);
  });
  // Work that is refused fails at once. Otherwise tell the page its message arrived.
  await Promise.race([work, new Promise((r) => setImmediate(r))]);
  if (!res.destroyed) open();
  await work;
  res.end();
}

/** Refuses requests made by other websites open in the browser. */
const localOnly: RequestHandler = (req, res, next) => {
  const host = req.headers.host ?? "";
  const origin = req.headers.origin;
  if (/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) && (!origin || origin === `http://${host}`)) return next();
  res.status(403).json({ error: "This app can only be used from this Mac." });
};
