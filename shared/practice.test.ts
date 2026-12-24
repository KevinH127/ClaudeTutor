import { expect, test } from "vitest";
import { hasProblems, practiceKind } from "./practice.ts";

test.each([
  ["LeetCode: Big Countries", "problem"],
  ["NeetCode practice: Week 1", "problem"],
  ["Practice: joins", "problem"],
  ["leetcode : Two Sum", "problem"],
  ["Build: the store database", "build"],
  ["How to approach a problem", null],
  ["Building a heap", null],
  ["Practice makes perfect", null],
])("%s is %s", (title, kind) => {
  expect(practiceKind({ title })).toBe(kind);
});

test("only problems take the place of the lesson questions", () => {
  const lesson = (...titles: string[]) => ({ concepts: titles.map((title) => ({ title })) });
  expect(hasProblems(lesson("Joins", "Build: a report", "LeetCode: X"))).toBe(true);
  expect(hasProblems(lesson("Joins", "Build: a report"))).toBe(false);
});
