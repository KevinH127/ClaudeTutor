import type { ReactNode } from "react";

/** Line drawings on a 24 by 24 grid, with the words that choose them. The first match wins. */
const icons: [RegExp, ReactNode][] = [
  [/automata|theory of computation|formal language/i, <><circle cx="6" cy="12" r="3.5" /><circle cx="18" cy="12" r="3.5" /><path d="M9 10.3c2-1.6 4-1.6 6 0M9 13.7c2 1.6 4 1.6 6 0" /></>],
  [/data structure|algorithm/i, <><circle cx="12" cy="5" r="2.5" /><circle cx="6" cy="18" r="2.5" /><circle cx="18" cy="18" r="2.5" /><path d="M10.9 7.3 7.1 15.7M13.1 7.3l3.8 8.4" /></>],
  [/calculus|algebra|\bmath|statistic|probability|geometry|discrete/i, <path d="M18 5H7l6 7-6 7h11" />],
  [/physics|mechanics|quantum|astronom/i, <><circle cx="12" cy="12" r="1.5" /><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(35 12 12)" /><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(-35 12 12)" /></>],
  [/chemis/i, <path d="M9.5 3h5M10.5 3v6L5 19c-.6 1.2.2 2 1.3 2h11.4c1.1 0 1.9-.8 1.3-2L13.5 9V3M8 15h8" />],
  [/biolog|genetic|ecolog|anatom|physiolog|nursing|medic/i, <path d="M5 19C4 10 10 4 20 4c0 10-6 16-15 15ZM5 19 13 11" />],
  [/econom|finance|accounting|business|marketing/i, <path d="M4 20h16M7 20v-6M12 20V9M17 20V4" />],
];
/** Only used when nothing more specific fits, since many course codes and descriptions mention computers. */
const code: [RegExp, ReactNode] = [/program|software|comput|\bcs\b|\beecs\b|python|java|\bweb\b/i, <path d="m8 7-5 5 5 5M16 7l5 5-5 5M13.5 5l-3 14" />];
const book = <path d="M12 6.5C10 5 7 4.5 3.5 5v13c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5ZM12 6.5v13" />;
const colors = ["#2f6f9f", "#7a4fa3", "#2f7d5b", "#a8562a", "#a33e5c", "#4a5fb0"];

/** A picture for a course, chosen from its name, then from its description. The color stays the same. */
export function CourseIcon({ slug, name, about }: { slug: string; name: string; about: string }) {
  const find = (text: string) => icons.find(([words]) => words.test(text))?.[1];
  const color = colors[[...slug].reduce((sum, c) => (sum * 31 + c.charCodeAt(0)) % 9973, 0) % colors.length];
  return (
    <span className="course-icon" style={{ background: color }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {find(name) ?? find(about) ?? (code[0].test(`${name} ${about}`) ? code[1] : book)}
      </svg>
    </span>
  );
}
