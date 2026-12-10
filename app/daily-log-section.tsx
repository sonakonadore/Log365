"use client";

import { ChevronDown } from "lucide-react";
import { useId, useState, type ReactNode } from "react";

export function DailyLogSection({ title, ruled, action, children }: {
  title: string;
  ruled?: boolean;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(true);

  return (
    <section className={ruled ? "ruled" : undefined} aria-labelledby={id + "-title"}>
      <div className="sectionhead">
        <h3 id={id + "-title"} lang="en">
          <button
            type="button"
            className="daily-log-toggle"
            aria-expanded={open}
            aria-controls={id + "-content"}
            onClick={() => setOpen((previous) => !previous)}
          >
            {title}
            <ChevronDown size={14} aria-hidden="true" />
          </button>
        </h3>
        {action}
      </div>
      <div id={id + "-content"} hidden={!open}>{children}</div>
    </section>
  );
}
