import { useCallback, useEffect, useState } from "react";
import { continueLessonId } from "../../shared/lesson.ts";
import type { CourseSummary, CourseView, Progress, Status } from "../../shared/types.ts";
import { deleteCourse, getCourse, getCourses, getStatus } from "./api.ts";
import { AddCourse } from "./AddCourse.tsx";
import { ErrorBoundary } from "./ErrorBoundary.tsx";
import { Home } from "./Home.tsx";
import { LessonView } from "./LessonView.tsx";
import { PlanReview } from "./PlanReview.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { useOpen } from "./useOpen.ts";
import { UsageBars } from "./UsageBars.tsx";

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [view, setView] = useState<CourseView | null>(null);
  const [lessonId, setLessonId] = useState<string | null>(null);
  const [screen, setScreen] = useState<"home" | "lesson" | "add" | "review">("home");
  /** The concept last picked in the sidebar. `n` tells two clicks on the same one apart. */
  const [look, setLook] = useState<{ conceptId: string; n: number } | null>(null);
  /** The course whose approved plan has been edited since it was loaded. */
  const [edited, setEdited] = useState<string | null>(null);
  const [replies, setReplies] = useState(0);
  const [listOpen, toggleList] = useOpen("course-list");
  const [error, setError] = useState<string | null>(null);
  const report = (e: unknown) => setError((e as Error).message);

  useEffect(() => {
    getStatus().then(setStatus, report);
    getCourses().then(setCourses, report);
  }, []);

  // Opening a review again would drop edits that are still being saved.
  const reviewing = screen === "review" && view !== null && (!view.draft || view.draft.state === "ready");
  /** Opens a course where it was left, or at a given lesson and concept. */
  const openCourse = (slug: string, lesson?: string, conceptId?: string) => {
    setLook(null);
    setError(null);
    setEdited(null);
    getCourse(slug).then((v) => {
      setView(v);
      setLessonId(lesson ?? v.continueLessonId ?? v.plan?.lessons[0]?.id ?? null);
      if (conceptId) setLook({ conceptId, n: 1 });
      setScreen(v.plan ? "lesson" : v.draft?.state === "empty" ? "add" : "review");
    }, report);
  };
  const slug = view?.slug;
  const refresh = useCallback(() => {
    if (slug) getCourse(slug).then((v) => setView((now) => (now?.slug === slug ? v : now)), report);
  }, [slug]);
  // A reply can still be running in a course that is no longer open.
  const onProgress = useCallback(
    (progress: Progress) =>
      setView((v) =>
        v?.slug === slug && v?.plan ? { ...v, progress, continueLessonId: continueLessonId(v.plan, progress) } : v,
      ),
    [slug],
  );

  const endLook = useCallback(() => setLook(null), []);
  const countReply = useCallback(() => setReplies((n) => n + 1), []);

  const reading = view?.draft?.state === "reading";
  useEffect(() => {
    if (!reading) return;
    const timer = setInterval(refresh, 1500);
    return () => clearInterval(timer);
  }, [reading, refresh]);

  const openLesson = (id: string) => {
    setLook(null);
    setLessonId(id);
    setScreen("lesson");
  };
  const openReview = (s: string) => {
    getCourses().then(setCourses, report);
    getCourse(s).then((v) => {
      setView(v);
      setEdited(null);
      setScreen("review");
    }, report);
  };
  const goHome = () => {
    setView(null);
    setLessonId(null);
    setLook(null);
    setError(null);
    setScreen("home");
  };
  const addCourse = () => {
    setView(null);
    setLessonId(null);
    setScreen("add");
  };
  const removeCourse = async (c: CourseSummary) => {
    if (!window.confirm(`Delete ${c.name}? Its files, plan, progress and lesson chats will be moved to the Trash.`)) return;
    setError(null);
    try {
      await deleteCourse(c.slug);
      if (c.slug === slug) goHome();
      setCourses(await getCourses());
    } catch (e) {
      report(e);
    }
  };
  // Refreshed first, so the review opens with the edits saved last time.
  const reopenReview = () => view && !reviewing && openReview(view.slug);

  let main;
  if (screen === "add")
    main = (
      <AddCourse
        key={view?.slug ?? "new"}
        view={view}
        onStarted={openReview}
        onChanged={refresh}
        onCreated={() => getCourses().then(setCourses, report)}
      />
    );
  else if (screen === "review" && view && (view.draft || view.plan))
    main = (
      <PlanReview
        key={`${view.slug}/${view.draft?.state}/${view.draft?.state === "ready" ? view.draft.rev : ""}`}
        view={view}
        onApproved={() => openCourse(view.slug)}
        onChanged={refresh}
        onAddFiles={() => setScreen("add")}
        onEdited={() => setEdited(view.slug)}
      />
    );
  else if (view?.plan && lessonId)
    main = (
      <LessonView
        key={`${view.slug}/${lessonId}`}
        view={view}
        lessonId={lessonId}
        onProgress={onProgress}
        onOpenLesson={openLesson}
        onRefresh={refresh}
        onReplied={countReply}
        look={look}
        onLookEnd={endLook}
      />
    );
  else main = <Home courses={courses} onOpen={openCourse} onAddCourse={addCourse} />;

  return (
    <div className={listOpen ? "app" : "app list-closed"}>
      {listOpen && (
        <Sidebar
          courses={courses}
          view={view}
          lessonId={screen === "lesson" ? lessonId : null}
          onOpenCourse={(slug) => {
            if (!(reviewing && !view.plan && slug === view.slug)) openCourse(slug);
          }}
          onOpenLesson={openLesson}
          onOpenConcept={(conceptId) => setLook((l) => ({ conceptId, n: (l?.n ?? 0) + 1 }))}
          onAddCourse={addCourse}
          onMaterials={() => setScreen("add")}
          onDeleteCourse={removeCourse}
          onReview={reopenReview}
          edited={edited !== null && edited === view?.slug}
          footer={<UsageBars checks={replies} />}
        />
      )}
      <div className="content">
        <header>
          <button
            className="toggle"
            aria-label={listOpen ? "Hide course list" : "Show course list"}
            title={listOpen ? "Hide course list" : "Show course list"}
            aria-expanded={listOpen}
            onClick={toggleList}
          >
            ☰
          </button>
          {screen !== "home" && (
            <button className="toggle home-button" onClick={goHome}>
              Home
            </button>
          )}
          <span className="course-name">{view?.name}</span>
          <span className="login">{status?.login}</span>
        </header>
        {status?.login === "Not logged in" && (
          <p className="problem">Claude isn't logged in. The README explains how to log in.</p>
        )}
        {status?.poppler === false && (
          <p className="problem">Poppler isn't installed, so Claude can't read PDFs. Run: brew install poppler</p>
        )}
        {error && <p className="problem">{error}</p>}
        <div className="panes">
          <ErrorBoundary
            key={`${slug}/${screen}/${lessonId}`}
            fallback={<p className="problem">Something on this page broke. Refresh to try again. Your progress is saved.</p>}
          >
            {main}
          </ErrorBoundary>
        </div>
      </div>
    </div>
  );
}
