import type { Plan, Progress } from "../../shared/types.ts";

/** Two lessons: l1 has concepts c1 and c2, l2 has c3. */
export function samplePlan(): Plan {
  return {
    name: "Linear Algebra",
    details: "MATH 200: midterm and final",
    exams: [{ name: "Midterm", date: "2027-02-20", weight: "30%" }, { name: "Final", date: null, weight: null }],
    lessons: [
      {
        id: "l1",
        title: "Eigenvalues",
        slides: ["slides/lecture1.pdf"],
        textbook: [{ file: "textbook/lay.pdf", startPage: 280, endPage: 295, label: "Section 5.1" }],
        concepts: [
          { id: "c1", title: "What an eigenvector is", goal: "Recognise eigenvectors: A v = λ v" },
          { id: "c2", title: "Characteristic polynomial", goal: "Find eigenvalues by hand" },
        ],
      },
      {
        id: "l2",
        title: "Diagonalization",
        slides: ["slides/lecture2.pdf", "slides/lecture2b.pdf"],
        textbook: [],
        concepts: [{ id: "c3", title: "When a matrix diagonalizes", goal: "Check for enough eigenvectors" }],
      },
    ],
    uncoveredTopics: ["Singular value decomposition"],
  };
}

export function emptyProgress(): Progress {
  return { currentLessonId: null, lessons: {}, concepts: {}, results: [] };
}
