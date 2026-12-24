import type { ReactNode } from "react";
import type { ConceptStatus, CourseSummary, CourseView } from "../../shared/types.ts";

type Props = {
  courses: CourseSummary[];
  view: CourseView | null;
  lessonId: string | null;
  onOpenCourse: (slug: string) => void;
  onOpenLesson: (id: string) => void;
  /** Goes to a concept that has been covered, or the current one. */
  onOpenConcept?: (id: string) => void;
  onAddCourse?: () => void;
  onMaterials?: () => void;
  onDeleteCourse?: (course: CourseSummary) => void;
  /** Opens the plan, to edit it or to review changes that are waiting. */
  onReview?: () => void;
  /** Changes to the plan were made since the course was loaded. */
  edited?: boolean;
  footer?: ReactNode;
};

const marks: Record<ConceptStatus, [string, string]> = {
  not_started: ["○", "Not started"],
  in_progress: ["▶", "Current"],
  taught: ["✓", "Taught"],
  needs_review: ["!", "Needs review"],
};

function planLabel({ draft }: CourseView, edited: boolean): string {
  if (draft?.state === "reading") return draft.request ? "Changing the plan…" : "Reading your files…";
  if (draft?.state === "failed") return "Reading didn't finish";
  return draft || edited ? "Review new plan" : "Edit plan";
}

const TrashIcon = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2.5 4.5h11M6 4.5v-2h4v2M4 4.5l.6 9h6.8l.6-9M6.7 7v4M9.3 7v4" />
  </svg>
);

export function Sidebar({
  courses,
  view,
  lessonId,
  onOpenCourse,
  onOpenLesson,
  onOpenConcept,
  onAddCourse,
  onMaterials,
  onDeleteCourse,
  onReview,
  edited = false,
  footer,
}: Props) {
  return (
    <nav className="sidebar">
      <div className="sidebar-main">
        <h1>ClaudeTutor</h1>
        <ul className="courses">
          {courses.map((c) => (
            <li key={c.slug}>
              <div className={`course-row ${c.slug === view?.slug ? "open" : ""}`}>
                <button className="course" onClick={() => onOpenCourse(c.slug)}>
                  {c.name}
                </button>
                {onDeleteCourse && (
                  <button
                    className="delete"
                    aria-label={`Delete ${c.name}`}
                    title="Delete this course"
                    onClick={() => onDeleteCourse(c)}
                  >
                    <TrashIcon />
                  </button>
                )}
              </div>
              {c.error && <p className="problem">{c.error}</p>}
              {c.slug === view?.slug && view.plan && (
                <>
                  {view.continueLessonId && view.continueLessonId !== lessonId && (
                    <button className="primary" onClick={() => onOpenLesson(view.continueLessonId!)}>
                      Continue lesson {view.plan.lessons.findIndex((l) => l.id === view.continueLessonId) + 1}
                    </button>
                  )}
                  <ol className="lessons">
                    {view.plan.lessons.map((l, i) => (
                      <li key={l.id}>
                        <button className={l.id === lessonId ? "open" : ""} onClick={() => onOpenLesson(l.id)}>
                          {i + 1}. {l.title}
                          {view.progress.lessons[l.id]?.step.kind === "done" && " ✓"}
                        </button>
                        {l.id === lessonId && (
                          <ul className="concepts">
                            {l.concepts.map((concept, j) => {
                              const status = view.progress.concepts[concept.id]?.status ?? "not_started";
                              const [mark, meaning] = marks[status];
                              const name = `${i + 1}.${j + 1} ${concept.title}`;
                              return (
                                <li key={concept.id} className={status}>
                                  <span className="mark" title={meaning} aria-label={meaning}>
                                    {mark}
                                  </span>
                                  {onOpenConcept && status !== "not_started" ? (
                                    <button title="Go to this concept" onClick={() => onOpenConcept(concept.id)}>
                                      {name}
                                    </button>
                                  ) : (
                                    <span>{name}</span>
                                  )}
                                </li>
                              );
                            })}
                          </ul>
                        )}
                      </li>
                    ))}
                  </ol>
                </>
              )}
              {c.slug === view?.slug && (
                <div className="course-tools">
                  {onReview && (view.draft ? view.draft.state !== "empty" : view.plan) && (
                    <button className={view.draft || edited ? "waiting" : ""} onClick={onReview}>
                      {planLabel(view, edited)}
                    </button>
                  )}
                  {onMaterials && <button onClick={onMaterials}>Course files</button>}
                </div>
              )}
            </li>
          ))}
        </ul>
        {onAddCourse && (
          <button className="add-course" onClick={onAddCourse}>
            Add course
          </button>
        )}
      </div>
      {footer}
    </nav>
  );
}
