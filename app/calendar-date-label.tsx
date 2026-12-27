"use client";
import { useMemo } from "react";
import { koreanHolidays } from "../lib/korean-holidays";

export function useCalendarHolidays(days: string[]) {
  const firstYear = days[0]?.slice(0, 4);
  const lastYear = days.at(-1)?.slice(0, 4);
  return useMemo(() => new Map([
    ...(firstYear ? koreanHolidays(firstYear) : []),
    ...(lastYear && lastYear !== firstYear ? koreanHolidays(lastYear) : []),
  ]), [firstYear, lastYear]);
}

export function CalendarDateLabel({ day, holiday }: { day: string; holiday?: string }) {
  return (
    <span className="calendar-date">
      <span className="num">{Number(day.slice(-2))}</span>
      {holiday && <span className="calendar-holiday" title={holiday}>{holiday}</span>}
    </span>
  );
}
