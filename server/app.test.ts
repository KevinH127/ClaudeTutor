import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import request from "supertest";
import { beforeEach, expect, test } from "vitest";
import { createApp } from "./app.ts";
import { CourseStore } from "./course/store.ts";
import { loadSettings } from "./settings.ts";
import { FakeRunner } from "./testing/fakeRunner.ts";
import { samplePlan } from "./testing/fixtures.ts";
import { makePdf } from "./testing/makePdf.ts";

let store: CourseStore;
let slug: string;
let runner: FakeRunner;
let app: ReturnType<typeof createApp>;
beforeEach(() => {
  store = new CourseStore(mkdtempSync(join(tmpdir(), "app-")));
  slug = store.create("Linear Algebra");
  store.writePlan(slug, samplePlan());
  store.writeDraft(slug, null);
  for (const f of ["lecture1.pdf", "extra.pdf"])
    writeFileSync(join(store.dir(slug), "materials/slides", f), makePdf([["Hello"]]));
  runner = new FakeRunner();
  const status = async () => ({ login: "Claude plan (max)", poppler: true });
  app = createApp({ store, runner, settings: loadSettings(), status });
});
const turnUrl = () => `/api/courses/${slug}/lessons/l1/turn`;

test("shows status, courses and a course", async () => {
  expect((await request(app).get("/api/status")).body.login).toBe("Claude plan (max)");
  expect((await request(app).get("/api/courses")).body).toEqual([{ slug, name: "Linear Algebra", error: null }]);
  const { body } = await request(app).get(`/api/courses/${slug}`);
  expect(body).toMatchObject({ slug, name: "Linear Algebra", draft: null, continueLessonId: "l1" });
  expect(body.unassignedSlides).toEqual(["slides/extra.pdf"]);
});

test("a turn streams events and saves the chat", async () => {
  runner.replies.push({ text: "Welcome" });
  const res = await request(app).post(turnUrl()).send({ action: "start" });
  expect(res.headers["content-type"]).toContain("text/event-stream");
  const types = res.text.trim().split("\n\n").map((l) => JSON.parse(l.slice("data: ".length)).type);
  expect(types).toEqual(["progress", "text", "end"]);
  const chat = await request(app).get(`/api/courses/${slug}/lessons/l1/chat`);
  expect(chat.body).toMatchObject({ messages: [{ role: "teacher", text: "Welcome" }], running: false });
});

test("a busy lesson returns 409, and a closed page doesn't stop the reply", async () => {
  let release = () => {};
  runner.replies.push({ text: "Welcome", wait: new Promise<void>((r) => (release = r)) });
  const first = request(app).post(turnUrl()).send({ action: "start" });
  const closed = first.then(() => {}, () => {});
  await expect.poll(() => runner.requests.length).toBe(1);
  expect((await request(app).post(turnUrl()).send({ text: "hi" })).status).toBe(409);
  expect((await request(app).get(`/api/courses/${slug}/lessons/l1/chat`)).body.running).toBe(true);
  first.abort();
  await new Promise((r) => setTimeout(r, 20));
  release();
  await expect.poll(() => store.readChat(slug, "l1").map((m) => m.text)).toEqual(["Welcome"]);
  void closed;
});

test("bad turns are refused", async () => {
  expect((await request(app).post(turnUrl()).send({ action: "explode" })).status).toBe(400);
  expect((await request(app).post(turnUrl()).send({ text: "  " })).status).toBe(400);
  expect((await request(app).post(turnUrl().replace("l1", "l99")).send({ action: "start" })).status).toBe(404);
  expect((await request(app).get("/api/courses/nope")).status).toBe(404);
});

test("serves only PDFs from the materials folder", async () => {
  const base = `/api/courses/${slug}/materials`;
  const ok = await request(app).get(`${base}/slides/lecture1.pdf`);
  expect(ok.status).toBe(200);
  expect(ok.headers["content-type"]).toContain("application/pdf");
  expect((await request(app).get(`${base}/%2e%2e%2fcourse.md`)).status).toBe(404);
  expect((await request(app).get(`${base}/slides/none.pdf`)).status).toBe(404);
});

test("other websites can't use the app", async () => {
  expect((await request(app).get("/api/courses").set("Host", "evil.example")).status).toBe(403);
  expect((await request(app).get("/api/courses").set("Origin", "https://evil.example")).status).toBe(403);
});

test("a broken course file is explained", async () => {
  writeFileSync(join(store.dir(slug), "course.md"), "broken");
  const res = await request(app).get(`/api/courses/${slug}`);
  expect(res.status).toBe(422);
  expect(res.body.error).toContain("course.md");
});
