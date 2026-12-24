import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import request from "supertest";
import { beforeEach, expect, test } from "vitest";
import type { Plan, PlanInput } from "../shared/types.ts";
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
  const usage = async () => ({ fiveHour: { percent: 44, resetsAt: null }, week: null });
  app = createApp({ store, runner, settings: loadSettings(), status, usage });
});
const turnUrl = () => `/api/courses/${slug}/lessons/l1/turn`;

test("shows status, courses and a course", async () => {
  expect((await request(app).get("/api/status")).body.login).toBe("Claude plan (max)");
  expect((await request(app).get("/api/usage")).body).toEqual({ fiveHour: { percent: 44, resetsAt: null }, week: null });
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
  expect(types).toEqual(["progress", "text", "progress", "end"]);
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

/** A 40x20 photo stored sideways, the way phones do it. */
const sideways = () =>
  sharp({ create: { width: 40, height: 20, channels: 3, background: "white" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
const photosUrl = () => `/api/courses/${slug}/lessons/l1/photos`;

test("a photo is straightened, saved, and can be sent in a message", async () => {
  const { body, status } = await request(app).post(photosUrl()).attach("photo", await sideways(), "IMG_1.JPG");
  expect(status).toBe(200);
  const shown = await request(app).get(`${photosUrl()}/${body.name}`);
  expect(shown.headers["content-type"]).toContain("image/jpeg");
  expect(await sharp(shown.body).metadata()).toMatchObject({ width: 20, height: 40 });

  runner.replies.push({ text: "Welcome" }, { text: "Nice" });
  await request(app).post(turnUrl()).send({ action: "start" });
  await request(app).post(turnUrl()).send({ text: "", images: [body.name] });
  expect(runner.requests[1]!.images).toHaveLength(1);
});

test.runIf(process.platform === "darwin")("an iPhone photo (HEIC) works", async () => {
  const dir = mkdtempSync(join(tmpdir(), "heic-"));
  writeFileSync(join(dir, "a.jpg"), await sideways());
  execFileSync("sips", ["-s", "format", "heic", join(dir, "a.jpg"), "--out", join(dir, "a.heic")], { stdio: "ignore" });
  const res = await request(app).post(photosUrl()).attach("photo", join(dir, "a.heic"));
  expect(res.status).toBe(200);
  const shown = await request(app).get(`${photosUrl()}/${res.body.name}`);
  expect((await sharp(shown.body).metadata()).format).toBe("jpeg");
});

test("files that aren't photos, and unsafe names, are refused", async () => {
  const res = await request(app).post(photosUrl()).attach("photo", Buffer.from("hi"), "notes.jpg");
  expect(res.status).toBe(400);
  expect(res.body.error).toContain("notes.jpg");
  expect((await request(app).get(`${photosUrl()}/..%2f..%2fcourse.md`)).status).toBe(404);
  expect((await request(app).post(turnUrl()).send({ text: "", images: ["../x.jpg"] })).status).toBe(400);
  expect((await request(app).post(turnUrl()).send({ text: "", images: [] })).status).toBe(400);
});

const filesUrl = (kind: string, replace = 0) => `/api/courses/${slug}/files?kind=${kind}&replace=${replace}`;
const pdf = (text = "x") => makePdf([[text]]);

test("creates a course", async () => {
  const res = await request(app).post("/api/courses").send({ name: "Biology" });
  expect(res.body).toEqual({ slug: "biology" });
  expect((await request(app).post("/api/courses").send({ name: " " })).status).toBe(400);
});

test("uploads slides, keeping readable names safe", async () => {
  const res = await request(app).post(filesUrl("slides")).attach("file", pdf(), "Leçon 1: intro?.pdf");
  expect(res.body).toEqual({ file: "slides/Leçon 1_ intro_.pdf" });
  const view = (await request(app).get(`/api/courses/${slug}`)).body;
  expect(view.materials.slides).toContain("slides/Leçon 1_ intro_.pdf");
  expect(view.materials.syllabus).toBe(false);
});

test("files that aren't readable PDFs are refused by name", async () => {
  for (const [data, name] of [["hi", "notes.pdf"], ["%PDF-1.4\nbroken", "broken.pdf"], ["PK", "deck.pptx"]] as const) {
    const res = await request(app).post(filesUrl("slides")).attach("file", Buffer.from(data), name);
    expect(res.status).toBe(400);
    expect(res.body.error).toContain(name);
  }
});

test("a file with the same name is replaced only when asked, and progress is unchanged", async () => {
  store.writeProgress(slug, { ...store.readProgress(slug), currentLessonId: "l1" });
  const path = join(store.dir(slug), "materials/slides/lecture1.pdf");
  const before = readFileSync(path);
  const res = await request(app).post(filesUrl("slides")).attach("file", pdf("new"), "lecture1.pdf");
  expect(res.status).toBe(409);
  expect(readFileSync(path)).toEqual(before);
  expect((await request(app).post(filesUrl("slides", 1)).attach("file", pdf("new"), "lecture1.pdf")).status).toBe(200);
  expect(readFileSync(path)).toEqual(pdf("new"));
  expect(store.readProgress(slug).currentLessonId).toBe("l1");
});

test("the syllabus can be uploaded or pasted, and the reader needs one", async () => {
  const draftUrl = `/api/courses/${slug}/draft`;
  const none = await request(app).post(draftUrl);
  expect(none.status).toBe(400);
  expect(none.body.error).toContain("syllabus");
  expect((await request(app).put(`/api/courses/${slug}/syllabus`).send({ text: " " })).status).toBe(400);
  expect((await request(app).put(`/api/courses/${slug}/syllabus`).send({ text: "Week 1" })).status).toBe(200);
  expect(store.materials(slug).syllabus).toBe(true);
  const other = store.create("B");
  await request(app).post(`/api/courses/${other}/files?kind=syllabus`).attach("file", pdf(), "anything.pdf");
  expect(store.materials(other).syllabus).toBe(true);
});

test("a draft can be edited, approved, and keeps progress", async () => {
  const draftUrl = `/api/courses/${slug}/draft`;
  for (const f of ["lecture2.pdf", "lecture2b.pdf"]) writeFileSync(join(store.dir(slug), "materials/slides", f), pdf());
  const plan = samplePlan();
  plan.lessons[0]!.textbook = [];
  store.writeProgress(slug, { ...store.readProgress(slug), concepts: { c1: { status: "taught", date: null } } });
  store.writeDraft(slug, { state: "ready", message: "", plan });

  const edited: PlanInput = structuredClone(plan);
  edited.lessons[0]!.concepts.push({ id: null, title: "New", goal: "g" });
  const put = (await request(app).put(draftUrl).send(edited)).body.plan as Plan;
  expect(put.lessons[0]!.concepts[2]).toEqual({ id: "c4", title: "New", goal: "g" });

  const broken = structuredClone(put);
  broken.lessons[1]!.concepts = [];
  await request(app).put(draftUrl).send(broken);
  const refused = await request(app).post(`${draftUrl}/approve`);
  expect(refused.status).toBe(400);
  expect(refused.body.error).toContain("Lesson 2 has no concepts");

  await request(app).put(draftUrl).send(put);
  expect((await request(app).post(`${draftUrl}/approve`)).status).toBe(200);
  expect(store.readPlan(slug)).toEqual(put);
  expect(store.readDraft(slug)).toBeNull();
  expect(store.readProgress(slug).concepts.c1!.status).toBe("taught");
  expect((await request(app).post(`${draftUrl}/approve`)).status).toBe(400);
});

test("changes to an existing plan can be discarded, but a first draft can't", async () => {
  store.writeDraft(slug, { state: "ready", message: "", plan: samplePlan() });
  expect((await request(app).delete(`/api/courses/${slug}/draft`)).status).toBe(200);
  expect(store.readDraft(slug)).toBeNull();
  const fresh = store.create("New");
  expect((await request(app).delete(`/api/courses/${fresh}/draft`)).status).toBe(400);
});

test("starting the reader returns at once", async () => {
  store.writeSyllabus(slug, "Week 1");
  const fail = { ok: false as const, reason: "limit" as const, message: "x" };
  const wait = new Promise<void>((r) => setTimeout(r, 50));
  runner.replies = [{ fail, wait }, { fail, wait }];
  expect((await request(app).post(`/api/courses/${slug}/draft`)).status).toBe(202);
  expect(store.readDraft(slug)!.state).toBe("reading");
  await expect.poll(() => store.readDraft(slug)?.state).toBe("failed");
});

test("the page hears that a message arrived before Claude starts replying", async () => {
  let release = () => {};
  runner.replies.push({ text: "Welcome" }, { text: "Hi", wait: new Promise<void>((r) => (release = r)) });
  await request(app).post(turnUrl()).send({ action: "start" });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  const { port } = server.address() as { port: number };
  const res = await fetch(`http://127.0.0.1:${port}${turnUrl()}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: "hello" }),
  });
  expect(res.status).toBe(200);
  release();
  expect(await res.text()).toContain("Hi");
  server.close();
});

test("a new syllabus can replace the old one, whichever way it was added", async () => {
  const url = `/api/courses/${slug}`;
  await request(app).put(`${url}/syllabus`).send({ text: "Old" });
  await request(app).post(`${url}/files?kind=syllabus&only=1`).attach("file", pdf(), "s.pdf");
  expect(store.syllabus(slug)).toEqual({ text: null, pdf: "syllabus.pdf" });
  await request(app).put(`${url}/syllabus`).send({ text: "Extra" });
  expect(store.syllabus(slug)).toEqual({ text: "Extra", pdf: "syllabus.pdf" });
  await request(app).put(`${url}/syllabus`).send({ text: "New", only: true });
  expect(store.syllabus(slug)).toEqual({ text: "New", pdf: null });
});

test("an edit or approval based on an older draft is refused", async () => {
  const draftUrl = `/api/courses/${slug}/draft`;
  const plan = { ...samplePlan(), lessons: samplePlan().lessons.map((l) => ({ ...l, slides: [], textbook: [] })) };
  store.writeDraft(slug, { state: "ready", message: "", plan });
  const { rev } = (await request(app).get(`/api/courses/${slug}`)).body.draft;
  const first = await request(app).put(`${draftUrl}?rev=${rev}`).send({ ...plan, details: "Tab A" });
  expect(first.status).toBe(200);
  const stale = await request(app).put(`${draftUrl}?rev=${rev}`).send({ ...plan, details: "Tab B" });
  expect(stale.status).toBe(409);
  expect((await request(app).post(`${draftUrl}/approve?rev=${rev}`)).status).toBe(409);
  expect(store.readDraft(slug)!.plan.details).toBe("Tab A");
  expect((await request(app).post(`${draftUrl}/approve?rev=${first.body.rev}`)).status).toBe(200);
});
