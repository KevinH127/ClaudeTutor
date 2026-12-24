import { useEffect, useRef, useState } from "react";

const MAX_HEIGHT = 1200;

/** Colors that follow the app, and controls every visual can use, so each one looks and works the same. */
const KIT = `<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<style>
:root { color-scheme: light dark;
  --bg: light-dark(#ffffff, #242529); --panel: light-dark(#f2f0eb, #303237); --line: light-dark(#cfcac0, #4a4d53);
  --text: light-dark(#22242a, #e8e6e1); --muted: light-dark(#6a6d75, #a0a2a8); --accent: light-dark(#1f5f8b, #7ab8e0);
  --on-accent: light-dark(#ffffff, #10202c); --good: light-dark(#2d7049, #7fc79c); --warn: light-dark(#9a4a12, #f0ab74);
  --bad: light-dark(#b3261e, #f2897f); }
* { box-sizing: border-box; }
html { overflow-x: auto; }
body { margin: 0; padding: 16px; background: var(--bg); color: var(--text); font: 15px/1.5 -apple-system, sans-serif; }
button, input, select { font: inherit; color: inherit; }
button { background: var(--bg); border: 1px solid var(--line); border-radius: 8px; padding: 5px 12px; cursor: pointer; }
button:hover:not(:disabled) { border-color: var(--accent); }
button:disabled { opacity: .45; cursor: default; }
input:not([type=range]), select { background: var(--bg); border: 1px solid var(--line); border-radius: 6px; padding: 4px 8px; }
.kit-steps { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-top: 14px; padding-top: 12px; border-top: 1px solid var(--line); }
.kit-steps input { flex: 1; min-width: 80px; accent-color: var(--accent); }
.kit-steps span { color: var(--muted); font-size: 13px; white-space: nowrap; }
</style>
<script>
(() => {
  const tell = (m) => parent.postMessage(m, "*");
  addEventListener("error", (e) => tell({ problem: String(e.message) }));
  addEventListener("unhandledrejection", (e) => tell({ problem: String(e.reason) }));
  addEventListener("keydown", (e) => e.key === "Escape" && tell({ escape: true }));
  addEventListener("DOMContentLoaded", () => {
    const size = () => tell({ height: Math.ceil(document.body.getBoundingClientRect().height) });
    new ResizeObserver(size).observe(document.body);
    size();
  });
  let bar, timer;
  window.steps = (count, draw) => {
    clearInterval(timer);
    timer = undefined;
    const old = bar;
    bar = document.createElement("div");
    bar.className = "kit-steps";
    const make = (tag, props) => bar.appendChild(Object.assign(document.createElement(tag), props));
    let at = 0;
    const back = make("button", { textContent: "Back", onclick: () => { stop(); go(at - 1); } });
    const play = make("button", { onclick: () => {
      if (timer) return stop();
      if (at === count - 1) go(0);
      timer = setInterval(() => { go(at + 1); if (at === count - 1) stop(); }, 1400);
      play.textContent = "Pause";
    } });
    const next = make("button", { textContent: "Next", onclick: () => { stop(); go(at + 1); } });
    const slider = make("input", { type: "range", min: 0, max: count - 1, value: 0, ariaLabel: "Step", oninput: () => { stop(); go(+slider.value); } });
    const label = make("span", {});
    const stop = () => { clearInterval(timer); timer = undefined; play.textContent = "Play"; };
    const go = (i) => {
      at = Math.max(0, Math.min(count - 1, i));
      slider.value = at;
      label.textContent = "Step " + (at + 1) + " of " + count;
      back.disabled = at === 0;
      next.disabled = at === count - 1;
      draw(at);
    };
    if (old) old.replaceWith(bar); else document.body.append(bar);
    stop();
    go(0);
  };
})();
</script>`;

/**
 * A small page Claude wrote, such as an algorithm to step through. It runs sealed off:
 * it can't reach the app, the student's files or the internet.
 */
export function Visual({ source, drafting }: { source: string; drafting: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState(260);
  const [problem, setProblem] = useState<string | null>(null);
  const [large, setLarge] = useState(false);

  useEffect(() => {
    const hear = (e: MessageEvent) => {
      if (!frame.current || e.source !== frame.current.contentWindow) return;
      const said = e.data as { height?: unknown; problem?: unknown; escape?: unknown } | null;
      if (typeof said?.height === "number" && said.height > 0) setHeight(Math.min(MAX_HEIGHT, said.height));
      if (said?.escape === true) setLarge(false);
      if (typeof said?.problem === "string") setProblem(said.problem.slice(0, 200));
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, []);

  useEffect(() => {
    if (!large) return;
    const close = (e: KeyboardEvent) => e.key === "Escape" && setLarge(false);
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [large]);

  if (drafting) return <div className="diagram drafting">Building an interactive visual…</div>;
  return (
    // The same frame is moved, not replaced, so the visual keeps its place.
    <div className={large ? "visual large" : "visual"}>
      <button className="enlarge" onClick={() => setLarge(!large)}>
        {large ? "Close" : "Open larger"}
      </button>
      <iframe
        ref={frame}
        title="Interactive visual"
        sandbox="allow-scripts"
        srcDoc={`<!doctype html>${KIT}<body>${source}`}
        style={{ height }}
      />
      {problem && <p className="diagram-problem">This visual has a problem ({problem}). Ask Claude to fix it.</p>}
    </div>
  );
}
