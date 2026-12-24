import { useState } from "react";

/** Whether a side panel is open, at first or as last left. Remembered between visits. */
export function useOpen(panel: string, atFirst = true): [boolean, () => void] {
  const key = `${panel}-closed`;
  const [open, setOpen] = useState(() => (localStorage.getItem(key) ?? (atFirst ? "no" : "yes")) !== "yes");
  const toggle = () => {
    localStorage.setItem(key, open ? "yes" : "no");
    setOpen(!open);
  };
  return [open, toggle];
}
