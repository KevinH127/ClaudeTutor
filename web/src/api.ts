import type { ChatView, CourseSummary, CourseView, Status, TurnEvent, TurnInput } from "../../shared/types.ts";

async function check(res: Response): Promise<Response> {
  if (res.ok) return res;
  const body = await res.json().catch(() => null);
  throw new Error(body?.error ?? `The app returned an error (${res.status}).`);
}

async function get<T>(path: string): Promise<T> {
  return (await check(await fetch(path))).json();
}

export const getStatus = () => get<Status>("/api/status");
export const getCourses = () => get<CourseSummary[]>("/api/courses");
export const getCourse = (slug: string) => get<CourseView>(`/api/courses/${slug}`);
export const getChat = (slug: string, lessonId: string) =>
  get<ChatView>(`/api/courses/${slug}/lessons/${lessonId}/chat`);
export const materialUrl = (slug: string, file: string) =>
  `/api/courses/${slug}/materials/${file.split("/").map(encodeURIComponent).join("/")}`;

export const photoUrl = (slug: string, lessonId: string, name: string) =>
  `/api/courses/${slug}/lessons/${lessonId}/photos/${name}`;

/** Uploads a photo for a message and returns its name. */
export async function uploadPhoto(slug: string, lessonId: string, photo: File): Promise<string> {
  const body = new FormData();
  body.append("photo", photo);
  const res = await check(await fetch(`/api/courses/${slug}/lessons/${lessonId}/photos`, { method: "POST", body }));
  return (await res.json()).name;
}

/** Sends one chat turn, passing on events as they arrive. */
export async function sendTurn(
  slug: string,
  lessonId: string,
  input: TurnInput,
  onEvent: (e: TurnEvent) => void,
): Promise<void> {
  const res = await check(
    await fetch(`/api/courses/${slug}/lessons/${lessonId}/turn`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    }),
  );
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
