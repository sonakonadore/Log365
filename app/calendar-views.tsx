"use client";
import { useLayoutEffect, useRef, useSyncExternalStore, type ReactNode } from "react";

const weekdays = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
type Mode = "month" | "schedule";
const preference = "log365.mobile-calendar-view";
const defaultMode = "schedule";
const listeners = new Set<() => void>();
let unsavedMode: Mode | null = null;

function readMode(): Mode {
  if (unsavedMode) return unsavedMode;
  try {
    return localStorage.getItem(preference) === "month" ? "month" : defaultMode;
  } catch {
    return defaultMode;
  }
}

function subscribeMode(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function saveMode(next: Mode) {
  try {
    localStorage.setItem(preference, next);
    unsavedMode = null;
  } catch {
    unsavedMode = next;
  }
  for (const listener of listeners) listener();
}

export function CalendarViews({ day, children }: { day: string; children: ReactNode }) {
  const mode = useSyncExternalStore(subscribeMode, readMode, () => defaultMode);
  const viewport = useRef<HTMLDivElement>(null);
  const lastTap = useRef<{ x: number; y: number; at: number } | null>(null);

  useLayoutEffect(() => {
    const area = viewport.current;
    if (!area || mode !== "schedule") return;
    const revealDay = () => {
      if (area.scrollHeight <= area.clientHeight) return;
      const cell = area.querySelector<HTMLElement>('.calendar-cell[data-selected="true"]');
      if (!cell) return;
      const bounds = area.getBoundingClientRect();
      const row = cell.getBoundingClientRect();
      if (row.top < bounds.top || row.height >= area.clientHeight) area.scrollTop += row.top - bounds.top;
      else if (row.bottom > bounds.bottom) area.scrollTop += row.bottom - bounds.bottom;
    };
    revealDay();
    const resize = new ResizeObserver(revealDay);
    resize.observe(area);
    return () => resize.disconnect();
  }, [day, mode]);

  function choose(next: Mode) {
    lastTap.current = null;
    saveMode(next);
  }

  return (
    <div className="calendar-views" data-mode={mode}>
      <div className="view-toolbar" onClick={event => {
        if (event.target !== event.currentTarget) return;
        const { clientX: x, clientY: y } = event;
        const at = performance.now();
        const last = lastTap.current;
        if (last && at - last.at <= 400 && Math.hypot(x - last.x, y - last.y) < 24) {
          choose(mode === "month" ? "schedule" : "month");
        } else lastTap.current = { x, y, at };
      }}>
        <div role="group" aria-label="달력 보기" className="view-switch">
          <button type="button" aria-pressed={mode === "month"} onClick={() => choose("month")}>월간</button>
          <button type="button" aria-pressed={mode === "schedule"} onClick={() => choose("schedule")}>일정</button>
        </div>
      </div>
      <div className="week" lang="en">{weekdays.map(w => <span key={w}>{w}</span>)}</div>
      <div className="week-viewport" ref={viewport}>{children}</div>
    </div>
  );
}
