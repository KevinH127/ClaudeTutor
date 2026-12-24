import type { ChatView, CourseSummary, CourseView, FileKind, HomeCourse, PlanInput, Status, TurnEvent, TurnInput, Usage } from "../../shared/types.ts";

async function check(res: Response): Promise<Response> {
  if (res.ok) return res;
  const body = await res.json().catch(() => null);
  throw new Error(body?.error ?? `The app returned an error (${res.status}).`);
}

/** The app never received a message, so it can be sent again. */
export class NotSentError extends Error {
  constructor(
    message: string,
    /** 0 when the app couldn't be reached. */
    readonly status: number,
  ) {
    super(message);
  }
}

async function get<T>(path: string): Promise<T> {
  return (await check(await fetch(path))).json();
}

export const getStatus = () => get<Status>("/api/status");
export const getUsage = () => get<Usage | null>("/api/usage");
export const getCourses = () => get<CourseSummary[]>("/api/courses");
export const getHome = () => get<HomeCourse[]>("/api/home");
export const getCourse = (slug: string) => get<CourseView>(`/api/courses/${slug}`);
export const getChat = (slug: string, lessonId: string) =>
  get<ChatView>(`/api/courses/${slug}/lessons/${lessonId}/chat`);
export const materialUrl = (slug: string, file: string) =>
  `/api/courses/${slug}/materials/${file.split("/").map(encodeURIComponent).join("/")}`;

export const photoUrl = (slug: string, lessonId: string, name: string) =>
  `/api/courses/${slug}/lessons/${lessonId}/photos/${name}`;

async function send(method: string, path: string, body?: unknown): Promise<Response> {
  return check(
    await fetch(path, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

export async function createCourse(name: string): Promise<string> {
  return (await (await send("POST", "/api/courses", { name })).json()).slug;
}

export const deleteCourse = async (slug: string) => void (await send("DELETE", `/api/courses/${slug}`));
/** Deletes a file, or "syllabus" for the course's syllabus. */
export const deleteMaterial = async (slug: string, file: string) => void (await send("DELETE", materialUrl(slug, file)));

/** Without `replace`, a file whose name is already in the course is left alone. */
export async function uploadFile(
  slug: string,
  kind: FileKind,
  file: File,
  replace: boolean,
  /** For a syllabus: also removes one that was pasted earlier. */
  only = false,
): Promise<"saved" | "exists"> {
  const body = new FormData();
  body.append("file", file);
  const url = `/api/courses/${slug}/files?kind=${kind}&replace=${replace ? 1 : 0}&only=${only ? 1 : 0}`;
  const res = await fetch(url, { method: "POST", body });
  if (res.status === 409) return "exists";
  await check(res);
  return "saved";
}

const draftUrl = (slug: string) => `/api/courses/${slug}/draft`;
/** `only` also removes a syllabus PDF added earlier. */
export const saveSyllabus = async (slug: string, text: string, only = false) =>
  void (await send("PUT", `/api/courses/${slug}/syllabus`, { text, only }));
export const startDraft = async (slug: string) => void (await send("POST", draftUrl(slug)));
/** Starts a draft from the approved plan, and returns its version. */
export const editPlan = async (slug: string): Promise<string> =>
  (await (await send("POST", `${draftUrl(slug)}/edit`)).json()).rev;
/** Asks Claude to change version `rev` of the draft. */
export const revisePlan = async (slug: string, request: string, rev: string) =>
  void (await send("POST", `${draftUrl(slug)}/revise?rev=${rev}`, { request }));
/** Saves edits made to version `rev` of the draft, and returns the new version. */
export const saveDraft = async (slug: string, plan: PlanInput, rev: string): Promise<string> =>
  (await (await send("PUT", `${draftUrl(slug)}?rev=${rev}`, plan)).json()).rev;
export const approveDraft = async (slug: string, rev: string) =>
  void (await send("POST", `${draftUrl(slug)}/approve?rev=${rev}`));
export const discardDraft = async (slug: string) => void (await send("DELETE", draftUrl(slug)));

/** Uploads a photo for a message and returns its name. */
export async function uploadPhoto(slug: string, lessonId: string, photo: File): Promise<string> {
  const body = new FormData();
  body.append("photo", photo);
  const res = await check(await fetch(`/api/courses/${slug}/lessons/${lessonId}/photos`, { method: "POST", body }));
  return (await res.json()).name;
}

/** Sends a message and passes on events as they arrive. Throws NotSentError if the app didn't accept it. */
async function stream(url: string, body: unknown, onEvent: (e: TurnEvent) => void): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  }).catch(() => {
    throw new NotSentError("Couldn't reach the app. Check that it is still running, then send this again.", 0);
  });
  await check(res).catch((e: Error) => {
    throw new NotSentError(e.message, res.status);
  });
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const parts = (buffer + value).split("\n\n");
    buffer = parts.pop()!;
    for (const part of parts) onEvent(JSON.parse(part.slice("data: ".length)));
  }
}

const lessonUrl = (slug: string, lessonId: string) => `/api/courses/${slug}/lessons/${lessonId}`;
/** Sends one turn of the lesson's chat. */
export const sendTurn = (slug: string, lessonId: string, input: TurnInput, onEvent: (e: TurnEvent) => void) =>
  stream(`${lessonUrl(slug, lessonId)}/turn`, input, onEvent);

export const getSideChat = (slug: string, lessonId: string) => get<ChatView>(`${lessonUrl(slug, lessonId)}/side`);
export const askSide = (slug: string, lessonId: string, text: string, onEvent: (e: TurnEvent) => void) =>
  stream(`${lessonUrl(slug, lessonId)}/side`, { text }, onEvent);
export const clearSideChat = async (slug: string, lessonId: string) =>
  void (await send("DELETE", `${lessonUrl(slug, lessonId)}/side`));
