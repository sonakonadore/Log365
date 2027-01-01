"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Select } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import { CalendarDateLabel, useCalendarHolidays } from "./calendar-date-label";
import { FriendCodeForm, OwnFriendCode } from "./friend-code-form";
import { calendarDays, eventLabel, occurrenceInRange, palette, paletteOrder, colorGroup, validDay } from "../lib/diary";
import { groupDiaryTextLimit, maxShareMembers, type Group, type GroupDiaryEntry, type Person, type Rule, type Scope, type ShareEvent, type ShareState } from "../lib/share/types";

class ShareApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

async function shareApi<T>(query: string, body?: object, signal?: AbortSignal): Promise<T> {
  const res = await fetch("/api/share" + query, {
    signal,
    cache: "no-store",
    ...(body ? {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    } : {}),
  });
  const result = await res.json();
  if (!res.ok) throw new ShareApiError((result as { error?: string } | null)?.error || "공유에 연결하지 못했어요.", res.status);
  return result as T;
}

const scopes: Record<Scope, string> = {
  none: "공유 안 함", all: "전체", colors: "색상 지정", manual: "직접 선택",
};
const toggle = <T,>(values: T[], value: T) =>
  values.includes(value) ? values.filter(current => current !== value) : [...values, value];

function ShareSelect<T extends string>({ title, value, options, onChange }: {
  title: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <Select.Root value={value} items={options} modal={false}
      onValueChange={next => { if (next !== null) onChange(next); }}>
      <Select.Trigger className="share-select-trigger" aria-label={title}>
        <Select.Value className="share-select-value" />
        <Select.Icon><ChevronDown size={14} aria-hidden="true" /></Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Positioner className="share-select-positioner" sideOffset={5} alignItemWithTrigger={false}>
          <Select.Popup className="share-select-popup">
            <Select.List className="share-select-list">
              {options.map(option => (
                <Select.Item key={option.value} value={option.value} className="share-select-option">
                  <Select.ItemText>{option.label}</Select.ItemText>
                  <Select.ItemIndicator><Check size={14} aria-hidden="true" /></Select.ItemIndicator>
                </Select.Item>
              ))}
            </Select.List>
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}

const scopeOptions = (Object.keys(scopes) as Scope[]).map(value => ({ value, label: scopes[value] }));

function InviteFriends({ friends, busy, limit, newGroup = false, submit }: {
  friends: Person[];
  busy: boolean;
  limit: number;
  newGroup?: boolean;
  submit: (codes: string[], title: string) => Promise<boolean>;
}) {
  const [picked, setPicked] = useState<string[]>([]);
  const [enteredCodes, setEnteredCodes] = useState("");
  const typed = enteredCodes.split(",").map(code => code.trim().toUpperCase()).filter(Boolean);
  const codes = [...new Set([...picked.filter(code => friends.some(friend => friend.code === code)), ...typed])];
  const overLimit = codes.length > limit;
  return (
    <form className="share-invite-form" onSubmit={async event => {
      event.preventDefault();
      if (busy || !codes.length || overLimit) return;
      const form = event.currentTarget;
      const title = String(new FormData(form).get("title") ?? "").trim();
      if (await submit(codes, title)) {
        setPicked([]);
        setEnteredCodes("");
        form.reset();
      }
    }}>
      {newGroup && <label>그룹 이름<input name="title" required maxLength={70} /></label>}
      {friends.length > 0 && <fieldset className="share-friend-picker" disabled={busy}>
        <legend>초대할 친구</legend>
        <div className="share-friend-options">
          {friends.map(friend => {
            const checked = picked.includes(friend.code);
            return (
              <label key={friend.code} className="share-friend-option">
                <input type="checkbox" checked={checked}
                  disabled={!checked && !codes.includes(friend.code) && codes.length >= limit}
                  onChange={() => setPicked(current => toggle(current, friend.code))} />
                <span>{friend.name}</span>
              </label>
            );
          })}
        </div>
      </fieldset>}
      <label>친구 코드로 초대
        <input type="text" value={enteredCodes} onChange={event => setEnteredCodes(event.currentTarget.value)}
          placeholder="여러 코드는 쉼표로 구분" autoCapitalize="characters" autoComplete="off" spellCheck={false}
          maxLength={maxShareMembers * 65} disabled={busy} />
      </label>
      {overLimit && <small role="status" className="muted">이 그룹에는 {limit}명까지 더 초대할 수 있어요.</small>}
      <button disabled={busy || !codes.length || overLimit}>
        {newGroup ? "그룹 초대 보내기" : "친구 초대"}{codes.length > 0 && ` (${codes.length})`}
      </button>
    </form>
  );
}

function SharedMonth({ month, entries }: { month: string; entries: ShareEvent[] }) {
  const [picked, setPicked] = useState("");
  const days = calendarDays(month);
  const holidays = useCalendarHolidays(days);
  const day = days.includes(picked) ? picked : month + "-01";
  const onDay = (date: string) => entries.filter(entry => occurrenceInRange(entry.data, date, date));
  return (
    <section aria-label="공유 일정">
      <div className="week" lang="en">
        {["SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"].map(name => <span key={name}>{name}</span>)}
      </div>
      <div className="grid share-grid">
        {days.map(date => {
          const titles = onDay(date);
          const holiday = holidays.get(date)?.join(" · ");
          return (
            <button key={date} data-day={date} aria-pressed={date === day}
              aria-label={date + (holiday ? " " + holiday : "") + " 공유 일정 " + titles.length + "개"}
              className={date.startsWith(month) ? "" : "outside"}
              onClick={() => setPicked(date)}>
              <CalendarDateLabel day={date} holiday={holiday} />
              <span className="chips">
                {titles.slice(0, 2).map(entry => <span key={entry.key} className="chip">
                  <i style={{ backgroundColor: palette[entry.data.color] }} />
                  <span>{eventLabel(entry.data)}</span>
                </span>)}
              </span>
              {titles.length > 2 && <small>+{titles.length - 2}</small>}
            </button>
          );
        })}
      </div>
      <h3 className="share-date">{day}</h3>
      <ul className="share-list">
        {onDay(day).map(entry => <li key={entry.key}>
          <i style={{ backgroundColor: palette[entry.data.color] }} />
          <span>{eventLabel(entry.data)}</span>
          <small>{entry.name} · {entry.source}</small>
        </li>)}
      </ul>
    </section>
  );
}

function ScopeForm({ group, entries, busy, save, changePrivacy }: {
  group: Group;
  entries: ShareEvent[];
  busy: boolean;
  save: (rule: Rule) => Promise<boolean>;
  changePrivacy: (entry: ShareEvent) => void;
}) {
  const [draft, setDraft] = useState<Rule | null>(null);
  const rule = draft ?? group.rule;
  return (
    <form className="share-rule" onSubmit={async event => {
      event.preventDefault();
      if (await save(rule)) setDraft(null);
    }}>
      <div className="share-scope-control">
        <span>내 일정 공유 범위</span>
        <ShareSelect title="내 일정 공유 범위" value={rule.scope} options={scopeOptions}
          onChange={scope => setDraft({ ...rule, scope })} />
      </div>
      {rule.scope === "colors" && (
        <div className="colorchoices" role="group" aria-label="공유할 색상">
          {paletteOrder.map((i, position) => {
            const group = colorGroup(i);
            const all = group.every(color => rule.colors.includes(color));
            const any = group.some(color => rule.colors.includes(color));
            return (
              <button key={i} type="button" aria-label={`색상 ${position + 1} 공유`}
                aria-pressed={all ? true : any ? "mixed" : false}
                onClick={() => setDraft({ ...rule, colors: any
                  ? rule.colors.filter(color => !group.includes(color))
                  : [...rule.colors, ...group] })}>
                <i style={{ backgroundColor: palette[i] }} />
              </button>
            );
          })}
        </div>
      )}
      <button type="submit" disabled={busy || !draft}>공유 범위 저장</button>
      <details open={rule.scope === "manual" ? true : undefined}>
        <summary>{rule.scope === "manual" ? "이 달의 일정 선택" : "이 달의 비공개 일정 관리"}</summary>
        <ul className="share-list">
          {entries.map(entry => <li key={entry.key}>
            {rule.scope === "manual" && <input type="checkbox"
              aria-label={entry.data.title + " 공유"} disabled={entry.private}
              checked={!entry.private && rule.events.includes(entry.key)}
              onChange={() => setDraft({ ...rule, events: toggle(rule.events, entry.key) })} />}
            <span>{eventLabel(entry.data, entry.data.day)}</span>
            <button type="button" disabled={busy} aria-pressed={entry.private ?? false}
              onClick={() => changePrivacy(entry)}>
              {entry.private ? "비공개 해제" : "비공개"}
            </button>
          </li>)}
        </ul>
        <small className="muted">비공개로 둔 일정은 모든 공유 캘린더에서 숨겨져요.</small>
      </details>
    </form>
  );
}

type DiaryDraft = { day: string; text: string; version: string | null };
type DiaryArchive = { month: string; entries: GroupDiaryEntry[]; before: string | null };

function focusDiaryDay(day: string) {
  const heading = document.getElementById("group-diary-" + day);
  heading?.scrollIntoView({ block: "start" });
  heading?.focus({ preventScroll: true });
  return Boolean(heading);
}

function GroupDiary({ groupId, day, update, selectDay, jumpOnOpen }: {
  groupId: string;
  day: string;
  update: number;
  selectDay: (day: string) => void;
  jumpOnOpen: boolean;
}) {
  const month = day.slice(0, 7);
  const [diary, setDiary] = useState<{ month: string; entries: GroupDiaryEntry[] }>();
  const [draft, setDraft] = useState<DiaryDraft>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [archive, setArchive] = useState<DiaryArchive>();
  const [archiveError, setArchiveError] = useState("");
  const [loadingOlder, setLoadingOlder] = useState(false);
  const activeRead = useRef<AbortController | null>(null);
  const archiveRead = useRef<AbortController | null>(null);
  const loadButton = useRef<HTMLButtonElement>(null);
  const dateFinder = useRef<HTMLDetailsElement>(null);
  const jump = useRef<string | null>(jumpOnOpen ? day : null);
  const entries = diary?.month === month ? diary.entries : undefined;
  const older = archive?.month === month ? archive : undefined;
  const before = older ? older.before : month + "-01";

  const cancelArchiveRead = useCallback(() => {
    archiveRead.current?.abort();
    archiveRead.current = null;
  }, []);

  useEffect(() => {
    setArchive(undefined);
    setArchiveError("");
    setLoadingOlder(false);
    return cancelArchiveRead;
  }, [month, cancelArchiveRead]);

  const loadOlder = useCallback(async () => {
    if (!entries || !before || busy || archiveRead.current) return;
    const controller = new AbortController();
    archiveRead.current = controller;
    setArchiveError("");
    setLoadingOlder(true);
    const params = new URLSearchParams({ op: "diary", id: groupId, before });
    try {
      const page = await shareApi<GroupDiaryEntry[]>("?" + params, undefined, controller.signal);
      if (controller.signal.aborted) return;
      setArchive(previous => ({
        month,
        entries: [...(previous?.month === month ? previous.entries : []), ...page],
        before: page.at(-1)?.day ?? null,
      }));
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof ShareApiError && [401, 404].includes(err.status)) {
        activeRead.current?.abort();
        setDiary(undefined);
        setArchive(undefined);
        setError(err.message);
      } else {
        setArchiveError("이전 기록을 불러오지 못했어요.");
      }
    } finally {
      if (archiveRead.current === controller) {
        archiveRead.current = null;
        setLoadingOlder(false);
      }
    }
  }, [entries, before, busy, groupId, month]);

  useEffect(() => {
    if (!loadButton.current || loadingOlder || busy || archiveError ||
        typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting && !dateFinder.current?.open) void loadOlder();
    }, { rootMargin: "0px 0px 160px" });
    observer.observe(loadButton.current);
    return () => observer.disconnect();
  }, [archiveError, busy, loadingOlder, loadOlder]);

  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    activeRead.current = controller;
    const params = new URLSearchParams({ op: "diary", id: groupId, month });
    void shareApi<GroupDiaryEntry[]>("?" + params, undefined, controller.signal)
      .then(next => { if (!controller.signal.aborted) setDiary({ month, entries: next }); })
      .catch(err => {
        if (controller.signal.aborted) return;
        if (err instanceof ShareApiError && [401, 404].includes(err.status)) {
          cancelArchiveRead();
          setLoadingOlder(false);
          setDiary(undefined);
          setArchive(undefined);
        }
        setError(err instanceof Error ? err.message : "글을 불러오지 못했어요.");
      });
    return () => controller.abort();
  }, [busy, cancelArchiveRead, groupId, month, update, reload]);
  useEffect(() => {
    if (entries && jump.current === day && focusDiaryDay(day)) jump.current = null;
  }, [day, entries]);

  function edit(next: DiaryDraft) {
    if (draft && draft.day !== next.day && draft.text.trim() &&
        !window.confirm("작성 중인 글을 닫고 다른 날짜에 쓸까요?")) return;
    setDraft(next);
  }

  async function write(post: DiaryDraft, deleting = false) {
    if (busy) return;
    activeRead.current?.abort();
    cancelArchiveRead();
    setLoadingOlder(false);
    setError("");
    setBusy(true);
    try {
      const payload = { id: groupId, day: post.day, entryVersion: post.version };
      const saved = deleting
        ? await shareApi<{ ok: true }>("", { op: "diary-delete", ...payload })
        : await shareApi<GroupDiaryEntry>("", { op: "diary-save", ...payload, text: post.text });
      const replace = (items: GroupDiaryEntry[]) => {
        const remaining = items.filter(entry => entry.day !== post.day || !entry.mine);
        return "text" in saved ? [...remaining, saved] : remaining;
      };
      if (post.day.startsWith(month)) {
        setDiary(previous => previous?.month === month ? { ...previous, entries: replace(previous.entries) } : previous);
      } else {
        setArchive(previous => previous?.month === month ? { ...previous, entries: replace(previous.entries) } : previous);
      }
      setDraft(current => current?.day === post.day ? undefined : current);
    } catch (err) {
      setError(err instanceof Error ? err.message : "글을 저장하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  const byDay = new Map<string, GroupDiaryEntry[]>([[day, []]]);
  if (draft?.day.startsWith(month)) byDay.set(draft.day, []);
  for (const entry of [...(entries ?? []), ...(older?.entries ?? [])]) {
    const dateEntries = byDay.get(entry.day);
    if (dateEntries) dateEntries.push(entry);
    else byDay.set(entry.day, [entry]);
  }

  return (
    <section className="group-diary" aria-label="그룹 다이어리">
      {error && <p className="muted" role="alert">{error} <button type="button" onClick={() => { setError(""); setReload(value => value + 1); }}>다시 불러오기</button></p>}
      {!entries && !error && <p className="muted" role="status">글을 불러오는 중…</p>}
      {entries && [...byDay.keys()].sort().reverse().map(date => {
        const posts = byDay.get(date)!;
        const mine = posts.find(entry => entry.mine);
        const editing = draft?.day === date ? draft : undefined;
        const headingId = "group-diary-" + date;
        return (
          <section className="group-diary-day" aria-labelledby={headingId} key={date}>
            <header>
              <h3 id={headingId} tabIndex={-1}><time dateTime={date}>{date.replaceAll("-", ".")}</time></h3>
              {!editing && !mine && <button className="plain" type="button" disabled={busy}
                onClick={() => edit({ day: date, text: "", version: null })}>글 쓰기</button>}
            </header>
            {posts.map(entry => (
              <article className="group-diary-entry" key={entry.version}>
                <h4>{entry.author}</h4>
                <p>{entry.text}</p>
              </article>
            ))}
            {mine && !editing && <div className="share-actions group-diary-actions">
              <button type="button" disabled={busy} onClick={() => edit(mine)}>수정</button>
              <button type="button" disabled={busy} onClick={() => {
                if (window.confirm("내 그룹 다이어리 글을 삭제할까요?")) void write(mine, true);
              }}>삭제</button>
            </div>}
            {editing && <form onSubmit={event => {
              event.preventDefault();
              if (editing.text.trim()) void write(editing);
            }}>
              <label htmlFor="group-diary-text">내 글</label>
              <textarea id="group-diary-text" value={editing.text} maxLength={groupDiaryTextLimit} rows={4}
                disabled={busy} onChange={event => setDraft({ ...editing, text: event.currentTarget.value })} />
              <div className="share-actions">
                <button type="button" disabled={busy} onClick={() => setDraft(undefined)}>cancel</button>
                <button type="submit" disabled={busy || !editing.text.trim()}>{editing.version ? "save" : "그룹에 올리기"}</button>
              </div>
            </form>}
          </section>
        );
      })}
      <details className="group-diary-find" ref={dateFinder}>
        <summary>날짜 찾기</summary>
        <form onSubmit={event => {
          event.preventDefault();
          const next = new FormData(event.currentTarget).get("date");
          if (!validDay(next)) return;
          if (dateFinder.current) dateFinder.current.open = false;
          if (next === day && focusDiaryDay(next)) return;
          jump.current = next;
          selectDay(next);
        }}>
          <input type="date" key={day} name="date" aria-label="찾을 날짜" defaultValue={day} required disabled={busy} />
          <button type="submit" disabled={busy}>이동</button>
        </form>
      </details>
      {entries && before && <div className="group-diary-more">
        {archiveError && <p className="muted" role="alert">{archiveError}</p>}
        <button className="plain" type="button" ref={loadButton} disabled={busy || loadingOlder}
          onClick={() => void loadOlder()}>
          {loadingOlder ? "불러오는 중…" : archiveError ? "다시 불러오기" : "이전 기록 더 보기"}
        </button>
      </div>}
    </section>
  );
}

export function SharePage({ month, day, selectDay, incoming, onFriendReply, diaryGroup }: {
  month: string;
  day: string;
  selectDay: (day: string) => void;
  incoming: Person[];
  onFriendReply: (code: string) => void;
  diaryGroup: string;
}) {
  const [state, setState] = useState<ShareState>();
  const [selected, setSelected] = useState(diaryGroup);
  const [section, setSection] = useState<"calendar" | "diary">(diaryGroup ? "diary" : "calendar");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [copy, setCopy] = useState(false);
  const [update, setUpdate] = useState(0);
  const [events, setEvents] = useState<{ key: string; shared: ShareEvent[]; mine: ShareEvent[] }>();
  const group = state?.groups.find(group => group.id === selected) ?? state?.groups[0];
  const key = group?.member ? group.id + month + group.revision : "";
  const message = (value: unknown) => value instanceof Error ? value.message : "공유에 연결하지 못했어요.";
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const next = await shareApi<ShareState>("?op=state", undefined, signal);
    setState(next);
    setUpdate(value => value + 1);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    function sync() {
      if (!document.hidden) void refresh(controller.signal).catch(error => {
        if (!controller.signal.aborted) setError(message(error));
      });
    }
    sync();
    const timer = window.setInterval(sync, 15000);
    window.addEventListener("focus", sync);
    return () => {
      controller.abort();
      clearInterval(timer);
      window.removeEventListener("focus", sync);
    };
  }, [refresh]);
  useEffect(() => {
    if (section !== "calendar" || !group?.member) return;
    const controller = new AbortController();
    void Promise.all([
      shareApi<ShareEvent[]>("?" + new URLSearchParams({ op: "events", month, id: group.id }), undefined, controller.signal),
      shareApi<ShareEvent[]>("?op=mine&month=" + month, undefined, controller.signal),
    ]).then(([shared, mine]) => setEvents({ key, shared, mine })).catch(error => {
      if (!controller.signal.aborted) {
        setEvents(undefined);
        setError(message(error));
      }
    });
    return () => controller.abort();
  }, [group?.id, group?.member, key, month, section, update]);

  async function act(body: object, onDone?: (value: { id?: string }) => void) {
    if (busy) return false;
    setBusy(true);
    setError("");
    try {
      const result = await shareApi<{ id?: string }>("", body);
      await refresh();
      onDone?.(result);
      return true;
    } catch (error) {
      if (error instanceof ShareApiError && error.status === 409) await refresh().catch(() => {});
      setError(message(error));
      return false;
    } finally { setBusy(false); }
  }
  const inGroup = (op: string, fields?: object) => group && act({
    op, id: group.id, revision: group.revision, ...fields,
  });
  const friendsToInvite = state?.friends.filter(friend =>
    !group?.members.some(member => member.code === friend.code)) ?? [];
  return (
    <div className="share-page">
      {error && <p role="alert" className="notice">{error}</p>}
      {!state ? <p className="muted">공유를 불러오는 중…</p> : <>
        <aside className="share-sidebar">
          <details className="share-panel glass-panel share-friends" open>
            <summary lang="en">Friends</summary>
            <div className="share-friends-content">
              {incoming.length > 0 && <ul className="share-list" aria-label="받은 친구 요청">
                {incoming.map(friend => <li key={friend.code}>
                  <span>{friend.name} · 받은 신청</span>
                  <button disabled={busy} onClick={() => void act({ op: "friend-reply", code: friend.code, accept: true },
                    () => onFriendReply(friend.code))}>수락</button>
                  <button disabled={busy} onClick={() => void act({ op: "friend-reply", code: friend.code, accept: false },
                    () => onFriendReply(friend.code))}>거절</button>
                </li>)}
              </ul>}
              {state.friends.length > 0 ? <ul className="share-list friends-list">
                {state.friends.map(friend => <li key={friend.code}>{friend.name}</li>)}
              </ul> : <p className="muted">등록된 친구가 없어요.</p>}
              {state.outgoing.length > 0 && <ul className="share-list" aria-label="보낸 친구 요청">
                {state.outgoing.map(friend => <li key={friend.code}>{friend.name} · 수락 대기</li>)}
              </ul>}
              <details className="share-friends share-subtoggle">
                <summary lang="en">Be Friends!</summary>
                <div className="share-friends-content">
                  <form className="share-inline" onSubmit={event => {
                    event.preventDefault();
                    void act({ op: "profile", name: new FormData(event.currentTarget).get("share-nickname") });
                  }}>
                    <label><span lang="en">my name</span><input name="share-nickname" autoComplete="off" key={state.me.name} defaultValue={state.me.name} required maxLength={24} /></label>
                    <button disabled={busy}>저장</button>
                  </form>
                  {!state.me.name ? <small className="muted">닉네임을 정하면 친구 코드가 표시돼요.</small> : <>
                    <div className="share-inline">
                      <OwnFriendCode code={state.me.code} />
                      <button type="button" onClick={async () => {
                        try { await navigator.clipboard.writeText(state.me.code); setCopy(true); }
                        catch { setError("친구 코드 칸에서 직접 복사해 주세요."); }
                      }}>복사</button>
                      <span className="friend-code-announcement" role="status">
                        {copy ? "친구 코드를 클립보드에 복사했어요." : ""}
                      </span>
                    </div>
                    <FriendCodeForm busy={busy} submit={code => act({ op: "friend-request", code })} />
                  </>}
                </div>
              </details>
            </div>
          </details>
          <details className="share-panel glass-panel share-friends" open>
            <summary lang="en">Groups</summary>
            <div className="share-friends-content">
              {state.groups.length > 0 && <ul className="share-group-list" aria-label="그룹 목록">
                {state.groups.map(item => <li key={item.id}>
                  <button type="button" aria-pressed={item.id === group?.id} onClick={() => setSelected(item.id)}>
                    <span>{item.title}</span>
                    {!item.member && <small>초대</small>}
                  </button>
                </li>)}
              </ul>}
              <details className="share-friends share-subtoggle">
                <summary lang="en">Create a group</summary>
                {state.friends.length > 0
                  ? <InviteFriends friends={state.friends} busy={busy} limit={maxShareMembers - 1} newGroup
                    submit={(codes, title) => act({ op: "create", codes, title }, ({ id }) => { if (id) setSelected(id); })} />
                  : <p className="muted">친구를 먼저 추가해 주세요.</p>}
              </details>
            </div>
          </details>
        </aside>
        <section className="share-panel glass-panel" aria-label="공유 그룹 보기">
          {group && (
            <details key={group.id} className="share-friends group-members">
              <summary><h2>{group.title}</h2></summary>
              <ul className="share-list" aria-label="그룹 구성원">
                {group.members.map(member => <li key={member.code}>{member.name}</li>)}
                {group.waiting && (group.waiting.candidates ?? [group.waiting.candidate]).map(member => (
                  <li key={member.code}>{member.name} <small>초대 중</small></li>
                ))}
              </ul>
            </details>
          )}
          <div className="friends-views" role="group" aria-label="공유 그룹 보기 방식" lang="en">
            {(["calendar", "diary"] as const).map(view => (
              <button key={view} type="button" aria-pressed={section === view} onClick={() => setSection(view)}>{view}</button>
            ))}
          </div>
          {group ? <>
            {group.waiting?.canVote && <div className="share-actions" role="group" aria-label="그룹 초대 응답">
              <button disabled={busy} onClick={() => void inGroup("vote", { accept: true })}>공유 동의</button>
              <button disabled={busy} onClick={() => void inGroup("vote", { accept: false })}>거절</button>
            </div>}
            {group.member && <>
              {group.host && !group.waiting && group.members.length < maxShareMembers && (
                <InviteFriends key={`invite-${group.id}`} friends={friendsToInvite} busy={busy}
                  limit={maxShareMembers - group.members.length}
                  submit={codes => inGroup("invite", { codes }) ?? Promise.resolve(false)} />
              )}
              {section === "calendar" ? <>
                <ScopeForm key={group.id} group={group} busy={busy} entries={events?.key === key ? events.mine : []}
                  save={rule => inGroup("rule", { rule }) ?? Promise.resolve(false)}
                  changePrivacy={entry => void act({ op: "private", key: entry.key, private: !entry.private })} />
                <SharedMonth month={month} entries={events?.key === key ? events.shared : []} />
              </> : <GroupDiary key={group.id} groupId={group.id} day={day} update={update}
                selectDay={selectDay} jumpOnOpen={group.id === diaryGroup} />}
              <button type="button" disabled={busy} onClick={() => {
                const prompt = group.host ? `‘${group.title}’ 그룹을 삭제할까요? 그룹 다이어리의 글도 함께 삭제돼요.` : "그룹에서 나갈까요? 내가 올린 글은 그룹에 남아요.";
                if (window.confirm(prompt)) void inGroup("leave");
              }}>{group.host ? "그룹 삭제" : "나가기"}</button>
            </>}
          </> : <p className="muted">그룹을 만들면 친구와 일정과 다이어리를 공유할 수 있어요.</p>}
        </section>
      </>}
    </div>
  );
}
