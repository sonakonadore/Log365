"use client";

import { asDate, type Item } from "../lib/diary";
import { DayTasks, newTodo, tasksForDay } from "./todo-day";

const englishDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric" });
const weekdays = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

function shortDate(day: string) {
  return Number(day.slice(5, 7)) + "/" + Number(day.slice(8, 10));
}

export function weekHeading(dates: string[]) {
  const first = englishDate.format(asDate(dates[0]));
  const last = dates[6];
  return dates[0].slice(0, 7) === last.slice(0, 7)
    ? `${first}–${Number(last.slice(-2))}`
    : `${first} – ${englishDate.format(asDate(last))}`;
}

export function WeekPage({ dates, selectedDay, items, onOpenDay, onEdit, onChanged }: {
  dates: string[];
  selectedDay: string;
  items: Item[];
  onOpenDay: (day: string) => void;
  onEdit: (item: Item) => void;
  onChanged: () => Promise<void>;
}) {
  const notes = items.flatMap(({ data }) => data.kind === "note" && dates.includes(data.day) ? [data] : [])
    .sort((a, b) => a.day.localeCompare(b.day));
  const cards = [...dates, dates[0]].map((day, index) => {
    const label = weekdays[index] ?? "overall";
    const overall = label === "overall";
    return { day, label, overall, tasks: tasksForDay(items, day, overall) };
  });
  const rowCount = Math.max(...cards.map(({ tasks }) => tasks.length));

  return (
    <div className="week-page">
      <section aria-labelledby="week-tasks-title">
        <h2 id="week-tasks-title" className="eyebrow" lang="en">TO-DO</h2>
        <ol className="week-tasks">
          {cards.map(({ day, label, overall, tasks }) => (
            <li className="week-task-day glass-panel" key={`${label}-${day}`} aria-labelledby={`week-task-${label}`}>
              <div className="week-task-head">
                <h3 id={`week-task-${label}`}>
                  {overall ? <span lang="en">{label}</span> : (
                    <button type="button" className="plain" aria-current={day === selectedDay ? "date" : undefined}
                      onClick={() => onOpenDay(day)}>
                      <span lang="en">{label}</span>
                      <time dateTime={day}>{shortDate(day)}</time>
                    </button>
                  )}
                </h3>
                <button type="button" className="plain week-task-add" aria-label={`${label} 할 일 추가`}
                  aria-haspopup="dialog" onClick={() => onEdit(newTodo(day, "", overall))}>
                  <span aria-hidden="true">+</span>
                </button>
              </div>
              <DayTasks day={day} items={tasks} ready compact listOnly weekly={overall}
                rowCount={rowCount} onEdit={onEdit} onChanged={onChanged} />
            </li>
          ))}
        </ol>
      </section>
      <section className="week-memos" aria-labelledby="week-memos-title">
        <h2 id="week-memos-title" className="eyebrow" lang="en">MEMO</h2>
        {notes.length === 0 && <p className="muted">이번 주 메모가 없어요.</p>}
        {notes.map(({ day, text }) => (
          <article key={day}>
            <h3><time dateTime={day}>{shortDate(day)} <span lang="en">{weekdays[dates.indexOf(day)]}</span></time></h3>
            <p className="note">{text}</p>
          </article>
        ))}
      </section>
    </div>
  );
}
