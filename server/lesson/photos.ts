import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { promisify } from "node:util";
import sharp from "sharp";
import type { CourseStore } from "../course/store.ts";

const run = promisify(execFile);

/** Straightens and shrinks a photo, so it reads well and stays small. */
const tidy = (from: string, to: string) =>
  sharp(from).rotate().resize(1600, 1600, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toFile(to);

/** Saves an uploaded photo to the lesson and returns its name. */
export async function savePhoto(store: CourseStore, slug: string, lessonId: string, upload: string): Promise<string> {
  const name = `${randomUUID()}.jpg`;
  const target = store.photoPath(slug, lessonId, name);
  try {
    await tidy(upload, target);
  } catch {
    // iPhone photos (HEIC) need macOS to convert them first.
    const converted = `${upload}.jpg`;
    try {
      await run("sips", ["-s", "format", "jpeg", upload, "--out", converted]);
      await tidy(converted, target);
    } finally {
      await rm(converted, { force: true });
    }
  }
  return name;
}
