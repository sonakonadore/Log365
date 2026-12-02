"use client";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";

const weekdays = ["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"];
type Mode = "month" | "schedule";
const preference = "log365.mobile-calendar-view";

export function CalendarViews({ day, children }: { day: string; children: ReactNode }) {
  const [mode, setMode] = useState<Mode>("schedule");
  const viewport = useRef<HTMLDivElement>(null);
  const lastTap = useRef<{ x: number; y: number; at: number } | null>(null);

  useEffect(() => {
    try {
      if (localStorage.getItem(preference) === "month") setMode("month");
    } catch { /* The switch also works without browser storage. */ }
  }, []);

  useLayoutEffect(() => {
    const area = viewport.current;
    if (!area || mode !== "schedule") return;
    const revealDay = () => {
      if (area.scrollHeight <= area.clientHeight) return;
      const cell = area.querySelector<HTMLElement>('[aria-pressed="true"][data-day]');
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
    setMode(next);
    try { localStorage.setItem(preference, next); } catch { /* Optional preference. */ }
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
