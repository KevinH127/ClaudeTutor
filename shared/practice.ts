type Titled = { title: string };

/** Practice is recognised by how its title starts, so it can be made or changed by editing the plan. */
export function practiceKind({ title }: Titled): "problem" | "build" | null {
  if (/^\s*build\s*:/i.test(title)) return "build";
  return /^\s*((leet|neet)code( practice)?|practice)\s*:/i.test(title) ? "problem" : null;
}

/** Problems are the lesson's final questions, so such a lesson gets no others. */
export const hasProblems = (lesson: { concepts: Titled[] }) => lesson.concepts.some((c) => practiceKind(c) === "problem");
