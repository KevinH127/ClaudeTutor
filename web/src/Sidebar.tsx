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
  onAddMaterials?: () => void;
  onReview?: () => void;
  footer?: ReactNode;
};

const marks: Record<ConceptStatus, [string, string]> = {
  not_started: ["○", "Not started"],
  in_progress: ["▶", "Current"],
  taught: ["✓", "Taught"],
  needs_review: ["!", "Needs review"],
};

const reviewLabel = { reading: "Reading your files…", ready: "Review new plan", failed: "Reading didn't finish" };

export function Sidebar({
  courses,
  view,
  lessonId,
  onOpenCourse,
  onOpenLesson,
  onOpenConcept,
  onAddCourse,
  onAddMaterials,
  onReview,
  footer,
}: Props) {
  return (
    <nav className="sidebar">
      <div className="sidebar-main">
        <h1>ClaudeTutor</h1>
        <ul className="courses">
          {courses.map((c) => (
            <li key={c.slug}>
              <button className={`course ${c.slug === view?.slug ? "open" : ""}`} onClick={() => onOpenCourse(c.slug)}>
                {c.name}
              </button>
              {c.error && <p className="problem">{c.error}</p>}
              {c.slug === view?.slug && view.plan && (
                <>
                  {view.continueLessonId && (
                    <button className="primary" onClick={() => onOpenLesson(view.continueLessonId!)}>
                      Continue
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
              {c.slug === view?.slug && onReview && view.draft && view.draft.state !== "empty" && (
                <button className="review" onClick={onReview}>
                  {reviewLabel[view.draft.state]}
                </button>
              )}
              {c.slug === view?.slug && onAddMaterials && (
                <button className="add-materials" onClick={onAddMaterials}>
                  Add materials
                </button>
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
