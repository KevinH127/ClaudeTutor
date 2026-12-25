import { useEffect, useRef, useState } from "react";
import type { CourseView, Draft, PlanInput } from "../../shared/types.ts";
import { approveDraft, discardDraft, editPlan, revisePlan, saveDraft, startDraft } from "./api.ts";
import * as edit from "./planEdits.ts";

type Props = {
  /** Without a draft, this edits the approved plan. The draft is made at the first change. */
  view: CourseView;
  onApproved: () => void;
  onChanged: () => void;
  onAddFiles: () => void;
  /** Called when changes to an approved plan have been saved. */
  onEdited?: () => void;
};

const fileName = (path: string) => path.split("/").pop()!;

export function PlanReview({ view, onApproved, onChanged, onAddFiles, onEdited }: Props) {
  const { slug, plan: current } = view;
  const draft: Draft = view.draft ?? { state: "ready", message: "", plan: current!, rev: "" };
  const [plan, setPlan] = useState<PlanInput>(draft.plan);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [request, setRequest] = useState(draft.request ?? "");
  const [undone, setUndone] = useState(false);

  // Edits are saved shortly after typing stops, one save at a time.
  const unsaved = useRef<PlanInput | null>(null);
  const rev = useRef(draft.rev);
  const started = useRef(view.draft !== null);
  const inFlight = useRef(false);
  const saving = useRef<Promise<void>>(Promise.resolve());
  const start = useRef(async () => {
    if (started.current) return;
    rev.current = await editPlan(slug);
    started.current = true;
    onEdited?.();
  }).current;
  const save = useRef(() => {
    saving.current = saving.current
      .catch(() => {})
      .then(async () => {
        const next = unsaved.current;
        if (!next) return;
        unsaved.current = null;
        inFlight.current = true;
        try {
          await start();
          rev.current = await saveDraft(slug, next, rev.current);
        } catch (e) {
          unsaved.current ??= next;
          throw e;
        } finally {
          inFlight.current = false;
        }
      });
    return saving.current;
  }).current;
  const change = (next: PlanInput) => {
    unsaved.current = next;
    setPlan(next);
  };
  useEffect(() => {
    if (!unsaved.current) return;
    const timer = setTimeout(() => save().catch((e: Error) => setProblem(e.message)), 600);
    return () => clearTimeout(timer);
  }, [plan, save]);
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => {
      if (unsaved.current || inFlight.current) e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  useEffect(() => () => void save().catch(() => {}), [save]);

  const act = async (action: () => Promise<void>, then: () => void) => {
    setBusy(true);
    setProblem(null);
    try {
      await action();
      then();
    } catch (e) {
      setProblem((e as Error).message);
    }
    setBusy(false);
  };
  const untouched = view.draft === null && plan === draft.plan;
  const discard = () => {
    if (untouched && !started.current) return onApproved();
    if (!window.confirm("Discard this new plan and keep the one you have?")) return;
    unsaved.current = null;
    void act(() => discardDraft(slug), onApproved);
  };

  const ask = () => {
    if (!request.trim() || busy) return;
    void act(async () => {
      await save();
      await start();
      await revisePlan(slug, request.trim(), rev.current);
    }, onChanged);
  };

  if (draft.state !== "ready")
    return (
      <div className="setup">
        <h2>{view.name}</h2>
        {draft.state === "reading" ? (
          <>
            <p role="status">{`${draft.message}…`}</p>
            <p className="hint">{draft.request ? "This usually takes less than a minute." : "This can take a few minutes."} You can leave this page{current ? " and keep studying" : ""}.</p>
          </>
        ) : (
          <>
            <p className="problem">{draft.message}</p>
            {problem && <p className="problem">{problem}</p>}
            <div className="buttons">
              {current && (
                <button disabled={busy} onClick={discard}>
                  Keep the current plan
                </button>
              )}
              <button disabled={busy} onClick={onAddFiles}>
                Change files
              </button>
              <button className="primary" disabled={busy} onClick={() => act(() => startDraft(slug), onChanged)}>
                Try again
              </button>
            </div>
          </>
        )}
      </div>
    );

  // The last request is shown with the reply it got.
  const talk = draft.talk ?? [];
  const last = draft.note && !undone ? talk.at(-1) : undefined;
  const earlier = last ? talk.slice(0, -1) : talk;
  const oldLessons = new Set(current?.lessons.map((l) => l.id));
  const oldConcepts = new Set(current?.lessons.flatMap((l) => l.concepts.map((c) => c.id)));
  const badge = (isOld: boolean) => current && !isOld && <span className="new">New</span>;
  const removed = current ? edit.removedFrom(current, plan) : [];
  const assigned = new Set(plan.lessons.flatMap((l) => l.slides));
  const unassigned = view.materials.slides.filter((f) => !assigned.has(f));

  const studied = (ids: (string | null)[]) => ids.some((id) => id && view.progress.concepts[id]);
  const remove = (ids: (string | null)[], next: PlanInput) => {
    if (studied(ids) && !window.confirm("You've already studied this. Remove it from the plan anyway?")) return;
    change(next);
  };

  const lessonPicker = (file: string, at: number | null) => (
    <select
      aria-label={`Lesson for ${fileName(file)}`}
      value={at ?? ""}
      onChange={(e) => change(edit.assignSlides(plan, file, e.target.value === "" ? null : Number(e.target.value)))}
    >
      <option value="">Not used</option>
      {plan.lessons.map((_, i) => (
        <option key={i} value={i}>
          Lesson {i + 1}
        </option>
      ))}
    </select>
  );

  return (
    <div className="setup review">
      <h2>{view.draft ? `Review the plan for ${view.name}` : `Edit the plan for ${view.name}`}</h2>
      <p className="hint">
        {current
          ? "Your lessons keep using the current plan until you approve the changes."
          : "Check the order and the topics, and change anything. Lessons start once you approve."}
      </p>
      <section className="ask-plan">
        <label htmlFor="ask-plan">Ask Claude to change the plan</label>
        <div className="row">
          <textarea
            id="ask-plan"
            rows={2}
            placeholder="Such as: split lesson 2 in two, or teach proofs before finite automata"
            value={request}
            disabled={busy}
            onChange={(e) => setRequest(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
              e.preventDefault();
              ask();
            }}
          />
          <button className="primary" disabled={busy || !request.trim()} onClick={ask}>
            Ask Claude
          </button>
        </div>
        <p className="hint">
          Or edit anything below yourself. Claude remembers what you ask here until you approve or discard the plan.
        </p>
        {earlier.length > 0 && (
          <details>
            <summary>Earlier in this edit ({earlier.length})</summary>
            {earlier.map((t, i) => (
              <div key={i}>
                <p>
                  <strong>You:</strong> {t.request}
                </p>
                <p>
                  <strong>Claude:</strong> {t.reply}
                </p>
              </div>
            ))}
          </details>
        )}
      </section>
      {draft.note && !undone && (
        <div className="note" role="status">
          <p>
            {last && (
              <span className="asked">
                <strong>You:</strong> {last.request}
              </span>
            )}
            <strong>Claude:</strong> <span>{draft.note}</span>
          </p>
          {draft.undo && (
            <button
              disabled={busy}
              onClick={() => {
                change(draft.undo!);
                setUndone(true);
              }}
            >
              Undo this change
            </button>
          )}
        </div>
      )}
      {draft.message && <p className="problem">{draft.message}</p>}
      {removed.length > 0 && <p className="problem">Removed: {removed.join(", ")}</p>}
      {unassigned.length > 0 && (
        <section aria-label="Not in any lesson" className="unassigned">
          <strong>Not in any lesson</strong>
          {unassigned.map((f) => (
            <div key={f} className="source">
              <span>{fileName(f)}</span>
              {lessonPicker(f, null)}
            </div>
          ))}
        </section>
      )}
      <ol>
        {plan.lessons.map((l, i) => {
          const n = i + 1;
          return (
            <li key={l.id ?? `new-${i}`} className="lesson-card">
              <div className="row">
                <span className="number">{n}</span>
                <input
                  className="title"
                  aria-label={`Title of lesson ${n}`}
                  placeholder="Lesson title"
                  value={l.title}
                  onChange={(e) => change(edit.renameLesson(plan, i, e.target.value))}
                />
                {badge(oldLessons.has(l.id!))}
                <RowButtons
                  what={`lesson ${n}`}
                  onMove={(by) => change(edit.moveLesson(plan, i, by))}
                  onRemove={() => remove(l.concepts.map((c) => c.id), edit.removeLesson(plan, i))}
                />
              </div>
              {l.slides.map((f) => (
                <div key={f} className="source">
                  <span>{fileName(f)}</span>
                  {lessonPicker(f, i)}
                </div>
              ))}
              {l.textbook.map((t, k) => {
                const set = (to: Partial<typeof t>) =>
                  change(edit.setTextbook(plan, i, l.textbook.map((x, m) => (m === k ? { ...x, ...to } : x))));
                return (
                  <div key={k} className="source">
                    <span>{fileName(t.file)}</span>
                    <input aria-label="Section" value={t.label} onChange={(e) => set({ label: e.target.value })} />
                    pages
                    <input
                      type="number"
                      aria-label="First page"
                      value={t.startPage}
                      onChange={(e) => set({ startPage: Math.trunc(Number(e.target.value)) })}
                    />
                    to
                    <input
                      type="number"
                      aria-label="Last page"
                      value={t.endPage}
                      onChange={(e) => set({ endPage: Math.trunc(Number(e.target.value)) })}
                    />
                    <button
                      aria-label="Remove these pages"
                      onClick={() => change(edit.setTextbook(plan, i, l.textbook.filter((_, m) => m !== k)))}
                    >
                      ×
                    </button>
                  </div>
                );
              })}
              <ul>
                {l.concepts.map((c, j) => (
                  <li key={c.id ?? `new-${j}`} className="row concept">
                    <span className="number">{`${n}.${j + 1}`}</span>
                    <div className="texts">
                      <input
                        aria-label={`Title of concept ${n}.${j + 1}`}
                        placeholder="Concept"
                        value={c.title}
                        onChange={(e) => change(edit.setConcept(plan, i, j, { title: e.target.value }))}
                      />
                      <textarea
                        rows={1}
                        aria-label={`Goal of concept ${n}.${j + 1}`}
                        placeholder="What you should be able to do"
                        value={c.goal}
                        onChange={(e) => change(edit.setConcept(plan, i, j, { goal: e.target.value }))}
                      />
                    </div>
                    {badge(oldConcepts.has(c.id!))}
                    <RowButtons
                      what={`concept ${n}.${j + 1}`}
                      onMove={(by) => change(edit.moveConcept(plan, i, j, by))}
                      onRemove={() => remove([c.id], edit.removeConcept(plan, i, j))}
                    />
                  </li>
                ))}
              </ul>
              <div className="add">
                <button onClick={() => change(edit.addConcept(plan, i))}>Add concept</button>
                {view.materials.textbook.map((file) => (
                  <button
                    key={file}
                    onClick={() =>
                      change(edit.setTextbook(plan, i, [...l.textbook, { file, startPage: 1, endPage: 1, label: "" }]))
                    }
                  >
                    Add pages from {fileName(file)}
                  </button>
                ))}
              </div>
            </li>
          );
        })}
      </ol>
      <button onClick={() => change(edit.addLesson(plan))}>Add lesson</button>
      {plan.uncoveredTopics.length > 0 && (
        <section className="uncovered">
          <strong>In the syllabus, but not in your files</strong>
          <ul>
            {plan.uncoveredTopics.map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
        </section>
      )}
      <div className="buttons approve">
        {problem && <p className="problem">{problem}</p>}
        {current && (
          <button disabled={busy} onClick={discard}>
            {untouched ? "Close" : "Discard changes"}
          </button>
        )}
        <button disabled={busy} onClick={onAddFiles}>
          Add files
        </button>
        <button
          className="primary"
          disabled={busy || untouched || !plan.lessons.length}
          onClick={() =>
            act(async () => {
              await save();
              await approveDraft(slug, rev.current);
            }, onApproved)
          }
        >
          Approve plan
        </button>
      </div>
    </div>
  );
}

function RowButtons({ what, onMove, onRemove }: { what: string; onMove: (by: 1 | -1) => void; onRemove: () => void }) {
  return (
    <span className="row-buttons">
      <button aria-label={`Move ${what} up`} onClick={() => onMove(-1)}>
        ↑
      </button>
      <button aria-label={`Move ${what} down`} onClick={() => onMove(1)}>
        ↓
      </button>
      <button aria-label={`Remove ${what}`} onClick={onRemove}>
        ×
      </button>
    </span>
  );
}
