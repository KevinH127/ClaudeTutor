import { existsSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import multer from "multer";
import { z } from "zod";
import type { ChatView, CourseView, Status, TurnEvent } from "../shared/types.ts";
import type { AgentRunner } from "./agents/runner.ts";
import { CourseFileError } from "./course/markdown.ts";
import { unassignedSlides } from "./course/plan.ts";
import { NotFoundError, type CourseStore } from "./course/store.ts";
import { continueLessonId } from "./lesson/machine.ts";
import { BusyError, LessonService } from "./lesson/service.ts";
import { savePhoto } from "./lesson/photos.ts";
import type { Settings } from "./settings.ts";

export type AppDeps = {
  store: CourseStore;
  runner: AgentRunner;
  settings: Settings;
  status: () => Promise<Status>;
};

const upload = multer({ dest: join(tmpdir(), "claude-tutor-uploads"), limits: { fileSize: 40 * 1024 * 1024 } });

const turnInput = z.union([
  z
    .strictObject({ text: z.string().trim(), images: z.array(z.string().regex(/^[a-f0-9-]+\.jpg$/)).max(5).optional() })
    .refine((m) => m.text || m.images?.length),
  z.strictObject({ action: z.enum(["start", "advance", "skip", "retry"]) }),
]);

export function createApp({ store, runner, settings, status }: AppDeps): express.Express {
  const app = express();
  const lessons = new LessonService(store, runner, settings);
  app.use(localOnly);
  app.use(express.json({ limit: "2mb" }));

  app.get("/api/status", async (_req, res) => {
    res.json(await status());
  });

  app.get("/api/courses", (_req, res) => {
    res.json(store.list());
  });

  app.get("/api/courses/:slug", (req, res) => {
    const { slug } = req.params;
    const plan = store.readPlan(slug);
    const draft = store.readDraft(slug);
    const progress = store.readProgress(slug);
    const slides = readdirSync(join(store.dir(slug), "materials/slides"))
      .filter((f) => f.endsWith(".pdf"))
      .map((f) => `slides/${f}`);
    const shown = draft?.state === "ready" ? draft.plan : plan;
    const view: CourseView = {
      slug,
      name: (plan ?? draft?.plan)?.name ?? slug,
      plan,
      progress,
      draft,
      unassignedSlides: shown ? unassignedSlides(shown, slides) : slides,
      continueLessonId: plan ? continueLessonId(plan, progress) : null,
    };
    res.json(view);
  });

  app.get("/api/courses/:slug/materials/*path", (req, res, next) => {
    const path = (req.params.path as unknown as string[]).join("/");
    if (!path.endsWith(".pdf")) throw new NotFoundError("Only PDFs can be opened.");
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
    // If the page is closed, writes are dropped but the turn still finishes and is saved.
    const emit = (e: TurnEvent) => {
      if (res.destroyed) return;
      if (!res.headersSent) res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      res.write(`data: ${JSON.stringify(e)}\n\n`);
    };
    await lessons.turn(req.params.slug, req.params.id, input.data, emit);
    res.end();
  });

  if (existsSync("dist")) app.use(express.static("dist"));

  const onError: ErrorRequestHandler = (e, _req, res, _next) => {
    const code =
      e instanceof NotFoundError ? 404 : e instanceof multer.MulterError ? 400 : e instanceof BusyError ? 409 : e instanceof CourseFileError ? 422 : (e.status ?? 500);
    if (code === 500) console.error(e);
    if (res.headersSent) res.end();
    else res.status(code).json({ error: e.message });
  };
  app.use(onError);
  return app;
}

/** Refuses requests made by other websites open in the browser. */
const localOnly: RequestHandler = (req, res, next) => {
  const host = req.headers.host ?? "";
  const origin = req.headers.origin;
  if (/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host) && (!origin || origin === `http://${host}`)) return next();
  res.status(403).json({ error: "This app can only be used from this Mac." });
};
