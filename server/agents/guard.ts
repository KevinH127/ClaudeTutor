import { realpathSync } from "node:fs";
import { resolve, sep } from "node:path";

type Decision = { allow: true } | { allow: false; reason: string };

/** Decides whether an agent may make a tool call. Anything not listed here is refused. */
export function checkToolCall(courseDir: string, toolName: string, input: unknown): Decision {
  if (toolName.startsWith("mcp__tutor__") || toolName === "StructuredOutput") return { allow: true };
  if (toolName !== "Read") return { allow: false, reason: `${toolName} isn't available here.` };

  const path = (input as { file_path?: unknown } | null)?.file_path;
  if (typeof path !== "string") return { allow: false, reason: "Read needs a file_path." };
  try {
    // Real paths, so ".." and symlinks can't lead outside the course.
    const root = realpathSync(courseDir);
    if (realpathSync(resolve(root, path)).startsWith(root + sep)) return { allow: true };
  } catch {
    return { allow: false, reason: `${path} doesn't exist.` };
  }
  return { allow: false, reason: "Only files in this course's folder can be read." };
}
