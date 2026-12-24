import { useCallback, useEffect, useState } from "react";
import type { CourseSummary, CourseView, Progress, Status } from "../../shared/types.ts";
import { getCourse, getCourses, getStatus } from "./api.ts";
import { LessonView } from "./LessonView.tsx";
import { Sidebar } from "./Sidebar.tsx";

export function App() {
  const [status, setStatus] = useState<Status | null>(null);
  const [courses, setCourses] = useState<CourseSummary[]>([]);
  const [view, setView] = useState<CourseView | null>(null);
  const [lessonId, setLessonId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const report = (e: unknown) => setError((e as Error).message);

  useEffect(() => {
    getStatus().then(setStatus, report);
    getCourses().then(setCourses, report);
  }, []);

  const openCourse = (slug: string) => {
    setError(null);
    getCourse(slug).then((v) => {
      setView(v);
      setLessonId(v.continueLessonId ?? v.plan?.lessons[0]?.id ?? null);
    }, report);
  };
  const slug = view?.slug;
  const refresh = useCallback(() => {
    if (slug) getCourse(slug).then(setView, report);
  }, [slug]);
  const onProgress = useCallback((progress: Progress) => setView((v) => v && { ...v, progress }), []);

  return (
    <div className="app">
      <Sidebar courses={courses} view={view} lessonId={lessonId} onOpenCourse={openCourse} onOpenLesson={setLessonId} />
      <div className="content">
        <header>
          <span>{view?.name}</span>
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
          {view?.plan && lessonId ? (
            <LessonView
              key={`${view.slug}/${lessonId}`}
              view={view}
              lessonId={lessonId}
              onProgress={onProgress}
              onOpenLesson={setLessonId}
              onRefresh={refresh}
            />
          ) : (
            <p className="empty">{courses.length ? "Choose a course to start studying." : "No courses yet."}</p>
          )}
        </div>
      </div>
    </div>
  );
}
