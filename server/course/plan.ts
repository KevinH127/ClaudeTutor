import type { Plan } from "../../shared/types.ts";

export function unassignedSlides(plan: Plan, slideFiles: string[]): string[] {
  const used = new Set(plan.lessons.flatMap((l) => l.slides));
  return slideFiles.filter((f) => !used.has(f));
}
