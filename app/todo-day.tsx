"use client";
import { Popover } from "@base-ui/react/popover";
import { useState } from "react";
import { marks, type Item, type Mark } from "../lib/diary";
import { saveRecord } from "./editor";
import { useMemoAutosave } from "./memo-autosave";

const markLabels: Record<Mark, string> = {
  "": "표시 없음",
  "✓": "완료",
  "△": "부분 완료",
  "×": "미완료",
};

function TaskMark({ title, value, locked, compact, onChange }: {
  title: string;
  value: Mark;
  locked: boolean;
  compact: boolean;
  onChange: (mark: Mark) => void;
}) {
  return (
    <Popover.Root>
      <Popover.Trigger
        className="task-mark task-mark-trigger"
        data-marked={value ? "" : undefined}
        aria-label={`${title} 상태: ${markLabels[value]}`}
        disabled={locked}
      >
        <span aria-hidden="true">{value}</span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner
          className="task-mark-positioner"
          side="bottom"
          align="start"
          sideOffset={({ anchor }) => -anchor.height}
          collisionAvoidance={{ side: "none", align: compact ? "shift" : "none" }}
        >
          <Popover.Popup className="task-mark-options" aria-label={`${title} 상태 선택`}>
            {marks.slice(1).map((mark) => (
              <Popover.Close
                key={mark}
                className="task-mark"
                aria-label={markLabels[mark]}
                aria-pressed={value === mark}
                disabled={locked}
                onClick={() => onChange(value === mark ? "" : mark)}
              >
                <span aria-hidden="true">{mark}</span>
              </Popover.Close>
            ))}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

type DayTasksProps = {
  day: string;
  items: Item[];
  ready: boolean;
  hidden?: boolean;
  onEdit: (item: Item) => void;
  onChanged: () => Promise<void>;
};

export function newTodo(day: string, title = "", weekly = false): Item {
  return {
    id: "todo-" + Date.now() + "-" + crypto.randomUUID(),
    version: 0,
    data: {
      kind: "todo",
      day,
      title,
      mark: "",
      ...(weekly ? { weekly: true } : {}),
    },
  };
}

export function tasksForDay(items: Item[], day: string, weekly = false) {
  return items.filter(({ data }) =>
    data.kind === "todo" && data.day === day && Boolean(data.weekly) === weekly);
}

export function DayTasks({
  day,
  items,
  ready,
  hidden = false,
  onEdit,
  onChanged,
  listOnly = false,
  weekly = false,
  compact = false,
  rowCount = 0,
}: DayTasksProps & { listOnly?: boolean; weekly?: boolean; compact?: boolean; rowCount?: number }) {
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState({ day: "", message: "" });
  const tasks = tasksForDay(items, day, weekly).sort((a, b) => a.id.localeCompare(b.id));
  const title = titles[day] ?? "";
  const locked = busy || !ready;
  async function write(action: () => Promise<unknown>, after?: () => void) {
    if (locked) return;
    setBusy(true);
    setFailure({ day, message: "" });
    try {
      await action();
      after?.();
    } catch (e) {
      setFailure({
        day,
        message: e instanceof Error ? e.message : "저장하지 못했습니다.",
      });
    } finally {
      await onChanged();
      setBusy(false);
    }
  }
  return (
    <>
      <ul className="task-list">
        {!hidden && tasks.map((item) => {
          const task = item.data;
          if (task.kind !== "todo") return null;
          return (
            <li key={item.id}>
              <TaskMark
                title={task.title}
                value={task.mark}
                locked={locked}
                compact={compact}
                onChange={(mark) => void write(() => saveRecord(item, { ...task, mark }))}
              />
              <button className="task-title" disabled={locked} onClick={() => onEdit(item)}>
                {task.title}
              </button>
            </li>
          );
        })}
        {Array.from({ length: Math.max(0, rowCount - tasks.length) }, (_, index) => (
          <li key={index} aria-hidden="true" />
        ))}
      </ul>
      {!listOnly && (
        <form
          className="task-entry"
          onSubmit={(e) => {
            e.preventDefault();
            if (!title.trim()) return;
            const item = newTodo(day, title.trim());
            void write(
              () => saveRecord(item, item.data),
              () => setTitles((prev) => ({ ...prev, [day]: "" })),
            );
          }}
        >
          <input
            aria-label="새 할 일"
            required
            maxLength={160}
            value={title}
            disabled={!ready}
            readOnly={busy}
            onChange={(e) => setTitles({ ...titles, [day]: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter" && e.nativeEvent.isComposing)
                e.preventDefault();
            }}
          />
          <button disabled={locked || !title.trim()}>추가</button>
        </form>
      )}
      {listOnly && !compact && ready && tasks.length === 0 && <p className="muted">할 일이 없어요.</p>}
      {failure.day === day && failure.message && <p role="alert">{failure.message}</p>}
    </>
  );
}

export function TodoDay({
  day,
  items,
  ready,
  hidden,
  onEdit,
  onChanged,
  onMemoSaved,
}: DayTasksProps & { onMemoSaved: Parameters<typeof useMemoAutosave>[3] }) {
  const note = items.find((r) => r.id === "note-" + day);
  const savedText = note?.data.kind === "note" ? note.data.text : "";
  const memo = useMemoAutosave(day, savedText, note?.version ?? 0, onMemoSaved);
  return (
    <section hidden={hidden} aria-label="날짜별 할 일과 메모">
      <div className="todo-page">
        <section>
          <h2 lang="en">to-do</h2>
          <DayTasks day={day} items={items} ready={ready} hidden={hidden} onEdit={onEdit} onChanged={onChanged} />
        </section>
        <div>
          <h2>
            <label htmlFor="daily-memo" lang="en">
              memo
            </label>
          </h2>
          <textarea
            id="daily-memo"
            rows={8}
            maxLength={6000}
            disabled={!ready}
            value={memo.text}
            onChange={(e) => memo.change(e.currentTarget.value)}
            onCompositionStart={memo.beginComposition}
            onCompositionEnd={(e) => memo.endComposition(e.currentTarget.value)}
            onBlur={memo.flush}
            onKeyDown={(e) => {
              if (
                !e.nativeEvent.isComposing &&
                (e.metaKey || e.ctrlKey) &&
                e.key === "Enter"
              ) {
                e.preventDefault();
                memo.flush();
              }
            }}
          />
          <div className="memo-actions">
            {memo.error ? <small role="alert">{memo.error}</small> : (
              <small className="muted" role="status">{memo.pending ? "저장 중…" : savedText ? "자동 저장됨" : "자동 저장"}</small>
            )}
            {memo.retry && <button type="button" onClick={memo.retry}>다시 시도</button>}
          </div>
        </div>
      </div>
    </section>
  );
}
