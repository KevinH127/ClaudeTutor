import { useEffect, useState } from "react";
import type { CourseSummary, HomeCourse } from "../../shared/types.ts";
import { getHome } from "./api.ts";
import { CourseIcon } from "./CourseIcon.tsx";

type Props = {
  /** The course list. The page is loaded again when it changes. */
  courses: CourseSummary[];
  onOpen: (slug: string, lessonId?: string, conceptId?: string) => void;
  onAddCourse: () => void;
};

const REVIEW_SHOWN = 6;

/** Days from today to a date like 2027-02-20, or null for any other text. */
export function daysUntil(date: string, now: Date): number | null {
  const parts = /^(\d{4})-(\d{2})-(\d{2})/.exec(date);
  if (!parts) return null;
  const [, y, m, d] = parts.map(Number);
  return Math.round((Date.UTC(y!, m! - 1, d!) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
}
const inDays = (days: number) => (days === 0 ? "Today" : days === 1 ? "Tomorrow" : `In ${days} days`);

function cardNote(c: HomeCourse): { text: string; warn?: boolean } | null {
  if (c.error) return { text: "A course file has a problem", warn: true };
  if (c.draft === "empty") return { text: "Setup isn't finished" };
  if (c.draft === "reading") return { text: "Claude is working on the plan…" };
  if (c.draft === "failed") return { text: "Reading didn't finish", warn: true };
  if (c.draft === "ready") return { text: "New plan to review" };
  return c.next ? null : { text: "Finished ✓" };
}

export function Home({ courses, onOpen, onAddCourse }: Props) {
  const [home, setHome] = useState<HomeCourse[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const reading = home?.some((c) => c.draft === "reading") ?? false;
  useEffect(() => {
    let stopped = false;
    const load = () =>
      getHome().then(
        (h) => !stopped && setHome(h),
        (e: Error) => !stopped && setProblem(e.message),
      );
    void load();
    const timer = reading ? setInterval(load, 3000) : undefined;
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [courses, reading]);

  if (problem) return <p className="problem">{problem}</p>;
  if (!home) return null;
  if (!home.length)
    return (
      <main className="home">
        <h2>Welcome to ClaudeTutor</h2>
        <ol className="how">
          <li>Add a course with its syllabus, and any slides or textbook you have.</li>
          <li>Claude drafts a lesson plan. You check it and change what you like.</li>
          <li>Learn one concept at a time, with a question after each.</li>
        </ol>
        <button className="primary" onClick={onAddCourse}>
          Add your first course
        </button>
      </main>
    );

  const latest = home.find((c) => c.next);
  const now = new Date();
  const exams = home
    .flatMap((c) =>
      c.exams.flatMap((e) => (e.date ? [{ ...e, course: c, date: e.date, days: daysUntil(e.date, now) }] : [])),
    )
    .filter((e) => e.days === null || e.days >= 0)
    .sort((a, b) => (a.days ?? Infinity) - (b.days ?? Infinity) || 0);
  const review = home.flatMap((c) => c.review.map((r) => ({ ...r, course: c })));

  return (
    <main className="home">
      {latest?.next && (
        <section className="resume" aria-label="Continue studying">
          <CourseIcon {...latest} />
          <div>
            <small>{latest.name}</small>
            <strong>
              Lesson {latest.next.number}: {latest.next.title}
            </strong>
            {latest.next.concept && <span>Now on {latest.next.concept}</span>}
          </div>
          <button className="primary" onClick={() => onOpen(latest.slug, latest.next!.lessonId)}>
            {latest.next.started ? "Continue" : "Start"}
          </button>
        </section>
      )}

      <h2>Your courses</h2>
      <div className="cards">
        {home.map((c) => {
          const note = cardNote(c);
          const percent = c.concepts ? Math.round((c.covered / c.concepts) * 100) : 0;
          return (
            <button key={c.slug} className="card" aria-label={`Open ${c.name}`} onClick={() => onOpen(c.slug)}>
              <CourseIcon {...c} />
              <strong>{c.name}</strong>
              {c.concepts > 0 && (
                <>
                  <span className="meter">
                    <span style={{ width: `${percent}%` }} />
                  </span>
                  <small>
                    {c.covered} of {c.concepts} concepts
                  </small>
                </>
              )}
              {note && <small className={note.warn ? "warn" : "news"}>{note.text}</small>}
            </button>
          );
        })}
        <button className="card add-card" onClick={onAddCourse}>
          <span aria-hidden="true">+</span>
          Add a course
        </button>
      </div>

      {(review.length > 0 || exams.length > 0) && (
        <div className="home-lists">
          {review.length > 0 && (
            <section aria-label="To review">
              <h3>To review</h3>
              <ul>
                {review.slice(0, REVIEW_SHOWN).map((r) => (
                  <li key={`${r.course.slug}/${r.conceptId}`}>
                    <button onClick={() => onOpen(r.course.slug, r.lessonId, r.conceptId)}>
                      <b className="mark">!</b>
                      <span>{r.title}</span>
                      <small>{r.course.name}</small>
                    </button>
                  </li>
                ))}
              </ul>
              {review.length > REVIEW_SHOWN && <p className="hint">And {review.length - REVIEW_SHOWN} more, marked ! in your lessons.</p>}
            </section>
          )}
          {exams.length > 0 && (
            <section aria-label="Coming up">
              <h3>Coming up</h3>
              <ul>
                {exams.map((e, i) => (
                  <li key={i} className="exam">
                    <span>
                      {e.name}
                      <small>
                        {e.course.name}
                        {e.weight && ` · ${e.weight}`}
                      </small>
                    </span>
                    <b className={e.days !== null && e.days <= 7 ? "soon" : ""}>{e.days === null ? e.date : inDays(e.days)}</b>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </main>
  );
}
