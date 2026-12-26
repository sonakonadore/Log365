"use client";
import { Popover } from "@base-ui/react/popover";
import { Check, Triangle, X } from "lucide-react";
import { useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { marks, type Item, type Mark } from "../lib/diary";
import { copyUnfinishedTodos, saveRecord } from "./editor";
import { useMemoAutosave } from "./memo-autosave";

const markLabels: Record<Mark, string> = {
  "": "표시 없음",
  "✓": "완료",
  "△": "부분 완료",
  "×": "미완료",
};
const markIcons = { "✓": Check, "△": Triangle, "×": X };

function TaskMarkSymbol({ value }: { value: Mark }) {
  const Icon = value && markIcons[value];
  return (
    <span aria-hidden="true">
      {Icon && <Icon size={12} strokeWidth={2.25} className={value === "△" ? "task-mark-triangle" : undefined} />}
    </span>
  );
}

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
        <TaskMarkSymbol value={value} />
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
                <TaskMarkSymbol value={mark} />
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

type TaskPlacement = { id: string; day: string; from: number; to: number; height: number };
type TaskDrag = TaskPlacement & {
  pointer: number;
  startY: number;
  listTop: number;
  centers: number[];
  list: HTMLUListElement;
  row: HTMLElement;
  lifted: boolean;
};

function taskRows(list: HTMLElement) {
  return Array.from(list.querySelectorAll<HTMLElement>(":scope > [data-task-id]"));
}

function reorder(items: Item[], id: string, to: number) {
  const from = items.findIndex(item => item.id === id);
  if (from < 0 || to < 0 || to >= items.length || from === to) return items;
  const next = items.slice();
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

function taskShift(index: number, placement: TaskPlacement | null) {
  if (!placement) return 0;
  const { from, to, height } = placement;
  if (from < index && index <= to) return -height;
  if (to <= index && index < from) return height;
  return 0;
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
  const [rollover, setRollover] = useState({ day: "", message: "" });
  const rank = (item: Item) => item.data.kind === "todo" ? item.data.order ?? Number(item.id.split("-")[1]) : 0;
  const tasks = tasksForDay(items, day, weekly).sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id));
  const canRollover = ready && !hidden && !listOnly && !weekly &&
    tasks.every(({ data }) => data.kind === "todo" && data.mark !== "") &&
    tasks.some(({ data }) => data.kind === "todo" && (data.mark === "△" || data.mark === "×"));
  const drag = useRef<TaskDrag | null>(null);
  const [dragPreview, setDragPreview] = useState<TaskPlacement | null>(null);
  const [pendingPlacement, setPendingPlacement] = useState<TaskPlacement | null>(null);
  const settle = useRef<{ list: HTMLUListElement; from: Map<string, number> } | null>(null);
  const placement = dragPreview?.day === day ? dragPreview : null;
  const displayedTasks = pendingPlacement?.day === day
    ? reorder(tasks, pendingPlacement.id, pendingPlacement.to)
    : tasks;

  useLayoutEffect(() => {
    const animation = settle.current;
    settle.current = null;
    if (!animation || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    for (const row of taskRows(animation.list)) {
      const top = animation.from.get(row.dataset.taskId!);
      if (top === undefined) continue;
      const delta = top - row.getBoundingClientRect().top;
      if (Math.abs(delta) < 1) continue;
      row.animate([{ transform: `translateY(${delta}px)` }, { transform: "none" }], {
        duration: 170,
        easing: "cubic-bezier(.2, .75, .25, 1)",
      });
    }
  }, [dragPreview, pendingPlacement]);
  const title = titles[day] ?? "";
  const locked = busy || !ready;
  async function write(action: () => Promise<unknown>, after?: () => void) {
    if (locked) return;
    setBusy(true);
    setFailure({ day, message: "" });
    setRollover({ day, message: "" });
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
  async function move(id: string, to: number) {
    if (locked) return;
    const reordered = reorder(tasks, id, to);
    if (reordered === tasks) return;
    const item = reordered[to];
    if (item.data.kind !== "todo") return;
    const left = to > 0 ? rank(reordered[to - 1]) : undefined;
    const right = to + 1 < reordered.length ? rank(reordered[to + 1]) : undefined;
    const order = left === undefined ? right! - 1 : right === undefined ? left + 1 : left + (right - left) / 2;
    if ((left !== undefined && order <= left) || (right !== undefined && order >= right)) {
      await write(async () => {
        const start = Math.min(Date.now(), ...reordered.map(rank)) - reordered.length;
        for (const [index, entry] of reordered.entries()) {
          if (entry.data.kind === "todo") await saveRecord(entry, { ...entry.data, order: start + index });
        }
      });
    } else {
      const data = { ...item.data, order };
      await write(() => saveRecord(item, data));
    }
  }

  function beginDrag(event: PointerEvent<HTMLButtonElement>, id: string) {
    if (locked || drag.current || event.button !== 0 || !event.isPrimary) return;
    const grip = event.currentTarget;
    const list = grip.closest("ul");
    if (!list) return;
    const rows = taskRows(list);
    const from = rows.findIndex(row => row.dataset.taskId === id);
    if (from < 0 || rows.length < 2) return;
    for (const row of rows) row.getAnimations().forEach(animation => animation.cancel());
    const listTop = list.getBoundingClientRect().top;
    const bounds = rows.map(row => row.getBoundingClientRect());
    drag.current = {
      id, day, from, to: from, height: bounds[from].height,
      pointer: event.pointerId, startY: event.clientY, listTop, list,
      row: rows[from], lifted: false,
      centers: bounds.map(rect => rect.top + rect.height / 2 - listTop),
    };
    grip.setPointerCapture(event.pointerId);
  }

  function trackDrag(event: PointerEvent<HTMLButtonElement>) {
    const active = drag.current;
    if (!active || active.pointer !== event.pointerId || active.day !== day) return;
    const delta = event.clientY - active.startY + active.listTop - active.list.getBoundingClientRect().top;
    if (!active.lifted && Math.abs(delta) < 5) return;
    const center = active.centers[active.from] + delta;
    let to = active.from;
    for (const [index, midpoint] of active.centers.entries()) {
      if (index < active.from && center <= midpoint) {
        to = index;
        break;
      }
      if (index > active.from && center >= midpoint) to = index;
    }
    active.row.style.setProperty("--task-lift", `${delta}px`);
    if (!active.lifted || to !== active.to) {
      active.lifted = true;
      active.to = to;
      setDragPreview({ id: active.id, day: active.day, from: active.from, to, height: active.height });
    }
  }

  function stopDrag(pointer?: number) {
    const active = drag.current;
    if (!active || (pointer !== undefined && pointer !== active.pointer)) return;
    drag.current = null;
    if (active.lifted) {
      settle.current = {
        list: active.list,
        from: new Map(taskRows(active.list).map(row => [row.dataset.taskId!, row.getBoundingClientRect().top])),
      };
      active.row.style.removeProperty("--task-lift");
      setDragPreview(null);
    }
    return active;
  }

  async function finishDrag(event: PointerEvent<HTMLButtonElement>) {
    const active = stopDrag(event.pointerId);
    if (!active?.lifted || active.day !== day || active.from === active.to) return;
    const bounds = active.list.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) return;
    setPendingPlacement(active);
    try {
      await move(active.id, active.to);
    } finally {
      setPendingPlacement(null);
    }
  }
  return (
    <>
      <ul className="task-list" data-reordering={!!placement || undefined}>
        {!hidden && displayedTasks.map((item, index) => {
          const task = item.data;
          if (task.kind !== "todo") return null;
          return (
            <li key={item.id} data-task-id={item.id} data-dragging={placement?.id === item.id || undefined}
              style={placement ? { "--task-shift": `${taskShift(index, placement)}px` } as CSSProperties : undefined}>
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
              <button type="button" className="task-grip" disabled={locked || tasks.length < 2}
                aria-label={task.title + " 순서 이동 (위/아래 화살표 또는 드래그)"}
                onPointerDown={event => beginDrag(event, item.id)}
                onPointerMove={trackDrag}
                onPointerUp={event => void finishDrag(event)}
                onPointerCancel={event => stopDrag(event.pointerId)}
                onLostPointerCapture={event => stopDrag(event.pointerId)}
                onKeyDown={event => {
                  if (event.key === "Escape" && drag.current) {
                    event.preventDefault();
                    event.stopPropagation();
                    stopDrag();
                    return;
                  }
                  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                  event.preventDefault();
                  event.stopPropagation();
                  const index = tasks.findIndex(task => task.id === item.id);
                  void move(item.id, index + (event.key === "ArrowUp" ? -1 : 1));
                }}
              ><span aria-hidden="true">⠿</span></button>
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
          {canRollover && (
            <button type="button" disabled={locked} onClick={() => void write(async () => {
              const { copied } = await copyUnfinishedTodos(day);
              setRollover({
                day,
                message: copied ? `할 일 ${copied}개를 다음 날에 복사했어요.` : "새로 복사할 할 일이 없어요.",
              });
            })}>내일하기</button>
          )}
        </form>
      )}
      {!listOnly && (
        <div className="muted" role="status">
          {rollover.day === day && rollover.message && (
            <small>{rollover.message}</small>
          )}
        </div>
      )}
      {listOnly && !compact && ready && tasks.length === 0 && <p className="muted" lang="en">(none)</p>}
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
