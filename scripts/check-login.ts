import { copyFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSdkRunner, loginLabel } from "../server/agents/runner.ts";
import { loadSettings } from "../server/settings.ts";

const pdf = process.argv[2];
if (!pdf) throw new Error("Usage: npm run check-login -- <lecture.pdf>");

const settings = loadSettings();
const courseDir = mkdtempSync(join(tmpdir(), "check-login-"));
copyFileSync(pdf, join(courseDir, "lecture.pdf"));

console.log("Login:", await loginLabel(settings));
const runner = createSdkRunner(settings);
const base = { courseDir, systemPrompt: "You help a student study.", ...settings.teacher };

const first = await runner.run(
  { ...base, prompt: "Read pages 1-5 of lecture.pdf, then summarise them in two sentences." },
  () => {},
);
console.log(first);
if (!first.ok) process.exit(1);

const second = await runner.run(
  { ...base, resume: first.sessionId, prompt: "Without opening the file again, what is the title on page 1?" },
  () => {},
);
console.log(second);
console.log(second.ok ? "RESUME OK (check the title above)" : "RESUME FAILED");
