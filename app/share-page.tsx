"use client";
import { useCallback, useEffect, useState } from "react";
import { Select } from "@base-ui/react/select";
import { Check, ChevronDown } from "lucide-react";
import { FriendCodeForm, OwnFriendCode } from "./friend-code-form";
import { calendarDays, eventLabel, occurrenceInRange, palette } from "../lib/diary";
import { maxShareMembers, type Group, type Person, type Rule, type Scope, type ShareEvent, type ShareState } from "../lib/share/types";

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
      {newGroup && <label>공유 캘린더 이름<input name="title" required maxLength={70} /></label>}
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
        {newGroup ? "일정 공유 신청" : "친구 초대"}{codes.length > 0 && ` (${codes.length})`}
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

export function SharePage({ month }: { month: string }) {
  const [state, setState] = useState<ShareState>();
  const [selected, setSelected] = useState("");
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
    if (!group?.member) return;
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
  }, [group?.id, group?.member, key, month, update]);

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
        <section className="share-panel glass-panel" aria-labelledby="share-friends-title">
          <h2 id="share-friends-title" lang="en">Be Friends!</h2>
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
          <ul className="share-list">
            {state.incoming.map(friend => <li key={friend.code}>
              <span>{friend.name} · 받은 신청</span>
              <button disabled={busy} onClick={() => void act({ op: "friend-reply", code: friend.code, accept: true })}>수락</button>
              <button disabled={busy} onClick={() => void act({ op: "friend-reply", code: friend.code, accept: false })}>거절</button>
            </li>)}
            {state.outgoing.map(friend => <li key={friend.code}>{friend.name} · 수락 대기</li>)}
            {state.friends.map(friend => <li key={friend.code}>{friend.name}</li>)}
          </ul>
          {state.friends.length > 0 && (
            <InviteFriends friends={state.friends} busy={busy} limit={maxShareMembers - 1} newGroup
              submit={(codes, title) => act({ op: "create", codes, title }, ({ id }) => { if (id) setSelected(id); })} />
          )}
        </section>
        <section className="share-panel glass-panel" aria-label="공유 캘린더">
          <h2>공유 캘린더</h2>
          {group ? <>
            <ShareSelect title="공유 캘린더 선택" value={group.id} onChange={setSelected}
              options={state.groups.map(group => ({ value: group.id, label: group.title }))} />
            <p className="muted">{group.members.map(member => member.name).join(" · ")}</p>
            {group.waiting && <section className="share-invite">
              <p>{(group.waiting.candidates ?? [group.waiting.candidate]).map(person => person.name).join(" · ")} 님 초대</p>
              <p className="muted">{group.member ? "합류 후 새 멤버에게도 내 공유 범위 " + scopes[group.rule.scope] + " 설정이 적용돼요." : "참여한 뒤 공유할 내 일정을 고를 수 있어요."}</p>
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
              <ScopeForm key={group.id} group={group} busy={busy} entries={events?.key === key ? events.mine : []}
                save={rule => inGroup("rule", { rule }) ?? Promise.resolve(false)}
                changePrivacy={entry => void act({ op: "private", key: entry.key, private: !entry.private })} />
              <SharedMonth month={month} entries={events?.key === key ? events.shared : []} />
              <button type="button" disabled={busy} onClick={() => {
                const prompt = group.host ? "이 공유 캘린더를 닫을까요?" : "이 공유 캘린더에서 나갈까요?";
                if (window.confirm(prompt)) void inGroup("leave");
              }}>{group.host ? "공유 종료" : "나가기"}</button>
            </>}
          </> : <p className="muted">친구에게 일정 공유를 신청하면 여기에 표시돼요.</p>}
        </section>
      </>}
    </div>
  );
}
