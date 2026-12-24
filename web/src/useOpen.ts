import { useState } from "react";

/** Whether a side panel is open. Remembered between visits. */
export function useOpen(panel: string): [boolean, () => void] {
  const key = `${panel}-closed`;
  const [open, setOpen] = useState(() => localStorage.getItem(key) !== "yes");
  const toggle = () => {
    localStorage.setItem(key, open ? "yes" : "no");
    setOpen(!open);
  };
  return [open, toggle];
}
