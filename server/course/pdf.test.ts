import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { makePdf } from "../testing/makePdf.ts";
import { pageCount } from "./pdf.ts";

test("counts pages, and refuses files that aren't readable PDFs", async () => {
  const dir = mkdtempSync(join(tmpdir(), "pdf-"));
  const file = (name: string, data: Buffer | string) => (writeFileSync(join(dir, name), data), join(dir, name));
  expect(await pageCount(file("a.pdf", makePdf([["1"], ["2"], ["3"]])))).toBe(3);
  await expect(pageCount(file("b.pdf", "hello"))).rejects.toThrow();
  await expect(pageCount(file("c.pdf", "%PDF-1.4\ngarbage"))).rejects.toThrow();
});
