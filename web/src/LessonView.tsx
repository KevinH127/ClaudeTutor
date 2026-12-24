import { useCallback, useEffect, useState } from "react";
import type { ChatMessage, CourseView, Progress, TurnInput } from "../../shared/types.ts";
import { getChat, NotSentError, photoUrl, sendTurn, uploadPhoto } from "./api.ts";
import { Chat } from "./Chat.tsx";
import { useOpen } from "./useOpen.ts";
import { Divider } from "./Divider.tsx";
import { LessonProgress } from "./LessonProgress.tsx";
import { Controls } from "./Controls.tsx";
import { PdfViewer } from "./PdfViewer.tsx";

type Props = {
  view: CourseView;
  lessonId: string;
  onProgress: (p: Progress) => void;
  onOpenLesson: (id: string) => void;
  /** Reloads the course from disk. */
  onRefresh: () => void;
  /** Called when a reply has finished. */
  onReplied: () => void;
};

/** One lesson. Rendered with a key, so each lesson gets a fresh copy. */
export function LessonView({ view, lessonId, onProgress, onOpenLesson, onRefresh, onReplied }: Props) {
  const plan = view.plan!;
  const lesson = plan.lessons.find((l) => l.id === lessonId)!;
  const files = [...lesson.slides, ...new Set(lesson.textbook.map((t) => t.file))];
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [slidesOpen, toggleSlides] = useOpen("slides");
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
        } else if (waited) {
          setError(null);
          onRefresh();
        }
      } catch (e) {
        if (!stopped) setError((e as Error).message);
      }
    };
    void load();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [view.slug, lessonId, onRefresh, reloads]);

  const send = useCallback(
    /** Returns false if the message never reached the app. */
    async (input: TurnInput): Promise<boolean> => {
      const add = (role: ChatMessage["role"], text: string, more: Partial<ChatMessage> = {}) => {
        const message = { role, text, at: new Date().toISOString(), ...more };
        setMessages((m) => [...m, message]);
        return message;
      };
      setError(null);
      const sent = "text" in input ? add("user", input.text, { images: input.images }) : null;
      setStreaming("");
      let reply = "";
      let cut = false;
      let moved = false;
      try {
        await sendTurn(view.slug, lessonId, input, (e) => {
          if (e.type === "text") setStreaming((reply += e.delta));
          else if (e.type === "progress") {
            moved = true;
            onProgress(e.progress);
          }
          else if (e.type === "page") setPlace({ file: e.file, page: e.page });
          else if (e.type === "error") {
            cut = true;
            setError(e.message);
            setCanRetry(true);
          }
        });
      } catch (e) {
        cut = true;
        setError((e as Error).message);
        setCanRetry(!(e instanceof NotSentError));
        if (e instanceof NotSentError) {
          setMessages((m) => m.filter((x) => x !== sent));
          setStreaming(null);
          // Another tab has used this lesson, so show what happened there.
          if (e.status === 409) {
            onRefresh();
            setReloads((n) => n + 1);
          }
          return false;
        }
      }
      if (reply.trim()) add("teacher", reply.trim(), cut && !moved ? { cut } : {});
      setStreaming(null);
      onReplied();
      return true;
    },
    [view.slug, lessonId, onProgress, onRefresh, onReplied],
  );

  const photo = (name: string) => photoUrl(view.slug, lessonId, name);
  const step = view.progress.lessons[lessonId]?.step;
  const questions = view.progress.results.filter((r) => r.lessonId === lessonId).map((r) => r.question);
  if (step && "question" in step && step.question) questions.push(step.question);
  const running = streaming !== null;
  const started = view.progress.lessons[lessonId] !== undefined;
  const unanswered = loaded && started && !running && (messages.at(-1)?.role !== "teacher" || messages.at(-1)?.cut === true);

  return (
    <>
      <main className="lesson">
        <div className="lesson-top">
          <h2>
            Lesson {plan.lessons.indexOf(lesson) + 1}: {lesson.title}
          </h2>
          {place.file && <button onClick={toggleSlides}>{slidesOpen ? "Hide slides" : "Show slides"}</button>}
        </div>
        <LessonProgress lesson={lesson} progress={view.progress} />
        <Chat messages={messages} questions={questions} streaming={streaming} photoUrl={photo} />
        {error && (
          <div className="problem" role="alert">
            {error} {started && canRetry && <button onClick={() => send({ action: "retry" })}>Try again</button>}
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
      {place.file && slidesOpen && <Divider />}
      {place.file && slidesOpen && (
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
