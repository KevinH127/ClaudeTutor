import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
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
let trashed: string[];
let app: ReturnType<typeof createApp>;
beforeEach(() => {
  trashed = [];
  // Stands in for the Trash, so tests never touch the real one.
  store = new CourseStore(mkdtempSync(join(tmpdir(), "app-")), (path) => {
    renameSync(path, join(mkdtempSync(join(tmpdir(), "trash-")), basename(path)));
    trashed.push(basename(path));
  });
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

test("deleting a course moves its folder to the Trash and leaves other courses alone", async () => {
  const other = store.create("Biology");
  expect((await request(app).delete(`/api/courses/${slug}`)).status).toBe(200);
  expect(trashed).toEqual([slug]);
  expect(store.list().map((c) => c.slug)).toEqual([other]);
  expect((await request(app).delete(`/api/courses/${slug}`)).status).toBe(404);
});

test("a course with a broken file can still be deleted", async () => {
  writeFileSync(join(store.dir(slug), "course.md"), "broken");
  expect((await request(app).delete(`/api/courses/${slug}`)).status).toBe(200);
  expect(store.list()).toEqual([]);
});

test("a deleted file leaves the plan and any waiting draft, and progress is kept", async () => {
  store.writeProgress(slug, { ...store.readProgress(slug), concepts: { c1: { status: "taught", date: null } } });
  store.writeDraft(slug, { state: "ready", message: "", plan: samplePlan() });
  const { rev } = store.readDraft(slug)!;
  writeFileSync(join(store.dir(slug), "materials/textbook/lay.pdf"), pdf());
  const url = `/api/courses/${slug}/materials`;
  expect((await request(app).delete(`${url}/slides/lecture1.pdf`)).status).toBe(200);
  expect((await request(app).delete(`${url}/textbook/lay.pdf`)).status).toBe(200);
  expect(trashed).toEqual(["lecture1.pdf", "lay.pdf"]);
  expect(store.materials(slug)).toMatchObject({ slides: ["slides/extra.pdf"], textbook: [] });
  for (const plan of [store.readPlan(slug)!, store.readDraft(slug)!.plan]) {
    expect(plan.lessons[0]).toEqual({ ...samplePlan().lessons[0], slides: [], textbook: [] });
    expect(plan.lessons[1]).toEqual(samplePlan().lessons[1]);
  }
  expect(store.readDraft(slug)!.rev).not.toBe(rev);
  expect(store.readProgress(slug).concepts.c1!.status).toBe("taught");
});

test("deleting the syllabus removes both the PDF and the pasted text", async () => {
  store.writeSyllabus(slug, "Week 1");
  writeFileSync(store.materialPath(slug, "syllabus.pdf"), pdf());
  expect((await request(app).delete(`/api/courses/${slug}/materials/syllabus`)).status).toBe(200);
  expect(trashed.sort()).toEqual(["syllabus.md", "syllabus.pdf"]);
  expect(store.materials(slug).syllabus).toBe(false);
  expect((await request(app).delete(`/api/courses/${slug}/materials/syllabus`)).status).toBe(404);
});

test("only the course's own materials can be deleted", async () => {
  const url = `/api/courses/${slug}/materials`;
  for (const path of ["slides/none.pdf", "slides", "%2e%2e%2fcourse.md", "slides%2f..%2f..%2fcourse.md"])
    expect((await request(app).delete(`${url}/${path}`)).status).toBe(404);
  expect((await request(app).delete(`${url}/slides/extra.pdf`).set("Origin", "https://evil.example")).status).toBe(403);
  expect(trashed).toEqual([]);
  expect(existsSync(join(store.dir(slug), "course.md"))).toBe(true);
});

test("nothing is deleted while Claude is using the course", async () => {
  const refused = async () => {
    expect((await request(app).delete(`/api/courses/${slug}`)).status).toBe(409);
    expect((await request(app).delete(`/api/courses/${slug}/materials/slides/extra.pdf`)).status).toBe(409);
    expect(trashed).toEqual([]);
  };
  let release = () => {};
  runner.replies.push({ text: "Welcome", wait: new Promise<void>((r) => (release = r)) });
  const turn = request(app).post(turnUrl()).send({ action: "start" }).then((r) => r);
  await expect.poll(() => runner.requests.length).toBe(1);
  await refused();
  release();
  await turn;

  store.writeSyllabus(slug, "Week 1");
  const fail = { ok: false as const, reason: "limit" as const, message: "x" };
  const wait = new Promise<void>((r) => (release = r));
  runner.replies = [{ fail, wait }, { fail, wait }];
  await request(app).post(`/api/courses/${slug}/draft`);
  await refused();
  release();
  await expect.poll(() => store.readDraft(slug)?.state).toBe("failed");
  expect((await request(app).delete(`/api/courses/${slug}`)).status).toBe(200);
});

test("a file that can't be moved to the Trash stays in the plan", async () => {
  const stuck = new CourseStore(dirname(store.dir(slug)), () => {
    throw new Error("no Trash");
  });
  expect(() => stuck.deleteMaterial(slug, "slides/lecture1.pdf")).toThrow();
  expect(store.readPlan(slug)).toEqual(samplePlan());
});

const bare = () => ({ ...samplePlan(), lessons: samplePlan().lessons.map((l) => ({ ...l, slides: [], textbook: [] })) });

test("an approved plan can be opened for editing, then changed by asking", async () => {
  store.writePlan(slug, bare());
  const url = `/api/courses/${slug}/draft`;
  const { rev } = (await request(app).post(`${url}/edit`)).body;
  expect(store.readDraft(slug)).toMatchObject({ state: "ready", plan: bare(), rev });
  // Opening it again keeps the edits already waiting.
  expect((await request(app).post(`${url}/edit`)).body.rev).toBe(rev);
  expect((await request(app).post(`${url}/revise?rev=old`).send({ request: "x" })).status).toBe(409);
  expect((await request(app).post(`${url}/revise?rev=${rev}`).send({ request: " " })).status).toBe(400);
  const changed = { ...bare(), lessons: bare().lessons.toReversed(), summary: "Reversed." };
  runner.replies = [{ structured: changed }];
  expect((await request(app).post(`${url}/revise?rev=${rev}`).send({ request: "Reverse it" })).status).toBe(202);
  await expect.poll(() => store.readDraft(slug)!.note).toBe("Reversed.");
  expect(store.readPlan(slug)).toEqual(bare());

  // Undoing puts the old plan back with the same IDs.
  const now = store.readDraft(slug)!;
  await request(app).put(`${url}?rev=${now.rev}`).send(now.undo);
  expect(store.readDraft(slug)!.plan).toEqual(bare());

  // Claude remembers the edit until it is discarded or approved.
  const talk = [{ request: "Reverse it", reply: "Reversed." }];
  expect(store.readDraft(slug)!.talk).toEqual(talk);
  for (const end of [() => request(app).delete(url), () => request(app).post(`${url}/approve`)]) {
    store.writeDraft(slug, { state: "ready", message: "", plan: bare(), talk });
    expect((await end()).status).toBe(200);
    await request(app).post(`${url}/edit`);
    expect(store.readDraft(slug)!.talk).toBeUndefined();
  }
});

test("a course without an approved plan can't be opened for editing", async () => {
  const fresh = store.create("New");
  store.writeDraft(fresh, null);
  expect((await request(app).post(`/api/courses/${fresh}/draft/edit`)).status).toBe(400);
});

const sideUrl = () => turnUrl().replace("/turn", "/side");

test("the side chat sees the lesson but never changes it", async () => {
  runner.replies = [{ text: "A DFA has five parts." }, { text: "Q stands for states." }, { text: "Yes." }];
  await request(app).post(turnUrl()).send({ action: "start" });
  const progress = store.readProgress(slug);
  const chat = store.readChat(slug, "l1");
  const res = await request(app).post(sideUrl()).send({ text: "What is Q?" });
  expect(res.text).toContain("Q stands for states.");
  const asked = runner.requests[1]!;
  expect(asked.model).toBe(loadSettings().side.model);
  expect(asked.resume).toBeUndefined();
  expect(asked.tools).toBeUndefined();
  for (const part of ["A DFA has five parts.", "What is Q?", "Eigenvalues"]) expect(asked.prompt).toContain(part);
  await request(app).post(sideUrl()).send({ text: "Is it finite?" });
  expect(runner.requests[2]!.prompt).toContain("Q stands for states.");
  expect(store.readProgress(slug)).toEqual(progress);
  expect(store.readChat(slug, "l1")).toEqual(chat);
  const { body } = await request(app).get(sideUrl());
  expect(body.running).toBe(false);
  expect(body.messages.map((m: { text: string }) => m.text)).toEqual(["What is Q?", "Q stands for states.", "Is it finite?", "Yes."]);
  await request(app).delete(sideUrl());
  expect((await request(app).get(sideUrl())).body.messages).toEqual([]);
  expect(store.readChat(slug, "l1")).toEqual(chat);
});

test("the side chat knows about a waiting exam question", async () => {
  store.writeProgress(slug, {
    ...store.readProgress(slug),
    lessons: { l1: { step: { kind: "concept_question", conceptId: "c1", question: "Find k." }, recap: [], sessionId: null, summary: null } },
  });
  runner.replies = [{ text: "Try it." }];
  await request(app).post(sideUrl()).send({ text: "What's k?" });
  expect(runner.requests[0]!.prompt).toMatch(/hasn't answered.*"Find k\."/);
});

test("the side chat works while the tutor is replying, one question at a time", async () => {
  let release = () => {};
  const wait = new Promise<void>((r) => (release = r));
  runner.replies = [{ text: "Welcome", wait }, { text: "Answer", wait }];
  const main = request(app).post(turnUrl()).send({ action: "start" }).then((r) => r);
  await expect.poll(() => runner.requests.length).toBe(1);
  const side = request(app).post(sideUrl()).send({ text: "Hm?" }).then((r) => r);
  await expect.poll(() => runner.requests.length).toBe(2);
  expect((await request(app).get(sideUrl())).body).toMatchObject({ running: true, messages: [{ role: "user", text: "Hm?" }] });
  expect((await request(app).post(sideUrl()).send({ text: "And?" })).status).toBe(409);
  expect((await request(app).delete(sideUrl())).status).toBe(409);
  release();
  await Promise.all([main, side]);
  expect((await request(app).delete(`/api/courses/${slug}`)).status).toBe(200);
});

test("a course can't be deleted while its side chat is answering", async () => {
  let release = () => {};
  runner.replies = [{ text: "Answer", wait: new Promise<void>((r) => (release = r)) }];
  const side = request(app).post(sideUrl()).send({ text: "Hm?" }).then((r) => r);
  await expect.poll(() => runner.requests.length).toBe(1);
  expect((await request(app).delete(`/api/courses/${slug}`)).status).toBe(409);
  release();
  await side;
});

test("a side question that fails isn't saved, so it can be sent again", async () => {
  runner.replies = [{ fail: { ok: false, reason: "limit", message: "x" } }];
  const res = await request(app).post(sideUrl()).send({ text: "Hm?" });
  expect(res.text).toContain("usage limit");
  expect((await request(app).get(sideUrl())).body).toEqual({ messages: [], running: false });
  expect((await request(app).post(sideUrl()).send({ text: " " })).status).toBe(400);
  expect((await request(app).post(sideUrl().replace("l1", "l99")).send({ text: "Hm?" })).status).toBe(404);
});

test("the side chat isn't sent the code of the lesson's visuals", async () => {
  runner.replies = [{ text: "Look:\n\n```visual\n<b>code</b>\n```\n\nSee?" }, { text: "Yes." }];
  await request(app).post(turnUrl()).send({ action: "start" });
  await request(app).post(sideUrl()).send({ text: "Hm?" });
  expect(runner.requests[1]!.prompt).toContain("[interactive visual]\n\nSee?");
  expect(runner.requests[1]!.prompt).not.toContain("<b>code</b>");
});
