import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createSdkRunner, loginLabel, planUsage } from "./agents/runner.ts";
import { createApp } from "./app.ts";
import { CourseStore } from "./course/store.ts";
import { loadSettings } from "./settings.ts";

const settings = loadSettings();
const run = promisify(execFile);

const status = async () => ({
  login: await loginLabel(settings),
  poppler: await run("pdftoppm", ["-v"]).then(
    () => true,
    () => false,
  ),
});

createApp({ store: new CourseStore("courses"), runner: createSdkRunner(settings), settings, status, usage: () => planUsage(settings) }).listen(
  settings.port,
  "127.0.0.1",
  (e?: Error) => {
    if (e) throw e;
    console.log(`ClaudeTutor is running at http://127.0.0.1:${settings.port}`);
  },
);
