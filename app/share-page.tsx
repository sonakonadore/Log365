"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Select } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import { FriendCodeForm, OwnFriendCode } from "./friend-code-form";
import { calendarDays, eventLabel, occurrenceInRange, palette, validDay } from "../lib/diary";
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
  const codes = picked.filter(code => friends.some(friend => friend.code === code));
  return (
    <form className="share-invite-form" onSubmit={async event => {
      event.preventDefault();
      if (busy || !codes.length || codes.length > limit) return;
      const form = event.currentTarget;
      const title = String(new FormData(form).get("title") ?? "").trim();
      if (await submit(codes, title)) {
        setPicked([]);
        form.reset();
      }
    }}>
      {newGroup && <label>그룹 이름<input name="title" required maxLength={70} /></label>}
      <fieldset className="share-friend-picker" disabled={busy}>
        <legend>초대할 친구</legend>
        <div className="share-friend-options">
          {friends.map(friend => {
            const checked = codes.includes(friend.code);
            return (
              <label key={friend.code} className="share-friend-option">
                <input type="checkbox" checked={checked} disabled={!checked && codes.length >= limit}
                  onChange={() => setPicked(current => toggle(current, friend.code))} />
                <span>{friend.name}</span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <button disabled={busy || !codes.length}>
        {newGroup ? "그룹 초대 보내기" : "친구 초대"}{codes.length > 0 && ` (${codes.length})`}
      </button>
    </form>
  );
}

function SharedMonth({ month, entries }: { month: string; entries: ShareEvent[] }) {
  const [picked, setPicked] = useState("");
  const days = calendarDays(month);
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
          return (
            <button key={date} data-day={date} aria-pressed={date === day}
              aria-label={date + " 공유 일정 " + titles.length + "개"}
              className={date.startsWith(month) ? "" : "outside"}
              onClick={() => setPicked(date)}>
              <span className="num">{Number(date.slice(8))}</span>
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
      <small className="muted">Log365와 연결된 Google 일정에 적용돼요. 전체와 색상 지정에는 기존 일정과 앞으로 추가하는 일정이 포함돼요.</small>
      {rule.scope === "colors" && (
        <div className="colorchoices" role="group" aria-label="공유할 색상">
          {palette.map((color, i) => (
            <button key={color} type="button" aria-label={`색상 ${i + 1} 공유`}
              aria-pressed={rule.colors.includes(i)}
              onClick={() => setDraft({ ...rule, colors: toggle(rule.colors, i) })}>
              <i style={{ backgroundColor: color }} />
            </button>
          ))}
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

function GroupDiary({ groupId, day, update, selectDay }: {
  groupId: string;
  day: string;
  update: number;
  selectDay: (day: string) => void;
}) {
  const [entries, setEntries] = useState<GroupDiaryEntry[]>();
  const [draft, setDraft] = useState<{ text: string; version: string | null }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const activeRead = useRef<AbortController | null>(null);
  const mine = entries?.find(entry => entry.mine);
  useEffect(() => {
    if (busy) return;
    const controller = new AbortController();
    activeRead.current = controller;
    const params = new URLSearchParams({ op: "diary", id: groupId, day });
    void shareApi<GroupDiaryEntry[]>("?" + params, undefined, controller.signal)
      .then(next => { if (!controller.signal.aborted) setEntries(next); })
      .catch(err => {
        if (controller.signal.aborted) return;
        if (err instanceof ShareApiError && [401, 404].includes(err.status)) setEntries(undefined);
        setError(err instanceof Error ? err.message : "글을 불러오지 못했어요.");
      });
    return () => controller.abort();
  }, [busy, groupId, day, update, reload]);

  async function write(post: { text?: string; version: string | null }, deleting = false) {
    if (busy) return;
    activeRead.current?.abort();
    setError("");
    setBusy(true);
    try {
      if (deleting) {
        await shareApi("", { op: "diary-delete", id: groupId, day, entryVersion: post.version });
        setEntries(previous => previous?.filter(entry => !entry.mine));
      } else {
        const saved = await shareApi<GroupDiaryEntry>("", { op: "diary-save", id: groupId, day, entryVersion: post.version, text: post.text });
        setEntries(previous => [...(previous ?? []).filter(entry => !entry.mine), saved]);
      }
      setDraft(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "글을 저장하지 못했어요.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="group-diary" aria-label="그룹 다이어리">
      <label className="group-diary-date">날짜 <input type="date" value={day} disabled={busy}
        onChange={event => {
          const next = event.currentTarget.value;
          if (validDay(next) && next !== day && (!draft?.text.trim() || window.confirm("작성 중인 글을 닫고 날짜를 바꿀까요?"))) selectDay(next);
        }} /></label>
      {error && <p className="muted" role="alert">{error} <button type="button" onClick={() => { setError(""); setReload(value => value + 1); }}>다시 불러오기</button></p>}
      {!entries && !error && <p className="muted" role="status">글을 불러오는 중…</p>}
      {entries?.length === 0 && <p className="muted">이날에 올라온 글이 없어요.</p>}
      {entries?.map(entry => (
        <article className="group-diary-entry" key={entry.version}>
          <header><h3>{entry.author}</h3>
            {entry.mine && !draft && <div className="share-actions">
              <button type="button" disabled={busy} onClick={() => setDraft(entry)}>수정</button>
              <button type="button" disabled={busy} onClick={() => {
                if (window.confirm("내 그룹 다이어리 글을 삭제할까요?")) void write(entry, true);
              }}>삭제</button>
            </div>}
          </header>
          <p>{entry.text}</p>
        </article>
      ))}
      {entries && (!mine || draft) && (
        <form onSubmit={event => {
          event.preventDefault();
          if (draft?.text.trim()) void write(draft);
        }}>
          <label htmlFor="group-diary-text">내 글</label>
          <textarea id="group-diary-text" value={draft?.text ?? ""} maxLength={groupDiaryTextLimit} rows={4}
            disabled={busy} onChange={event => setDraft({ text: event.currentTarget.value, version: draft?.version ?? null })} />
          <div className="share-actions">
            {draft && <button type="button" disabled={busy} onClick={() => setDraft(undefined)}>cancel</button>}
            <button type="submit" disabled={busy || !draft?.text.trim()}>{mine ? "save" : "그룹에 올리기"}</button>
          </div>
        </form>
      )}
    </section>
  );
}

export function SharePage({ month, day, selectDay }: { month: string; day: string; selectDay: (day: string) => void }) {
  const [state, setState] = useState<ShareState>();
  const [selected, setSelected] = useState("");
  const [section, setSection] = useState<"calendar" | "diary">("calendar");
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
              {state.friends.length > 0 ? <ul className="share-list friends-list">
                {state.friends.map(friend => <li key={friend.code}>{friend.name}</li>)}
              </ul> : <p className="muted">등록된 친구가 없어요.</p>}
              {(state.incoming.length > 0 || state.outgoing.length > 0) && <ul className="share-list" aria-label="친구 신청">
                {state.incoming.map(friend => <li key={friend.code}>
                  <span>{friend.name} · 받은 신청</span>
                  <button disabled={busy} onClick={() => void act({ op: "friend-reply", code: friend.code, accept: true })}>수락</button>
                  <button disabled={busy} onClick={() => void act({ op: "friend-reply", code: friend.code, accept: false })}>거절</button>
                </li>)}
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
          <div className="friends-views" role="group" aria-label="공유 그룹 보기 방식" lang="en">
            {(["calendar", "diary"] as const).map(view => (
              <button key={view} type="button" aria-pressed={section === view} onClick={() => setSection(view)}>{view}</button>
            ))}
          </div>
          {group ? <>
            <p className="muted">{group.members.map(member => member.name).join(" · ")}</p>
            {group.waiting && <section className="share-invite">
              <p>{(group.waiting.candidates ?? [group.waiting.candidate]).map(person => person.name).join(" · ")} 님 초대</p>
              <p className="muted">{group.member ? "합류한 멤버는 기존 그룹 다이어리를 볼 수 있고, 내 일정 공유 범위 설정이 적용돼요." : "참여하면 그룹 다이어리를 볼 수 있고, 내 일정의 공유 범위를 직접 고를 수 있어요."}</p>
              <small className="muted">{group.waiting.names.join(" · ")} 동의 대기</small>
              {group.waiting.canVote && <div className="share-actions">
                <button disabled={busy} onClick={() => void inGroup("vote", { accept: true })}>공유 동의</button>
                <button disabled={busy} onClick={() => void inGroup("vote", { accept: false })}>거절</button>
              </div>}
            </section>}
            {group.member && <>
              {group.host && !group.waiting && group.members.length < maxShareMembers && friendsToInvite.length > 0 && (
                <InviteFriends key={group.id} friends={friendsToInvite} busy={busy}
                  limit={maxShareMembers - group.members.length}
                  submit={codes => inGroup("invite", { codes }) ?? Promise.resolve(false)} />
              )}
              {section === "calendar" ? <>
                <ScopeForm key={group.id} group={group} busy={busy} entries={events?.key === key ? events.mine : []}
                  save={rule => inGroup("rule", { rule }) ?? Promise.resolve(false)}
                  changePrivacy={entry => void act({ op: "private", key: entry.key, private: !entry.private })} />
                <SharedMonth month={month} entries={events?.key === key ? events.shared : []} />
              </> : <GroupDiary key={group.id + day} groupId={group.id} day={day} update={update} selectDay={selectDay} />}
              <button type="button" disabled={busy} onClick={() => {
                const prompt = group.host ? "그룹을 닫으면 그룹 다이어리의 글도 삭제돼요. 닫을까요?" : "그룹에서 나갈까요? 내가 올린 글은 그룹에 남아요.";
                if (window.confirm(prompt)) void inGroup("leave");
              }}>{group.host ? "공유 종료" : "나가기"}</button>
            </>}
          </> : <p className="muted">그룹을 만들면 친구와 일정과 다이어리를 공유할 수 있어요.</p>}
        </section>
      </>}
    </div>
  );
}
