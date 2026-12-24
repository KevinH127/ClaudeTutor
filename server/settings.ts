import { readFileSync } from "node:fs";
import { z } from "zod";

const effort = z.enum(["low", "medium", "high", "xhigh", "max"]);
const agent = z.object({ model: z.string().min(1), effort });
const schema = z.object({
  auth: z.enum(["plan", "api-key"]),
  port: z.number().int().min(1).max(65535),
  reader: agent,
  teacher: agent,
  /** Answers the side chat. */
  side: agent.default({ model: "claude-sonnet-5-6", effort: "medium" }),
});

export type Effort = z.infer<typeof effort>;
export type Settings = z.infer<typeof schema>;

export function loadSettings(path = "settings.json"): Settings {
  const parsed = schema.safeParse(JSON.parse(readFileSync(path, "utf8")));
  if (!parsed.success) throw new Error(`Problem in ${path}: ${z.prettifyError(parsed.error)}`);
  return parsed.data;
}
