import { useCallback, useEffect, useState } from "react";
import type { ChatMessage, CourseView, Progress, TurnInput } from "../../shared/types.ts";
import { getChat, photoUrl, sendTurn, uploadPhoto } from "./api.ts";
import { Chat } from "./Chat.tsx";
import { Controls } from "./Controls.tsx";
import { PdfViewer } from "./PdfViewer.tsx";

type Props = {
  view: CourseView;
  lessonId: string;
  onProgress: (p: Progress) => void;
  onOpenLesson: (id: string) => void;
  /** Reloads the course from disk. */
  onRefresh: () => void;
};

/** One lesson. Rendered with a key, so each lesson gets a fresh copy. */
export function LessonView({ view, lessonId, onProgress, onOpenLesson, onRefresh }: Props) {
  const plan = view.plan!;
  const lesson = plan.lessons.find((l) => l.id === lessonId)!;
  const files = [...lesson.slides, ...new Set(lesson.textbook.map((t) => t.file))];
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [place, setPlace] = useState({
    file: files[0],
    page: lesson.slides.length ? 1 : (lesson.textbook[0]?.startPage ?? 1),
  });

  // If a reply was still being written when the page was last closed, wait for it.
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    let waited = false;
    const load = async () => {
      try {
        const chat = await getChat(view.slug, lessonId);
        if (stopped) return;
        setMessages(chat.messages);
        setStreaming(chat.running ? "" : null);
        setLoaded(true);
        if (chat.running) {
          waited = true;
          timer = setTimeout(load, 2000);
        } else if (waited) onRefresh();
      } catch (e) {
        if (!stopped) setError((e as Error).message);
      }
    };
    void load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [view.slug, lessonId, onRefresh]);

  const send = useCallback(
    async (input: TurnInput) => {
      const add = (role: ChatMessage["role"], text: string, images?: string[]) =>
        setMessages((m) => [...m, { role, text, images, at: new Date().toISOString() }]);
      setError(null);
      if ("text" in input) add("user", input.text, input.images);
      setStreaming("");
      let reply = "";
      try {
        await sendTurn(view.slug, lessonId, input, (e) => {
          if (e.type === "text") setStreaming((reply += e.delta));
          else if (e.type === "progress") onProgress(e.progress);
          else if (e.type === "page") setPlace({ file: e.file, page: e.page });
          else if (e.type === "error") setError(e.message);
        });
      } catch (e) {
        setError((e as Error).message);
      }
      if (reply.trim()) add("teacher", reply.trim());
      setStreaming(null);
    },
    [view.slug, lessonId, onProgress],
  );

  const photo = (name: string) => photoUrl(view.slug, lessonId, name);
  const running = streaming !== null;
  const started = view.progress.lessons[lessonId] !== undefined;
  const unanswered = loaded && started && !running && messages.at(-1)?.role !== "teacher";

  return (
    <>
      <main className="lesson">
        <h2>
          Lesson {plan.lessons.indexOf(lesson) + 1}: {lesson.title}
        </h2>
        <Chat messages={messages} streaming={streaming} photoUrl={photo} />
        {error && (
          <div className="problem" role="alert">
            {error} {started && <button onClick={() => send({ action: "retry" })}>Try again</button>}
          </div>
        )}
        <Controls
          plan={plan}
          progress={view.progress}
          lessonId={lessonId}
          running={running || !loaded}
          unanswered={unanswered}
          onSend={send}
          onOpenLesson={onOpenLesson}
          onUpload={(file) => uploadPhoto(view.slug, lessonId, file)}
          photoUrl={photo}
        />
      </main>
      {place.file && (
        <PdfViewer
          slug={view.slug}
          files={files}
          file={place.file}
          page={place.page}
          onChange={(file, page) => setPlace({ file, page })}
        />
      )}
    </>
  );
}
