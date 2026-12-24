import { useLayoutEffect, useRef, useState } from "react";

const KEY = "chat-width";
const clamp = (percent: number) => Math.min(75, Math.max(30, Math.round(percent)));

/** Drag, or use the arrow keys, to share the space between the lesson and what is beside it. */
export function Divider() {
  const line = useRef<HTMLDivElement>(null);
  const [percent, setPercent] = useState(() => clamp(Number(localStorage.getItem(KEY)) || 55));

  useLayoutEffect(() => {
    line.current!.parentElement!.style.setProperty("--chat", `${percent}%`);
    localStorage.setItem(KEY, String(percent));
  }, [percent]);

  return (
    <div
      ref={line}
      className="divider"
      role="separator"
      aria-orientation="vertical"
      aria-label="Resize the two sides"
      aria-valuenow={percent}
      aria-valuemin={30}
      aria-valuemax={75}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") setPercent((p) => clamp(p - 3));
        if (e.key === "ArrowRight") setPercent((p) => clamp(p + 3));
      }}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const area = e.currentTarget.parentElement!.getBoundingClientRect();
        setPercent(clamp(((e.clientX - area.left) / area.width) * 100));
      }}
    />
  );
}
