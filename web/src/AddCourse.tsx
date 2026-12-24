import { useState, type ReactNode } from "react";
import type { CourseView, FileKind } from "../../shared/types.ts";
import { createCourse, deleteMaterial, saveSyllabus, startDraft, uploadFile } from "./api.ts";

type Item = {
  id: number;
  kind: FileKind;
  file: File;
  replace: boolean;
  state: "waiting" | "saved" | "exists" | "refused";
  message?: string;
};
let nextId = 0;
type Props = {
  view: CourseView | null;
  onStarted: (slug: string) => void;
  onCreated: () => void;
  /** Called when a file has been deleted. */
  onChanged?: () => void;
};
const fileName = (path: string) => path.split("/").pop()!;

/** Sets up a new course, or adds and deletes files in the one in `view`. */
export function AddCourse({ view, onStarted, onCreated, onChanged }: Props) {
  const [name, setName] = useState("");
  const [syllabus, setSyllabus] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [slug, setSlug] = useState(view?.slug ?? null);
  const [keepOldPdf, setKeepOldPdf] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const change = (id: number, to: Partial<Item>) => setItems((all) => all.map((x) => (x.id === id ? { ...x, ...to } : x)));
  const remove = (id: number) => setItems((all) => all.filter((x) => x.id !== id));
  const add = (kind: FileKind, files: File[]) => {
    if (kind === "syllabus") setKeepOldPdf(false);
    setItems((all) => [
      // A course has one syllabus PDF, so choosing another replaces the choice.
      ...(kind === "syllabus" ? all.filter((x) => x.kind !== kind) : all),
      ...(kind === "syllabus" ? files.slice(0, 1) : files).map(
        (file): Item => ({ id: nextId++, kind, file, replace: false, state: "waiting" }),
      ),
    ]);
  };

  const hasSyllabus = view?.materials.syllabus || syllabus.trim() !== "" || items.some((x) => x.kind === "syllabus");
  const isUpdate = !!view?.plan;
  const ready = hasSyllabus && (isUpdate ? items.length > 0 || syllabus.trim() !== "" : view || name.trim());

  const build = async () => {
    setProblem(null);
    try {
      setBusy("Setting up the course");
      const course = slug ?? (await createCourse(name.trim()));
      if (!slug) onCreated();
      setSlug(course);
      // A corrected syllabus replaces the old one. A PDF and pasted text given together are both kept.
      const bothKinds = syllabus.trim() !== "" && items.some((x) => x.kind === "syllabus");
      const only = !!view?.materials.syllabus && !bothKinds && !keepOldPdf;
      if (syllabus.trim()) await saveSyllabus(course, syllabus.trim(), only);
      let stopped = false;
      for (const item of items) {
        if (item.state === "saved") continue;
        setBusy(`Adding ${item.file.name}`);
        try {
          const state = await uploadFile(course, item.kind, item.file, item.replace, item.kind === "syllabus" && only);
          change(item.id, { state, message: undefined });
          stopped ||= state === "exists";
        } catch (e) {
          change(item.id, { state: "refused", message: (e as Error).message });
          stopped = true;
        }
      }
      if (!stopped) {
        await startDraft(course);
        onStarted(course);
      }
    } catch (e) {
      setProblem((e as Error).message);
    }
    setBusy(null);
  };

  const erase = async (file: string) => {
    const uses = usedIn(file);
    const effect = uses.length
      ? ` ${uses.join(", ")} will no longer use it. The lessons and your progress stay.`
      : file === "syllabus" && view!.plan
        ? " Your plan and progress stay, but you'll need a syllabus to update the plan."
        : "";
    const name = file === "syllabus" ? "the syllabus" : fileName(file);
    if (!window.confirm(`Delete ${name}? It will be moved to the Trash.${effect}`)) return;
    setProblem(null);
    setBusy(`Deleting ${name}`);
    try {
      await deleteMaterial(view!.slug, file);
      onChanged?.();
    } catch (e) {
      setProblem((e as Error).message);
    }
    setBusy(null);
  };

  const lessonsNow = (view?.plan ?? view?.draft?.plan)?.lessons ?? [];
  const usedIn = (file: string) =>
    lessonsNow.flatMap((l, i) =>
      l.slides.includes(file) || l.textbook.some((t) => t.file === file) ? [`Lesson ${i + 1}`] : [],
    );

  const area = (kind: FileKind, label: string, choose: string, hint: string, existing: string[], more?: ReactNode) => {
    const added = items.filter((x) => x.kind === kind);
    return (
      <FileSection
        label={label}
        title={kind === "syllabus" ? "Syllabus" : label}
        choose={choose}
        multiple={kind !== "syllabus"}
        disabled={!!busy}
        onFiles={(f) => add(kind, f)}
      >
        {existing.length + added.length === 0 && <p className="hint">{hint}</p>}
        <ul className="files">
          {existing.map((f) => (
            <li key={f}>
              <span className="file">{f === "syllabus" ? "Syllabus" : fileName(f)}</span>
              {f !== "syllabus" && lessonsNow.length > 0 && (
                <small>{usedIn(f).join(", ") || "Not in a lesson"}</small>
              )}
              <button className="delete" disabled={!!busy} aria-label={`Delete ${fileName(f)}`} onClick={() => erase(f)}>
                Delete
              </button>
            </li>
          ))}
          {added.map((x) => (
            <li key={x.id} className="added">
              <span className="file">{x.file.name}</span>
              {x.state === "exists" ? (
                <>
                  <em>is already in this course.</em>
                  <button
                    disabled={!!busy}
                    aria-label={`Replace ${x.file.name}`}
                    onClick={() => change(x.id, { state: "waiting", replace: true })}
                  >
                    Replace it
                  </button>
                </>
              ) : (
                !x.message && <small>{x.state === "saved" ? "Added ✓" : x.replace ? "Replaces the old one" : "New"}</small>
              )}
              {x.message && <em>{x.message}</em>}
              {x.state !== "saved" && (
                <button
                  disabled={!!busy}
                  aria-label={`Remove ${x.file.name}`}
                  onClick={() => {
                    if (x.kind === "syllabus" && x.state === "exists") setKeepOldPdf(true);
                    remove(x.id);
                  }}
                >
                  {x.state === "exists" ? "Keep the old one" : "Don't add"}
                </button>
              )}
            </li>
          ))}
        </ul>
        {more}
      </FileSection>
    );
  };

  const hasOld = view?.materials.syllabus ?? false;
  const waiting = items.filter((x) => x.state !== "saved").length + (syllabus.trim() ? 1 : 0);
  return (
    <div className="setup">
      <h2>{view ? `Files for ${view.name}` : "Add a course"}</h2>
      <p className="hint">
        {isUpdate
          ? "Claude teaches from these files. When you add one, Claude updates the plan and you review it."
          : "Claude reads these files and drafts a lesson plan for you to review."}
      </p>
      {!view && (
        <label className="field">
          Course name
          <input value={name} disabled={!!slug || !!busy} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      {area(
        "syllabus",
        "Syllabus PDF",
        hasOld ? "Replace PDF" : "Choose PDF",
        "Needed. Include the schedule if there is one, since lessons follow its order.",
        hasOld ? ["syllabus"] : [],
        <details open={!view || !hasOld || undefined}>
          <summary>{hasOld ? "Paste a new syllabus instead" : "Or paste it as text"}</summary>
          <textarea
            aria-label="Or paste the syllabus"
            rows={4}
            value={syllabus}
            disabled={!!busy}
            onChange={(e) => setSyllabus(e.target.value)}
          />
        </details>,
      )}
      {area("slides", "Slides", "Add PDFs", "Add them all at once if you like. You can add more later.", view?.materials.slides ?? [])}
      {area("textbook", "Textbook", "Add PDF", "Optional. Lessons get the pages they need.", view?.materials.textbook ?? [])}
      {problem && <p className="problem">{problem}</p>}
      {(!isUpdate || waiting > 0 || busy) && (
        <div className="buttons save-files">
          {busy ? (
            <span className="thinking">{busy}…</span>
          ) : (
            isUpdate && (
              <span className="thinking">
                {hasSyllabus ? `${waiting} ${waiting === 1 ? "change" : "changes"} to save` : "Add a syllabus first"}
              </span>
            )
          )}
          <button className="primary" disabled={!ready || !!busy} onClick={build}>
            {isUpdate ? "Save and update the plan" : "Build the plan"}
          </button>
        </div>
      )}
    </div>
  );
}

type FileSectionProps = {
  /** Names the file picker. */
  label: string;
  title: string;
  choose: string;
  multiple: boolean;
  disabled: boolean;
  onFiles: (files: File[]) => void;
  children: ReactNode;
};

/** One kind of file. Files can be picked, or dropped anywhere on it. */
function FileSection({ label, title, choose, multiple, disabled, onFiles, children }: FileSectionProps) {
  const [over, setOver] = useState(false);
  return (
    <section
      className={`file-section ${over ? "over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!disabled) onFiles([...e.dataTransfer.files]);
      }}
    >
      <div className="file-top">
        <h3>{title}</h3>
        <label className="choose">
          {choose}
          <input
            type="file"
            accept=".pdf,application/pdf"
            aria-label={label}
            multiple={multiple}
            disabled={disabled}
            onChange={(e) => {
              onFiles([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
        </label>
      </div>
      {children}
    </section>
  );
}
