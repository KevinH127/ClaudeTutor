import { conceptQuestions, conceptStart, isOpen, stepKey, topicHeadings } from "../../shared/lesson.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatMessage, CourseView, Progress, TurnInput } from "../../shared/types.ts";
import { getChat, NotSentError, photoUrl, sendTurn, uploadPhoto } from "./api.ts";
import { Chat } from "./Chat.tsx";
import { useOpen } from "./useOpen.ts";
import { Divider } from "./Divider.tsx";
import { LessonProgress } from "./LessonProgress.tsx";
import { LookBack } from "./LookBack.tsx";
import { Controls } from "./Controls.tsx";
import { PdfViewer } from "./PdfViewer.tsx";
import { SideChat } from "./SideChat.tsx";

type Props = {
  view: CourseView;
  lessonId: string;
  onProgress: (p: Progress) => void;
  onOpenLesson: (id: string) => void;
  /** Reloads the course from disk. */
  onRefresh: () => void;
  /** Called when a reply has finished. */
  onReplied: () => void;
  /** The concept picked in the sidebar, if any. */
  look: { conceptId: string; n: number } | null;
  onLookEnd: () => void;
};

/** One lesson. Rendered with a key, so each lesson gets a fresh copy. */
export function LessonView({ view, lessonId, onProgress, onOpenLesson, onRefresh, onReplied, look, onLookEnd }: Props) {
  const plan = view.plan!;
  const lesson = plan.lessons.find((l) => l.id === lessonId)!;
  const record = view.progress.lessons[lessonId];
  /** The latest place in the lesson, also while a reply is changing it. */
  const latest = useRef(record);
  latest.current = record;
  const files = [...lesson.slides, ...new Set(lesson.textbook.map((t) => t.file))];
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [streaming, setStreaming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [reloads, setReloads] = useState(0);
  const [slidesOpen, toggleSlides] = useOpen("slides");
  const [sideOpen, toggleSide] = useOpen("side-chat", false);
  const [sideText, setSideText] = useState("");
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
        const message = {
          role,
          text,
          at: new Date().toISOString(),
          step: latest.current && stepKey(latest.current),
          ...more,
        };
        setMessages((m) => [...m, message]);
        return message;
      };
      setError(null);
      onLookEnd();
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
            latest.current = e.progress.lessons[lessonId];
            onProgress(e.progress);
          } else if (e.type === "page") setPlace({ file: e.file, page: e.page });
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
    [view.slug, lessonId, onProgress, onRefresh, onReplied, onLookEnd],
  );

  const photo = (name: string) => photoUrl(view.slug, lessonId, name);
  const questions = view.progress.results.filter((r) => r.lessonId === lessonId).map((r) => r.question);
  for (const s of [record?.step, record?.review]) if (s && "question" in s && s.question) questions.push(s.question);
  const running = streaming !== null;
  const started = record !== undefined;
  const last = messages.at(-1);
  const unanswered =
    loaded && started && !running && (last?.role !== "teacher" || last.cut === true) && isOpen(last, record);

  const lessonNumber = plan.lessons.indexOf(lesson) + 1;
  // Picking the concept being taught now just goes to its start.
  const covered = look && ["taught", "needs_review"].includes(view.progress.concepts[look.conceptId]?.status ?? "");
  const looking = covered ? look.conceptId : null;
  const jump = look && {
    n: look.n,
    index: conceptStart(lesson, look.conceptId, messages, conceptQuestions(lessonId, view.progress.results, record)),
  };

  // The side chat takes the place of the slides while it is open.
  const slidesShown = place.file !== undefined && slidesOpen && !sideOpen;
  const showSlides = () => {
    if (sideOpen) toggleSide();
    if (!sideOpen || !slidesOpen) toggleSlides();
  };

  return (
    <>
      <main className="lesson">
        <div className="lesson-top">
          <h2>
            Lesson {lessonNumber}: {lesson.title}
          </h2>
          <div>
            <button aria-pressed={sideOpen} onClick={toggleSide}>
              Side chat
            </button>
            {place.file && <button onClick={showSlides}>{slidesShown ? "Hide slides" : "Show slides"}</button>}
          </div>
        </div>
        <LessonProgress lesson={lesson} progress={view.progress} />
        <Chat
          messages={messages}
          headings={topicHeadings(lesson, lessonNumber, [
            ...messages,
            ...(streaming !== null && record ? [{ step: stepKey(record) }] : []),
          ])}
          questions={questions}
          streaming={streaming}
          jump={jump}
          photoUrl={photo}
        />
        {error && (
          <div className="problem" role="alert">
            {error} {started && canRetry && <button onClick={() => send({ action: "retry" })}>Try again</button>}
          </div>
        )}
        {record && (
          <LookBack
            lesson={lesson}
            lessonNumber={lessonNumber}
            record={record}
            looking={looking}
            running={running || !loaded}
            onSend={send}
            onClose={onLookEnd}
          />
        )}
        <Controls
          looking={looking !== null && looking !== record?.review?.conceptId}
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
      {(slidesShown || sideOpen) && <Divider />}
      {sideOpen && (
        <SideChat
          slug={view.slug}
          lessonId={lessonId}
          text={sideText}
          onText={setSideText}
          onClose={toggleSide}
          onReplied={onReplied}
        />
      )}
      {place.file && slidesShown && (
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
