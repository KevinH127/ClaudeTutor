import { useState } from "react";
import type { CourseView, FileKind } from "../../shared/types.ts";
import { createCourse, saveSyllabus, startDraft, uploadFile } from "./api.ts";

type Item = {
  id: number;
  kind: FileKind;
  file: File;
  replace: boolean;
  state: "waiting" | "saved" | "exists" | "refused";
  message?: string;
};
let nextId = 0;
type Props = { view: CourseView | null; onStarted: (slug: string) => void; onCreated: () => void };

/** Sets up a new course, or adds files to the one in `view`. */
export function AddCourse({ view, onStarted, onCreated }: Props) {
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
  const ready = isUpdate ? items.length > 0 || syllabus.trim() !== "" : (view || name.trim()) && hasSyllabus;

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

  const area = (kind: FileKind, label: string, hint: string, existing: string[]) => (
    <DropArea label={label} hint={hint} multiple={kind !== "syllabus"} disabled={!!busy} onFiles={(f) => add(kind, f)}>
      {existing.length > 0 && (
        <ul className="files existing">
          {existing.map((f) => (
            <li key={f}>{f.split("/").pop()}</li>
          ))}
        </ul>
      )}
      <ul className="files">
        {items
          .filter((x) => x.kind === kind)
          .map((x) => (
            <li key={x.id}>
              <span>
                {x.state === "saved" && "✓ "}
                {x.file.name}
                {x.replace && x.state === "waiting" && " (will replace the old one)"}
              </span>
              {x.state === "exists" && (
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
              )}
              {x.message && <em>{x.message}</em>}
              {x.state !== "saved" && (
                <button disabled={!!busy} aria-label={`Remove ${x.file.name}`} onClick={() => {
                    if (x.kind === "syllabus" && x.state === "exists") setKeepOldPdf(true);
                    remove(x.id);
                  }}
                >
                  {x.state === "exists" ? "Keep the old one" : "×"}
                </button>
              )}
            </li>
          ))}
      </ul>
    </DropArea>
  );

  return (
    <div className="setup">
      <h2>{view ? `Add materials to ${view.name}` : "Add a course"}</h2>
      {!view && (
        <label className="field">
          Course name
          <input value={name} disabled={!!slug || !!busy} onChange={(e) => setName(e.target.value)} />
        </label>
      )}
      <div className="field">
        {area(
          "syllabus",
          "Syllabus PDF",
          view?.materials.syllabus ? "Already added. A new PDF or pasted text replaces it." : "Include the schedule if there is one. Lessons follow its order.",
          [],
        )}
        <label>
          Or paste the syllabus
          <textarea rows={4} value={syllabus} disabled={!!busy} onChange={(e) => setSyllabus(e.target.value)} />
        </label>
      </div>
      {area("slides", "Slides", "PDFs, all at once if you like. You can add more later.", view?.materials.slides ?? [])}
      {area("textbook", "Textbook", "Optional PDF. Lessons get the pages they need.", view?.materials.textbook ?? [])}
      {problem && <p className="problem">{problem}</p>}
      <div className="buttons">
        {busy && <span className="thinking">{busy}…</span>}
        <button className="primary" disabled={!ready || !!busy} onClick={build}>
          {isUpdate ? "Update the plan" : "Build the plan"}
        </button>
      </div>
    </div>
  );
}

type DropAreaProps = {
  label: string;
  hint: string;
  multiple: boolean;
  disabled: boolean;
  onFiles: (files: File[]) => void;
  children: React.ReactNode;
};

function DropArea({ label, hint, multiple, disabled, onFiles, children }: DropAreaProps) {
  const [over, setOver] = useState(false);
  return (
    <div
      className={`drop ${over ? "over" : ""}`}
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!disabled) onFiles([...e.dataTransfer.files]);
      }}
    >
      <label>
        <strong>{label}</strong>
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
        <span className="choose">Choose or drop here</span>
      </label>
      <p className="hint">{hint}</p>
      {children}
    </div>
  );
}
