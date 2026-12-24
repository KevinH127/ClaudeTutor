import { useEffect, useState } from "react";
import type { Usage, UsageLimit } from "../../shared/types.ts";
import { getUsage } from "./api.ts";

const EVERY = 2 * 60 * 1000;

export function resetLabel(resetsAt: string | null, now = new Date()): string {
  if (!resetsAt) return "";
  const at = new Date(resetsAt);
  const today = at.toDateString() === now.toDateString();
  const time = at.toLocaleString([], { weekday: today ? undefined : "short", hour: "numeric", minute: "2-digit" });
  return `Resets ${time}`;
}

/** How much of the Claude plan's limits is used. Loads again whenever `checks` changes. */
export function UsageBars({ checks }: { checks: number }) {
  // undefined until loaded, null when plan limits don't apply
  const [usage, setUsage] = useState<Usage | null | undefined>(undefined);

  useEffect(() => {
    let stopped = false;
    const load = () => {
      if (document.hidden) return;
      getUsage().then(
        (u) => !stopped && setUsage(u),
        () => !stopped && setUsage((old) => old ?? { fiveHour: null, week: null }),
      );
    };
    load();
    const timer = setInterval(load, EVERY);
    document.addEventListener("visibilitychange", load);
    return () => {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [checks]);

  if (!usage) return null;
  return (
    <section className="usage" aria-label="Claude usage">
      {usage.fiveHour && <Bar name="5-hour limit" limit={usage.fiveHour} />}
      {usage.week && <Bar name="Weekly limit" limit={usage.week} />}
      {!usage.fiveHour && !usage.week && <p>Usage isn't available right now.</p>}
    </section>
  );
}

function Bar({ name, limit }: { name: string; limit: UsageLimit }) {
  const percent = Math.min(100, Math.max(0, Math.round(limit.percent)));
  const level = percent >= 90 ? "high" : percent >= 75 ? "warn" : "";
  return (
    <div className="limit">
      <div className="limit-text">
        <span>{name}</span>
        <strong>{percent}%</strong>
      </div>
      <div
        className={`meter ${level}`}
        role="meter"
        aria-label={name}
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div style={{ width: `${percent}%` }} />
      </div>
      <small>{resetLabel(limit.resetsAt)}</small>
    </div>
  );
}
