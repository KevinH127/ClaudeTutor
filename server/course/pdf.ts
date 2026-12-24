import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { CourseStore } from "./store.ts";

const run = promisify(execFile);

/** Throws if the file can't be read as a PDF, including when it needs a password. */
export async function pageCount(path: string): Promise<number> {
  const { stdout } = await run("pdfinfo", [path]);
  const pages = Number(/^Pages:\s+(\d+)/m.exec(stdout)?.[1]);
  if (!pages) throw new Error("This PDF has no pages.");
  return pages;
}

/** Page counts of a course's slides and textbooks. Files that can't be read are left out. */
export async function coursePages(store: CourseStore, slug: string): Promise<Record<string, number>> {
  const { slides, textbook } = store.materials(slug);
  const entries = await Promise.all(
    [...slides, ...textbook].map(async (f) => [f, await pageCount(store.materialPath(slug, f)).catch(() => 0)] as const),
  );
  return Object.fromEntries(entries.filter(([, pages]) => pages > 0));
}
