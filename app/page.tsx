"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { PanelRightClose, PanelRightOpen, Settings } from "lucide-react";
import { calendarApi, GoogleContext, GoogleEditor, GoogleWelcome, useGoogleCalendar, type GoogleDraft } from "./google-calendar";
import { displayEvent, eventAccent, googleFilterColor, connectionMessages, type ConnectionResult, type DisplayEvent, type GoogleEvent } from "../lib/google/events";
import { Editor, saveRecord } from "./editor";
import { CalendarViews } from "./calendar-views";
import { MonthGrid } from "./month-grid";
import { DayTasks, TodoDay } from "./todo-day";
import { DailyLogSection } from "./daily-log-section";
import { SharePage } from "./share-page";
import { FriendRequestNotice, useFriendRequests } from "./friend-request-notice";
import { WeekPage, weekHeading } from "./week-page";
import {
  asDate,
  validDay,
  calendarDays,
  eventLabel,
  englishDayHeading,
  daysApart,
  movedEvent,
  occurrenceInRange,
  shift,
  weekDays,
  defaults,
  defaultTheme,
  isTheme,
  keyDate,
  marks,
  palette,
  paletteOrder,
  canonicalColor,
  type Entry,
  type Item,
  type Theme,
} from "../lib/diary";
const themeCacheKey = "log365.appearance";
const dayOffsets: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};
const tabs = [
  { view: "calendar", label: "calendar", key: "1" },
  { view: "goals", label: "goals", key: "2" },
  { view: "todo", label: "to-do", key: "3" },
  { view: "friends", label: "friends", key: "4" },
] as const;
const weekday = (d: Date) => d.toLocaleDateString("ko-KR", { weekday: "long" });
type EventEntry = Extract<Entry, { kind: "event" }>;
function monthShift(day: string, amount: number, fromMonth = day.slice(0, 7)) {
  const d = asDate(fromMonth + "-01"),
    target = new Date(d.getFullYear(), d.getMonth() + amount, 1, 12);
  target.setDate(
    Math.min(
      Number(day.slice(-2)),
      new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate(),
    ),
  );
  return keyDate(target);
}
const dailyGlyphs = "0123456789/일월화수목금토";
const dailyGlyphWidths = [
  0.649, 0.524, 0.602, 0.571, 0.618, 0.571, 0.602, 0.539, 0.602, 0.602, 0.399,
  1.008, 1.008, 1.008, 1.008, 1.008, 1.008, 1.008,
];
const dailyDateArt = "/daily-dates/compact.webp";

function DailyDate({ date }: { date: Date }) {
  const [ready, setReady] = useState(false);
  const weekdayShort = weekday(date).slice(0, 1);
  const shortDate = (date.getMonth() + 1) + "/" + date.getDate();
  return (
    <h2 className="dayhead">
      <time dateTime={keyDate(date)}>
        <span className={ready ? "dayhead-label" : undefined}>{shortDate} {weekdayShort}</span>
        <img hidden alt="" src={dailyDateArt} onLoad={() => setReady(true)} />
        {ready && (
          <span className="dayhead-art" aria-hidden="true">
            {[...shortDate, " ", weekdayShort].map((glyph, i) => {
              if (glyph === " ") return <span key={i} className="dayhead-space" />;
              const index = dailyGlyphs.indexOf(glyph);
              return (
                <span key={i} className="dayhead-glyph" style={{
                  width: dailyGlyphWidths[index] + "em",
                  maskPosition: (-1.25 * index) + "em 0",
                  WebkitMaskPosition: (-1.25 * index) + "em 0",
                }} />
              );
            })}
          </span>
        )}
      </time>
    </h2>
  );
}

function Help({ close }: { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-labelledby="help-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="sectionhead">
        <h2 id="help-title">키보드로 기록하기</h2>
        <button onClick={close} aria-label="닫기">
          ×
        </button>
      </div>
      <dl>
        {[
          ["1 / 2 / 3 / 4", "calendar / goals / to-do / friends로 이동"],
          ["← → / ↑ ↓", "선택한 날짜에서 하루 / 일주일 이동"],
          ["Page Up / Down", "달력에서 이전 달 / 다음 달"],
          ["Enter · C", "선택한 날짜에 일정 추가"],
          ["Enter", "일정이나 목표 평가 저장"],
          ["Space", "Agenda로 이동 · 빈 날은 Journal 쓰기"],
          ["Backspace", "선택한 일정의 삭제 확인 열기"],
          ["T", "오늘로 이동"],
          ["⌘ / Ctrl + Enter", "편집 내용 저장"],
          ["Esc", "창 닫기"],
          ["?", "단축키 보기"],
        ].map(([k, v]) => (
          <div key={k}>
            <dt>
              <kbd>{k}</kbd>
            </dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </dialog>
  );
}
type Goal = Extract<Entry, { kind: "goal" }>;

function GoalScore({ goals, weights }: { goals: Goal[]; weights: number[] }) {
  const rated = goals.filter((g) => g.mark);
  if (!rated.length) return null;
  const earned = rated.reduce(
    (sum, g) => sum + weights[marks.indexOf(g.mark) - 1],
    0,
  );
  const possible = rated.length * Math.max(...weights);
  return (
    <output className="goal-score" aria-label="평가한 목표 점수">
      {earned}/{possible}
    </output>
  );
}

function GoalList({
  goals,
  ready,
  onEdit,
  cards = false,
}: {
  goals: Goal[];
  ready: boolean;
  onEdit: (goal: Goal) => void;
  cards?: boolean;
}) {
  return (
    <ol className={cards ? "goal-list goal-cards" : "goal-list"}>
      {goals.map((g) => (
        <li key={g.slot} className={cards ? "glass-panel" : undefined}>
          <button
            disabled={!ready}
            aria-label={g.title ? undefined : g.slot + 1 + "번째 목표 입력"}
            onClick={() => onEdit(g)}
          >
            <span className="slot">{String(g.slot + 1).padStart(2, "0")}</span>
            <span>{g.title}</span>
            <b aria-label={g.mark || "미평가"}>{g.mark || "·"}</b>
          </button>
        </li>
      ))}
    </ol>
  );
}

function Wordmark() {
  return (
    <span className="wordmark">
      log<span className="wordmark-numerals"><span>3</span><span>6</span><span>5</span></span>
    </span>
  );
}

export default function Home() {
  const [googleDraft, setGoogleDraft] = useState<GoogleDraft | null>(null);
  const [googleReturn, setGoogleReturn] = useState<ConnectionResult | null>(null);
  const [savedTheme, setSavedTheme] = useState<Theme | null>(null);
  const [previewTheme, setPreviewTheme] = useState<Theme | null>(null);
  const [todoMode, setTodoMode] = useState<"day" | "week">("day");
  const [monthGoalsOpen, setMonthGoalsOpen] = useState(false);
  const [dailyPanelOpen, setDailyPanelOpen] = useState(true);
  const [eventMove, setEventMove] = useState<DisplayEvent | null>(null);
  const [calendarMonth, setCalendarMonth] = useState("");
  const [linkedDiaryGroup, setLinkedDiaryGroup] = useState("");
  const [day, setDay] = useState(""),
    [view, setView] = useState<(typeof tabs)[number]["view"]>("calendar");
  const [scope, setScope] = useState<"month" | "overview" | "year">("month"),
    [items, setItems] = useState<Item[]>([]),
    [loaded, setLoaded] = useState("");
  const [status, setStatus] = useState("불러오는 중…"),
    [auth, setAuth] = useState(false),
    [editor, setEditor] = useState<Item | null>(null);
  const [help, setHelp] = useState(false),
    [filter, setFilter] = useState<number[]>([]),
    [deleteStart, setDeleteStart] = useState(false);
  const month = view === "calendar" ? calendarMonth : day.slice(0, 7),
    year = month.slice(0, 4),
    period = scope === "year" ? year : month;
  const overview = view === "goals" && scope === "overview";
  const weekly = view === "todo" && todoMode === "week";
  const week = day && weekly ? weekDays(day) : [];
  const query = !day ? "" : weekly ? "week=" + week[0]
    : overview ? "goalYear=" + year : "month=" + month;
  const ticket = useRef(0),
    activeQuery = useRef(query),
    focusDate = useRef(false);
  activeQuery.current = query;
  useLayoutEffect(() => {
    let theme = previewTheme ?? savedTheme;
    try {
      if (savedTheme) localStorage.setItem(themeCacheKey, savedTheme);
      else if (!theme) {
        const cached = localStorage.getItem(themeCacheKey);
        if (isTheme(cached)) theme = cached;
      }
    } catch {
      // The current theme still works when browser storage is unavailable.
    }
    document.documentElement.dataset.theme = theme ?? defaultTheme;
  }, [savedTheme, previewTheme]);
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    const returned = params.get("google");
    if (returned && Object.hasOwn(connectionMessages, returned)) {
      setGoogleReturn(returned as ConnectionResult);
      const clean = new URL(location.href);
      clean.searchParams.delete("google");
      history.replaceState(history.state, "", clean);
    }
    const requested = params.get("view");
    const requestedView = tabs.find(tab => tab.view === (requested === "share" ? "friends" : requested));
    if (requestedView) setView(requestedView.view);
    const group = params.get("group");
    if (requestedView?.view === "friends" && params.get("diary") === "1" && group &&
        /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(group)) setLinkedDiaryGroup(group);
    if (requested === "todo" && params.get("mode") === "week") setTodoMode("week");
    const requestedDay = params.get("day");
    const initial = validDay(requestedDay) ? requestedDay : keyDate(new Date());
    setCalendarMonth(initial.slice(0, 7));
    setDay(initial);
  }, []);
  const refresh = useCallback(async () => {
    if (!query) return;
    const serial = ++ticket.current;
    try {
      const res = await fetch("/api/diary?" + query, {
        cache: "no-store",
      });
      if (activeQuery.current !== query || serial !== ticket.current) return;
      if (res.status === 401) {
        setAuth(true);
        setItems([]);
        setLoaded("");
        setStatus("로그인이 필요합니다");
        return;
      }
      if (!res.ok) throw new Error();
      const records: Item[] = await res.json();
      if (activeQuery.current !== query || serial !== ticket.current) return;
      setAuth(false);
      const prefs = records.find((row) => row.id === "settings")?.data;
      setSavedTheme(
        prefs?.kind === "settings" && isTheme(prefs.theme) ? prefs.theme : defaultTheme,
      );
      setItems(records);
      setLoaded(query);
      setStatus("동기화됨");
    } catch {
      if (activeQuery.current === query && serial === ticket.current)
        setStatus("연결 실패 · 다시 시도");
    }
  }, [query]);
  useEffect(() => {
    setStatus("불러오는 중…");
    void refresh();
    const sync = () => {
      if (!document.hidden) void refresh();
    };
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    const timer = setInterval(sync, 15000);
    return () => {
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
      clearInterval(timer);
    };
  }, [refresh]);
  useEffect(() => {
    if (focusDate.current) {
      document
        .querySelector<HTMLButtonElement>('[data-day="' + day + '"]')
        ?.focus();
      focusDate.current = false;
    }
  }, [day, view]);
  const ready = !!query && loaded === query;
  const showFriendRequests = view !== "friends";
  const friendRequests = useFriendRequests(!auth && !!loaded, showFriendRequests);
  const notices = showFriendRequests ? friendRequests.notices : [];
  const requestCount = showFriendRequests && !notices.length ? friendRequests.requests.length : 0;
  function openFriendRequests() {
    friendRequests.dismiss();
    setView("friends");
  }
  function recordSaved(item: Pick<Item, "id" | "version">, data: Entry | null, version: number) {
    setItems(current => {
      const existing = current.find(record => record.id === item.id);
      if (existing && existing.version > (data ? version : item.version)) return current;
      const remaining = current.filter(record => record.id !== item.id);
      return data ? [...remaining, { id: item.id, data, version }] : remaining;
    });
    void refresh();
  }
  const google = useGoogleCalendar(month, ready && !auth);
  async function moveCalendarEvent(item: DisplayEvent, from: string, to: string) {
    if (eventMove) return;
    const { calendarId, generation } = google.state;
    const event = item.google;
    if (event && (event.calendarId !== calendarId || !generation))
      throw new Error("연결된 캘린더가 바뀌었어요. 다시 시도해 주세요.");
    const days = daysApart(from, to);
    const draft = event && { ...event, day: shift(event.day, days), endDay: shift(event.endDay, days) };
    const changed = draft ? displayEvent(draft) : {
      ...item,
      data: movedEvent(item.data, from, to, occurrenceInRange(item.data, from, from)?.day),
    };
    setEventMove(changed);
    selectDay(to);
    try {
      if (draft) {
        const saved = await calendarApi<GoogleEvent>("", {
          op: "update",
          calendarId,
          generation,
          eventId: draft.eventId,
          etag: draft.etag,
          draft,
        });
        if (activeQuery.current === query) {
          google.replaceEvent(saved, generation);
          void google.refresh();
        }
      } else {
        const { version } = await saveRecord(item, changed.data);
        if (activeQuery.current === query) recordSaved(item, changed.data, version);
      }
    } catch (error) {
      if (activeQuery.current === query) {
        setDay((current) => current === to ? day : current);
        if (draft) void google.refresh();
        else void refresh();
      }
      throw error;
    } finally {
      setEventMove(null);
    }
  }
  function openGoogle(start: string, end: string, event?: GoogleEvent, deleting = false) {
    const {calendarId, generation} = google.state;
    if (!calendarId || !generation) return;
    setGoogleDraft({calendarId,generation,day:start,last:end,event,deleting});
  }
  function openEvent(item: DisplayEvent, deleting = false) {
    if (eventMove?.id === item.id) return;
    if (item.google) openGoogle(item.google.day,item.google.endDay,item.google,deleting);
    else edit(item.id,item.data,deleting);
  }
  const rows = ready ? items : [];
  function find(id: string) {
    return rows.find((r) => r.id === id);
  }
  const prefs = find("settings")?.data,
    settings = prefs?.kind === "settings" ? prefs : defaults;
  function edit(id: string, data: Entry, remove = false) {
    if (!ready) return;
    setDeleteStart(remove);
    setEditor(find(id) ?? { id, version: 0, data });
  }
  function add() {
    if (!google.readyToCreate) return;
    if (google.state.calendarId) return openGoogle(day, day);
    if (ready)
      edit("event-" + crypto.randomUUID(), {
        kind: "event",
        day,
        time: "",
        title: "",
        color: filter[0] ?? 0,
      });
  }
  const cells = calendarMonth ? calendarDays(calendarMonth) : [];
  function selectDay(s: string, focus = false) {
    if (!cells.includes(s)) setCalendarMonth(s.slice(0, 7));
    go(s, focus);
  }
  function jumpTo(s: string, focus = false) {
    setCalendarMonth(s.slice(0, 7));
    go(s, focus);
  }
  function turnCalendar(amount: number, focus = false) {
    jumpTo(monthShift(day, amount, calendarMonth), focus);
  }
  function go(s: string, focus = false) {
    if (s === day && focus) {
      document.querySelector<HTMLButtonElement>('[data-day="' + s + '"]')?.focus();
      return;
    }
    focusDate.current = focus;
    setDay(s);
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      const target = e.target;
      if (
        !(target instanceof HTMLElement) ||
        e.defaultPrevented ||
        document.querySelector("dialog[open]") ||
        editor ||
        help ||
        e.isComposing ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        target.isContentEditable ||
        target.closest("input,textarea,select")
      )
        return;
      const tab = tabs.find((tab) => tab.key === e.key);
      if (tab && !e.shiftKey) {
        e.preventDefault();
        setView(tab.view);
        document
          .querySelector<HTMLButtonElement>(
            `nav button[aria-keyshortcuts="${tab.key}"]`,
          )
          ?.focus({ preventScroll: true });
        return;
      }
      if (e.key === "?") {
        e.preventDefault();
        setHelp(true);
        return;
      }
      if (!day) return;
      if (e.key.toLowerCase() === "t") {
        e.preventDefault();
        jumpTo(keyDate(new Date()), true);
        return;
      }
      if ((view === "calendar" || view === "goals") && e.key.toLowerCase() === "c") {
        e.preventDefault();
        add();
        return;
      }
      if (view === "calendar" && Object.hasOwn(dayOffsets, e.key) && !e.shiftKey) {
        e.preventDefault();
        selectDay(shift(target.dataset.day || day, dayOffsets[e.key]), true);
        return;
      }
      if (target.dataset.day) {
        if (e.key === "PageUp" || e.key === "PageDown") {
          e.preventDefault();
          turnCalendar(e.key === "PageUp" ? -1 : 1, true);
        } else if (e.key === "Enter" && !e.repeat) {
          e.preventDefault();
          add();
        } else if (e.key === " ") {
          e.preventDefault();
          const panel = document.getElementById("calendar-daily-log");
          if (panel && !panel.getClientRects().length) {
            flushSync(() => setDailyPanelOpen(true));
          }
          (
            panel?.querySelector<HTMLButtonElement>(".agenda button") ??
            panel?.querySelector<HTMLButtonElement>(".ruled button")
          )?.focus();
        }
      }
      if (
        (e.key === "Backspace" || e.key === "Delete") &&
        target.dataset.event
      ) {
        e.preventDefault();
        const external = google.items.find(item => item.id === target.dataset.event);
        if (external) return openEvent(external, true);
        const row = find(target.dataset.event);
        if (row) edit(row.id, row.data, true);
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  if (!day)
    return (
      <main className="loading">
        <Wordmark />
        <a className="privacy-link" href="/privacy">개인정보처리방침</a>
      </main>
    );
  const date = asDate(day),
    today = keyDate(new Date());
  const headingDate = view === "calendar" ? asDate(month + "-01") : date;
  const returnParams = new URLSearchParams({ day, view });
  if (weekly) returnParams.set("mode", "week");
  if (view === "friends" && linkedDiaryGroup) {
    returnParams.set("group", linkedDiaryGroup);
    returnParams.set("diary", "1");
  }
  const signInHref = "/signin-with-chatgpt?" + new URLSearchParams({ return_to: "/?" + returnParams });
  const localEvents = rows.filter((r): r is Item & { data: EventEntry } => r.data.kind === "event");
  const events: DisplayEvent[] = [...localEvents, ...google.items]
    .map(item => eventMove?.id === item.id ? eventMove : item)
    .filter(r => !filter.length || filter.includes(canonicalColor(r.data.color)))
    .sort(
      (a, b) =>
        a.data.time.localeCompare(b.data.time) ||
        a.data.title.localeCompare(b.data.title, "ko"),
    );
  const daily = events.filter(r => occurrenceInRange(r.data, day, day));
  const note = find("note-" + day)?.data;
  function goalSlots(period: string) {
    return Array.from({ length: period.length === 4 ? 12 : 7 }, (_, slot) => {
      const data = find("goal-" + period + "-" + slot)?.data;
      return data?.kind === "goal"
        ? data
        : { kind: "goal" as const, period, slot, title: "", mark: "" as const };
    });
  }
  function openGoal(goal: Extract<Entry, { kind: "goal" }>) {
    edit("goal-" + goal.period + "-" + goal.slot, goal);
  }
  const slots = goalSlots(view === "calendar" ? month : period);
  function turn(amount: number) {
    if (view === "calendar") return turnCalendar(amount);
    if (view === "todo") {
      jumpTo(shift(day, amount * (weekly ? 7 : 1)));
      return;
    }
    jumpTo(
      monthShift(
        day,
        view === "goals" && scope !== "month" ? 12 * amount : amount,
      ),
    );
  }
  return (
    <GoogleContext.Provider value={google}>
      <header className="top glass-panel">
        <a
          className="brand"
          href={"/?" + new URLSearchParams({ view: "calendar", day })}
          aria-label="Log365 캘린더"
          onClick={(event) => {
            if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            setView("calendar");
          }}
        >
          <Wordmark />
        </a>
        <nav aria-label="다이어리">
          {tabs.map((tab) => (
            <button
              key={tab.view}
              className={view === tab.view ? "active" : ""}
              aria-current={view === tab.view ? "page" : undefined}
              aria-keyshortcuts={tab.key}
              aria-label={tab.view === "friends" && requestCount ? `friends, 받은 친구 요청 ${requestCount}건` : undefined}
              onClick={() => tab.view === "friends" ? openFriendRequests() : setView(tab.view)}
            >
              {tab.label}
              {tab.view === "friends" && requestCount > 0 &&
                <span className="friend-request-count" aria-hidden="true">{requestCount}</span>}
            </button>
          ))}
        </nav>
        <div className="tools">
          <button onClick={() => setHelp(true)} aria-label="키보드 단축키">
            ?
          </button>
          <button
            type="button"
            className="settings-button"
            lang="en"
            aria-label="setting"
            title="setting"
            aria-haspopup="dialog"
            disabled={!ready && !auth}
            onClick={() => {
              if (!auth) return edit("settings", settings);
              const theme = document.documentElement.dataset.theme;
              setDeleteStart(false);
              setEditor({
                id: "settings",
                version: 0,
                data: { ...defaults, theme: isTheme(theme) ? theme : defaultTheme },
              });
            }}
          >
            <Settings aria-hidden="true" size={19} strokeWidth={1.65} />
          </button>
        </div>
        <FriendRequestNotice notices={notices} onOpen={openFriendRequests} onDismiss={friendRequests.dismiss} />
      </header>
      <main>
        <div className={view === "friends" ? "mast share-mast" : weekly ? "mast week-mast" : "mast"}>
          <div>
            <p className="eyebrow">
              {view === "todo"
                ? (weekly ? "WEEKLY LOG" : weekday(date))
                : view === "calendar"
                  ? "MONTHLY PLANNER"
                  : view === "friends" ? "FRIENDS" : "GOAL JOURNAL"}{" "}
              <span>/</span> {year}
            </p>
            <h1>
              {view === "todo"
                ? (weekly ? weekHeading(week) : englishDayHeading(date))
                : view === "goals" && scope !== "month"
                  ? year
                  : headingDate.toLocaleDateString("en-US", { month: "long" })}
              <em>.</em>
            </h1>
          </div>
          <div className="navigate">
            <button
              className="period-arrow"
              aria-label={weekly ? "이전 주" : view === "todo" ? "이전 날" : "이전 기간"}
              onClick={() => turn(-1)}
            >
              <svg
                aria-hidden="true"
                width="7"
                height="10"
                viewBox="0 0 7 10"
                fill="currentColor"
              >
                <path d="M4.4 0H7L2.6 5 7 10H4.4L0 5Z" />
              </svg>
            </button>
            <button
              className="period-arrow"
              aria-label={weekly ? "다음 주" : view === "todo" ? "다음 날" : "다음 기간"}
              onClick={() => turn(1)}
            >
              <svg
                aria-hidden="true"
                width="7"
                height="10"
                viewBox="0 0 7 10"
                fill="currentColor"
              >
                <path d="M2.6 0H0L4.4 5 0 10H2.6L7 5Z" />
              </svg>
            </button>
            <button className="plain today-link" onClick={() => jumpTo(today)}>
              오늘
            </button>
          </div>
        </div>
        {googleReturn && <div className="notice" role="status">
          {connectionMessages[googleReturn]}
          <button className="plain" onClick={() => setGoogleReturn(null)} aria-label="닫기">×</button>
        </div>}
        {google.error && <p className="notice" role="alert">Google Calendar · {google.error} <button className="plain" onClick={()=>void google.refresh()}>새로고침</button></p>}
        {auth && view !== "todo" && (
          <p className="notice">
            <a href={signInHref} target="_top">
              내 계정으로 로그인
            </a>
          </p>
        )}
        {view === "calendar" && (
          <div className="spread" data-daily-log-open={dailyPanelOpen}>
            <section className="calendar-panel glass-panel" aria-label="월간 달력">
              <CalendarViews day={day}>
                <MonthGrid
                  day={day}
                  today={today}
                  month={calendarMonth}
                  cells={cells}
                  events={events}
                  ready={ready && google.readyToCreate && !eventMove}
                  color={filter[0] ?? 0}
                  onSelect={selectDay}
                  onEdit={openEvent}
                  onGoogleCreate={google.state.calendarId ? openGoogle : undefined}
                  onMove={moveCalendarEvent}
                  onChanged={refresh}
                />
              </CalendarViews>
              <div className="filters">
                <div className="sectionhead">
                  <h3>색상 필터</h3>
                  <button className="plain" onClick={() => setFilter([])}>
                    전체 보기
                  </button>
                </div>
                <div className="colorchoices">
                  {paletteOrder.map((i, position) => (
                    <button
                      key={i}
                      aria-label={`색상 ${position + 1} 필터`}
                      aria-pressed={filter.includes(i)}
                      onClick={() =>
                        setFilter(
                          filter.includes(i)
                            ? filter.filter((v) => v !== i)
                            : [...filter, i],
                        )
                      }
                    >
                      <i style={{ backgroundColor: palette[i] }} />
                    </button>
                  ))}
                </div>
              </div>
            </section>
            <button
              type="button"
              className="daily-panel-toggle"
              aria-label={dailyPanelOpen ? "Daily Log 접기" : "Daily Log 펼치기"}
              title={dailyPanelOpen ? "Daily Log 접기" : "Daily Log 펼치기"}
              aria-expanded={dailyPanelOpen}
              aria-controls="calendar-daily-log"
              onClick={() => setDailyPanelOpen((open) => !open)}
            >
              {dailyPanelOpen ? <PanelRightClose size={18} aria-hidden="true" />
                : <PanelRightOpen size={18} aria-hidden="true" />}
            </button>
            <aside id="calendar-daily-log" className="daily-panel glass-panel" aria-label="Daily Log">
              <header className="daily-heading">
                <p className="eyebrow">DAILY LOG</p>
                <DailyDate date={date} />
              </header>
              <DailyLogSection title="AGENDA" action={
                <button
                  className="plain log-add"
                  aria-label="선택한 날짜에 일정 추가"
                  title="일정 추가"
                  disabled={!ready || !google.readyToCreate}
                  onClick={add}
                >
                  +
                </button>
              }>
                <div className="agenda">
                  {daily.map((r) => (
                    <button
                      key={r.id}
                      data-event={r.id}
                      onClick={() => openEvent(r)}
                    >
                      <i style={{ backgroundColor: eventAccent(r) }} />
                      <span>{eventLabel(r.data)}{google.state.calendarId && <small>{r.google ? "Google" : "Log365"}</small>}</span>
                      {!r.data.time && <small className="all-day-label">종일</small>}
                    </button>
                  ))}
                </div>
              </DailyLogSection>
              <DailyLogSection title="TO-DO" ruled>
                <DayTasks
                  day={day}
                  items={rows}
                  ready={ready}
                  listOnly
                  onEdit={(item) => edit(item.id, item.data)}
                  onChanged={refresh}
                />
              </DailyLogSection>
              <DailyLogSection title="JOURNAL" ruled action={
                <button
                  className="plain log-add"
                  aria-label={note ? "하루 기록 편집" : "하루 기록 추가"}
                  title={note ? "하루 기록 편집" : "하루 기록 추가"}
                  disabled={!ready}
                  onClick={() =>
                    edit("note-" + day, { kind: "note", day, text: "" })
                  }
                >
                  +
                </button>
              }>
                {note?.kind === "note" && <p className="note">{note.text}</p>}
              </DailyLogSection>
              <button
                className="goaljump"
                aria-expanded={monthGoalsOpen}
                aria-controls="calendar-month-goals"
                onClick={() => setMonthGoalsOpen((open) => !open)}
              >
                이 달의 목표
              </button>
              <section
                id="calendar-month-goals"
                hidden={!monthGoalsOpen}
                aria-label={month + " 월간 목표"}
              >
                {ready ? (
                  <>
                    <GoalList goals={slots} ready={ready} onEdit={openGoal} />
                    <GoalScore goals={slots} weights={settings.weights} />
                  </>
                ) : (
                  <p className="muted">{status}</p>
                )}
              </section>
            </aside>
          </div>
        )}
        {view === "goals" && (
          <section className={overview ? "goals overview" : "goals"}>
            <div className="sectionhead">
              <div className="switches">
                {(["month", "overview", "year"] as const).map((s) => (
                  <button
                    key={s}
                    aria-pressed={scope === s}
                    onClick={() => setScope(s)}
                  >
                    {s === "month"
                      ? "월간 목표"
                      : s === "overview"
                        ? "월간 목표 모아보기"
                        : "연간 목표"}
                  </button>
                ))}
              </div>
            </div>
            {overview ? (
              ready ? (
                <div className="months" aria-label={year + "년 월간 목표"}>
                  {Array.from({ length: 12 }, (_, i) => {
                    const monthPeriod =
                      year + "-" + String(i + 1).padStart(2, "0");
                    const goals = goalSlots(monthPeriod);
                    const empty = goals.find((g) => !g.title);
                    return (
                      <section
                        className="month-summary"
                        key={monthPeriod}
                        aria-label={i + 1 + "월 목표"}
                      >
                        <h2>{i + 1}월</h2>
                        <ol>
                          {goals
                            .filter((g) => g.title)
                            .map((g) => (
                              <li key={g.slot}>
                                <button onClick={() => openGoal(g)}>
                                  <span>{g.title}</span>
                                  <b aria-label={g.mark || "미평가"}>
                                    {g.mark || "·"}
                                  </b>
                                </button>
                              </li>
                            ))}
                        </ol>
                        {empty && (
                          <button
                            className="plain"
                            aria-label={i + 1 + "월 목표 추가"}
                            onClick={() => openGoal(empty)}
                          >
                            ＋ 목표 추가
                          </button>
                        )}
                        <GoalScore goals={goals} weights={settings.weights} />
                      </section>
                    );
                  })}
                </div>
              ) : (
                <p className="muted" role="status">
                  {status}
                </p>
              )
            ) : (
              <>
                <p className="muted">
                  {period} ·{" "}
                  {marks
                    .slice(1)
                    .map((m, i) => m + " " + settings.weights[i] + "점")
                    .join("　")}
                </p>
                <GoalList goals={slots} ready={ready} onEdit={openGoal} cards={scope === "month"} />
                <GoalScore goals={slots} weights={settings.weights} />
              </>
            )}
          </section>
        )}
        {view === "todo" && (
          <div className="switches todo-switches" role="group" aria-label="할 일 보기">
            <button type="button" aria-pressed={!weekly} onClick={() => setTodoMode("day")}>일간</button>
            <button type="button" aria-pressed={weekly} onClick={() => setTodoMode("week")}>주간</button>
          </div>
        )}
        {!auth && weekly && (ready ? (
          <WeekPage
            dates={week}
            selectedDay={day}
            items={rows}
            onOpenDay={(date) => {
              jumpTo(date);
              setTodoMode("day");
            }}
            onEdit={(item) => edit(item.id, item.data)}
            onChanged={refresh}
          />
        ) : <p className="muted" role="status">{status}</p>)}
        {auth && view === "todo" && (
          <section className="todo-page" aria-label="날짜별 할 일과 메모">
            <div>
              <h2 lang="en">to-do</h2>
              <p className="notice">
                <a href={signInHref} target="_top">로그인하고 할 일과 메모 보기</a>
              </p>
            </div>
          </section>
        )}
        {!auth && (
          <TodoDay
            hidden={view !== "todo" || weekly}
            day={day}
            items={rows}
            ready={ready}
            onEdit={(r) => edit(r.id, r.data)}
            onChanged={refresh}
            onMemoSaved={recordSaved}
          />
        )}
        {!auth && view === "friends" && <SharePage month={month} day={day} selectDay={go}
          incoming={friendRequests.requests} onFriendReply={friendRequests.resolve} diaryGroup={linkedDiaryGroup} />}
        <div className="foot">
          {auth ? (
            <a className="plain" href={signInHref} target="_top">로그인이 필요합니다</a>
          ) : (
            <button className="plain" onClick={() => {void refresh();void google.refresh();}}>
              {status}
            </button>
          )}
          <a className="privacy-link" href="/privacy">개인정보처리방침</a>
          <button className="plain" onClick={() => setHelp(true)}>
            키보드 단축키 <kbd>?</kbd>
          </button>
        </div>
      </main>
      {editor && (
        <Editor
          item={editor}
          initialDelete={deleteStart}
          settings={settings}
          localOnly={auth}
          onPreview={setPreviewTheme}
          onClose={() => {
            setPreviewTheme(null);
            setEditor(null);
            void refresh();
          }}
          onSaved={(record) => {
            if (record?.kind === "settings") setSavedTheme(record.theme ?? defaultTheme);
            setPreviewTheme(null);
            setEditor(null);
            void refresh();
          }}
        />
      )}
      {googleDraft && <GoogleEditor draft={googleDraft} close={()=>setGoogleDraft(null)} local={fields=>{
        setGoogleDraft(null);
        edit("event-"+crypto.randomUUID(),{kind:"event",title:fields.title,day:fields.day,endDay:fields.endDay,time:fields.allDay?"":fields.start,color:googleFilterColor(fields) ?? filter[0] ?? 0});
      }} />}
      {help && <Help close={() => setHelp(false)} />}
      {!auth && <GoogleWelcome available={google.state.configured && !google.state.connected && !google.state.testing}
        blocked={Boolean(editor || googleDraft || help)} />}
    </GoogleContext.Provider>
  );
}
