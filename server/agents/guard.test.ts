import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeEach, expect, test } from "vitest";
import { checkToolCall } from "./guard.ts";

let dir: string;
beforeEach(() => {
  const root = mkdtempSync(join(tmpdir(), "guard-"));
  dir = join(root, "course");
  mkdirSync(join(dir, "materials/slides"), { recursive: true });
  mkdirSync(join(root, "course-2"));
  mkdirSync(join(root, "other"));
  writeFileSync(join(dir, "materials/slides/a.pdf"), "x");
  writeFileSync(join(root, "course-2/course.md"), "x");
  writeFileSync(join(root, "other/course.md"), "x");
  writeFileSync(join(root, "secret.pdf"), "x");
  symlinkSync(join(root, "secret.pdf"), join(dir, "link.pdf"));
});

test("allows reading files in the course folder", () => {
  expect(checkToolCall(dir, "Read", { file_path: `${dir}/materials/slides/a.pdf` }).allow).toBe(true);
  expect(checkToolCall(dir, "Read", { file_path: "materials/slides/a.pdf" }).allow).toBe(true);
});

test("refuses reading anything outside the course folder", () => {
  expect(checkToolCall(dir, "Read", { file_path: `${dir}/../other/course.md` }).allow).toBe(false);
  expect(checkToolCall(dir, "Read", { file_path: `${dir}-2/course.md` }).allow).toBe(false);
  expect(checkToolCall(dir, "Read", { file_path: `${dir}/link.pdf` }).allow).toBe(false);
  expect(checkToolCall(dir, "Read", {}).allow).toBe(false);
});

test("allows only the app's own tools besides Read", () => {
  expect(checkToolCall(dir, "mcp__tutor__advance", {}).allow).toBe(true);
  expect(checkToolCall(dir, "StructuredOutput", {}).allow).toBe(true);
  for (const t of ["Bash", "Write", "Edit", "WebFetch", "Agent", "mcp__other__x"])
    expect(checkToolCall(dir, t, {}).allow).toBe(false);
});
