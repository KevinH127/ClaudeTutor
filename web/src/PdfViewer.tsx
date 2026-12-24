import { useEffect, useRef, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import { materialUrl } from "./api.ts";
import { ErrorBoundary } from "./ErrorBoundary.tsx";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();

type Props = {
  slug: string;
  files: string[];
  file: string;
  page: number;
  onChange: (file: string, page: number) => void;
};

export function PdfViewer({ slug, files, file, page, onChange }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(400);
  const [count, setCount] = useState(0);

  useEffect(() => {
    const watcher = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    watcher.observe(box.current!);
    return () => watcher.disconnect();
  }, []);

  const shown = count ? Math.min(page, count) : page;
  return (
    <aside className="viewer">
      <div className="viewer-bar">
        {files.length > 1 ? (
          <select aria-label="File" value={file} onChange={(e) => onChange(e.target.value, 1)}>
            {files.map((f) => (
              <option key={f} value={f}>
                {f.split("/").at(-1)}
              </option>
            ))}
          </select>
        ) : (
          <span className="file-name">{file.split("/").at(-1)}</span>
        )}
        <span className="pager">
          <button aria-label="Previous page" disabled={shown <= 1} onClick={() => onChange(file, shown - 1)}>
            ◀
          </button>
          {shown} / {count || "…"}
          <button aria-label="Next page" disabled={shown >= count} onClick={() => onChange(file, shown + 1)}>
            ▶
          </button>
        </span>
      </div>
      <div className="page" ref={box}>
        <ErrorBoundary key={file} fallback="This PDF couldn't be opened. It may have been moved or deleted.">
          <Document
            file={materialUrl(slug, file)}
            onLoadSuccess={(pdf) => setCount(pdf.numPages)}
            error="This PDF couldn't be opened. It may have been moved or deleted."
            loading=""
          >
            <Page pageNumber={shown} width={width} loading="" />
          </Document>
        </ErrorBoundary>
      </div>
    </aside>
  );
}
