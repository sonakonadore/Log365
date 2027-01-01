import { calendarDays, occurrenceInRange, palette, validDay, validMonth, type DiaryEvent } from "../diary.ts";
import { displayEvent, type GoogleEvent } from "../google/events.ts";
import { getLink, configured, digest, hex, type CalendarEnv } from "../google/auth.ts";
import { calendarRequest } from "../google/service.ts";
import { groupDiaryTextLimit, maxShareMembers, noSharing, type Group, type GroupDiaryEntry, type Person, type Rule, type ShareEvent, type ShareState } from "./types.ts";

type Profile = Person & { owner: string };
type Pending = { candidates: string[]; accepted: string[] };
type Calendar = {
  title: string;
  host: string;
  members: string[];
  pending?: Pending;
  rules: Record<string, Rule>;
};
type Row = { id: string; revision: number; state: string };
type Friend = { owner: string; requester: string; accepted: number };
function readCalendar(row: Row): Calendar {
  const { pending, ...calendar } = JSON.parse(row.state) as Omit<Calendar, "pending"> & {
    pending?: Pending | { candidate: string; accepted: string[] };
  };
  if (!pending) return calendar;
  return { ...calendar, pending: "candidates" in pending
    ? pending : { candidates: [pending.candidate], accepted: pending.accepted } };
}

type Action = {
  op?: string; code?: string; codes?: string[]; id?: string; title?: string; revision?: number;
  name?: string; accept?: boolean; rule?: Rule; key?: string; private?: boolean;
  day?: string; text?: string; entryVersion?: string | null;
};
type LoadGoogle = (owner: string, month: string) => Promise<GoogleEvent[]>;

class ShareError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
const unavailable = () => new ShareError(404, "공유 캘린더를 찾을 수 없어요.");
const conflict = () => new ShareError(409, "공유 상태가 바뀌었어요. 새로고침한 뒤 다시 시도해 주세요.");
const invalid = () => new ShareError(400, "입력값을 확인해 주세요.");
const allowedKey = (key: unknown): key is string =>
  typeof key === "string" && key.length <= 2300 && /^(local:|google:).+/.test(key);
const person = ({ code, name }: Profile): Person => ({ code, name });
const friendAlphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const shortCode = /^[0-9A-HJKMNP-TV-Z]{8}$/;
const oldCode = /^[0-9a-f]{32}$/i;
function newFriendCode() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return Array.from(bytes, byte => friendAlphabet[byte % friendAlphabet.length]).join("");
}
function normalizeCode(input: unknown) {
  if (typeof input !== "string" || input.length > 64) throw invalid();
  const compact = input.trim().replace(/[\s-]/g, "");
  if (oldCode.test(compact)) return compact.toLowerCase();
  const code = compact.toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1");
  if (!shortCode.test(code)) throw invalid();
  return code;
}
const pair = (a: string, b: string) => [a, b].sort();
const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const diaryMember = `EXISTS (SELECT 1 FROM share_calendars g, json_each(g.state, '$.members') m
  WHERE g.id = ? AND m.value = ?)`;

function parseRule(rule: Rule | undefined): Rule {
  if (!rule) throw invalid();
  if (rule.scope === "none" || rule.scope === "all") return { ...noSharing, scope: rule.scope };
  if (rule.scope === "colors" && Array.isArray(rule.colors) &&
      rule.colors.length <= palette.length &&
      rule.colors.every(color => Number.isInteger(color) && color >= 0 && color < palette.length))
    return { ...noSharing, scope: "colors", colors: [...new Set(rule.colors)] };
  if (rule.scope === "manual" && Array.isArray(rule.events) && rule.events.length <= 300 &&
      rule.events.every(allowedKey))
    return { ...noSharing, scope: "manual", events: [...new Set(rule.events)] };
  throw invalid();
}

async function googleEvents(env: CalendarEnv, owner: string, month: string) {
  if (!configured(env) || env.GOOGLE_CALENDAR_MODE !== "live") return [];
  const link = await getLink(env, owner);
  if (!link?.calendar) return [];
  const url = new URL("/api/google-calendar", env.GOOGLE_REDIRECT_URI);
  url.search = new URLSearchParams({ op: "events", calendarId: link.calendar, month }).toString();
  const response = await calendarRequest(new Request(url), env, owner);
  if (!response.ok) throw new ShareError(502, "공유된 Google 일정을 불러오지 못했어요.");
  return await response.json() as GoogleEvent[];
}

async function liveEvents(db: D1Database, owner: string, month: string, loadGoogle: LoadGoogle) {
  const days = calendarDays(month);
  const [rows, google] = await Promise.all([
    db.prepare(`SELECT id, content FROM diary_records
      WHERE owner = ? AND id LIKE 'event-%'
      AND json_extract(content, '$.day') <= ?
      AND (json_extract(content, '$.repeat.frequency') IS NOT NULL OR
        coalesce(json_extract(content, '$.endDay'), json_extract(content, '$.day')) >= ?)`)
      .bind(owner, days.at(-1), days[0]).all<{ id: string; content: string }>(),
    loadGoogle(owner, month),
  ]);
  function event(key: string, source: ShareEvent["source"], data: DiaryEvent): ShareEvent {
    const { kind, day, endDay, title, time, color, repeat } = data;
    return { key, source, data: { kind, day, endDay, title, time, color, repeat } };
  }
  return [
    ...rows.results.flatMap(row => {
      const data = JSON.parse(row.content) as DiaryEvent;
      return data.kind === "event" && occurrenceInRange(data, days[0], days.at(-1)!)
        ? [event("local:" + row.id, "Log365", data)] : [];
    }),
    ...google.map(item => {
      const projected = displayEvent(item);
      return event(projected.id, "Google", projected.data);
    }),
  ];
}

export async function shareRequest(
  request: Request,
  env: CalendarEnv,
  user: { userId: string } | null,
  loadGoogle: LoadGoogle = (owner, month) => googleEvents(env, owner, month),
  onDiaryCreated?: (version: string) => void,
) {
  try {
    if (!user) return reply({ error: "Log365에 먼저 로그인해 주세요." }, 401);
    const db = env.DB;
    if (!db) throw new ShareError(503, "일정 공유 저장소를 열 수 없어요.");
    const owner = user.userId, url = new URL(request.url);
    const post = request.method === "POST";
    if (post && (request.headers.get("origin") !== url.origin ||
        !request.headers.get("content-type")?.startsWith("application/json")))
      throw new ShareError(403, "잘못된 공유 요청이에요.");
    if (!post && request.method !== "GET") throw invalid();
    const payload = post ? await request.json().catch(() => null) : {};
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw invalid();
    const data = payload as Action;
    const op = post ? data.op : url.searchParams.get("op");
    if (!post && op === "incoming") {
      const { results } = await db.prepare(`SELECT p.code, p.name FROM share_friends f
        JOIN share_profiles p ON p.owner = f.requester
        WHERE f.accepted = 0 AND (
          (f.first = ? AND f.requester = f.second) OR (f.second = ? AND f.requester = f.first)
        ) ORDER BY p.name, p.code`).bind(owner, owner).all<Person>();
      return reply(results);
    }
    const profileBy = (column: "owner" | "code", key: string) =>
      db.prepare("SELECT owner, code, name FROM share_profiles WHERE " + column + " = ?")
        .bind(key).first<Profile>();
    const getGroup = (id: string) =>
      db.prepare("SELECT id, revision, state FROM share_calendars WHERE id = ?").bind(id).first<Row>();
    const relation = (a: string, b: string) =>
      db.prepare("SELECT requester, accepted FROM share_friends WHERE first = ? AND second = ?")
        .bind(...pair(a, b)).first<Omit<Friend, "owner">>();
    const privateEvents = async (personId: string) => new Set(
      (await db.prepare("SELECT event FROM share_private_events WHERE owner = ?")
        .bind(personId).all<{ event: string }>()).results.map(row => row.event),
    );
    let profile = await profileBy("owner", owner);
    for (let attempt = 0; attempt < 4 && (!profile || !shortCode.test(profile.code)); attempt++) {
      const next = newFriendCode();
      if (profile) {
        await db.prepare("UPDATE OR IGNORE share_profiles SET code = ? WHERE owner = ? AND code = ?")
          .bind(next, owner, profile.code).run();
      } else {
        await db.prepare("INSERT OR IGNORE INTO share_profiles(owner, code, name) VALUES (?, ?, '')")
          .bind(owner, next).run();
      }
      profile = await profileBy("owner", owner);
    }
    if (!profile || !shortCode.test(profile.code))
      throw new ShareError(503, "친구 코드를 만들지 못했어요.");

    if (!post && op === "state") {
      const connections = await db.prepare(`SELECT CASE WHEN first = ? THEN second ELSE first END AS owner,
        requester, accepted FROM share_friends WHERE first = ? OR second = ?`)
        .bind(owner, owner, owner).all<Friend>();
      const groupRows = await db.prepare(`SELECT id, revision, state FROM share_calendars s
        WHERE EXISTS (SELECT 1 FROM json_each(s.state, '$.members') WHERE value = ?)
        OR json_extract(s.state, '$.pending.candidate') = ?
        OR EXISTS (SELECT 1 FROM json_each(s.state, '$.pending.candidates') WHERE value = ?)
        ORDER BY id`).bind(owner, owner, owner).all<Row>();
      const calendars = groupRows.results.map(row => ({ ...row, calendar: readCalendar(row) }));
      const needed = new Set(connections.results.map(row => row.owner));
      for (const { calendar } of calendars) {
        calendar.members.forEach(id => needed.add(id));
        calendar.pending?.candidates.forEach(id => needed.add(id));
      }
      const ids = [...needed];
      const people = new Map<string, Person>([[owner, person(profile)]]);
      for (let start = 0; start < ids.length; start += 80) {
        const batch = ids.slice(start, start + 80);
        const rows = await db.prepare(`SELECT owner, code, name FROM share_profiles WHERE owner IN (${batch.map(() => "?").join(",")})`)
          .bind(...batch).all<Profile>();
        rows.results.forEach(row => people.set(row.owner, person(row)));
      }
      const groups: Group[] = calendars.map(({ id, revision, calendar }) => ({
        id, revision, title: calendar.title, host: calendar.host === owner, member: calendar.members.includes(owner),
        members: calendar.members.map(id => people.get(id)!),
        rule: calendar.rules[owner] ?? noSharing,
        waiting: calendar.pending ? {
          candidate: people.get(calendar.pending.candidates[0])!,
          candidates: calendar.pending.candidates.map(id => people.get(id)!),
          names: [...calendar.members, ...calendar.pending.candidates]
            .filter(id => !calendar.pending!.accepted.includes(id)).map(id => people.get(id)!.name),
          canVote: !calendar.pending.accepted.includes(owner),
        } : undefined,
      }));
      const matches = (test: (row: Friend) => boolean) =>
        connections.results.filter(test).map(row => people.get(row.owner)!);
      return reply({
        me: person(profile), groups,
        friends: matches(row => row.accepted === 1),
        incoming: matches(row => !row.accepted && row.requester !== owner),
        outgoing: matches(row => !row.accepted && row.requester === owner),
      } satisfies ShareState);
    }
    if (!post && op === "diary") {
      const id = url.searchParams.get("id") ?? "", day = url.searchParams.get("day");
      const month = url.searchParams.get("month");
      const before = url.searchParams.get("before");
      const archive = day === null && month === null && validDay(before);
      const range = day === null && validMonth(month) ? [month + "-01", month + "-31"]
        : month === null && validDay(day) ? [day, day] : null;
      if (before === null ? !range : !archive) throw invalid();
      const row = await getGroup(id);
      if (!row || !readCalendar(row).members.includes(owner)) throw unavailable();
      const selectEntries = `SELECT e.day, p.name AS author, e.author = ? AS mine,
          e.content AS text, e.version FROM group_diary_entries e
        JOIN share_profiles p ON p.owner = e.author`;
      // Page by date so every author's entry for a day is returned together.
      const query = archive
        ? db.prepare(`WITH older_days AS (
            SELECT DISTINCT candidate.day FROM group_diary_entries candidate
            JOIN share_profiles p ON p.owner = candidate.author
            WHERE candidate.group_id = ? AND candidate.day < ?
            ORDER BY candidate.day DESC LIMIT 12
          )
          ${selectEntries}
          WHERE e.group_id = ? AND e.day IN (SELECT day FROM older_days) AND ${diaryMember}
          ORDER BY e.day DESC, p.name COLLATE NOCASE, e.author`)
          .bind(id, before, owner, id, id, owner)
        : db.prepare(`${selectEntries}
          WHERE e.group_id = ? AND e.day BETWEEN ? AND ? AND ${diaryMember}
          ORDER BY e.day, p.name COLLATE NOCASE, e.author`)
          .bind(owner, id, range![0], range![1], id, owner);
      const entries = await query.all<Omit<GroupDiaryEntry, "mine"> & { mine: number }>();
      return reply(entries.results.map(entry => ({ ...entry, mine: Boolean(entry.mine) })));
    }
    if (!post && (op === "mine" || op === "events")) {
      const month = url.searchParams.get("month");
      if (!validMonth(month)) throw invalid();
      if (op === "mine") {
        const entries = await liveEvents(db, owner, month, loadGoogle);
        const hidden = await privateEvents(owner);
        return reply(entries.map(entry => ({ ...entry, private: hidden.has(entry.key) })));
      }
      const row = await getGroup(url.searchParams.get("id") ?? "");
      if (!row) throw unavailable();
      const calendar = readCalendar(row);
      if (!calendar.members.includes(owner)) throw unavailable();
      const shared = await Promise.all(calendar.members.map(async member => {
        const rule = calendar.rules[member] ?? noSharing;
        if (rule.scope === "none") return [];
        const entries = await liveEvents(db, member, month, loadGoogle);
        const [hidden, by] = await Promise.all([privateEvents(member), profileBy("owner", member)]);
        const visible = entries.filter(entry => !hidden.has(entry.key) && (
          rule.scope === "all" || (rule.scope === "colors" && rule.colors.includes(entry.data.color)) ||
          (rule.scope === "manual" && rule.events.includes(entry.key))
        ));
        return Promise.all(visible.map(async ({ key, ...entry }) => ({
          ...entry,
          key: hex(await digest(JSON.stringify([row.id, by!.code, key]))),
          name: by!.name,
        })));
      }));
      if ((await getGroup(row.id))?.revision !== row.revision) throw conflict();
      return reply(shared.flat());
    }
    if (!post) throw invalid();
    if (op === "profile") {
      if (typeof data.name !== "string" || !data.name.trim() || data.name.length > 24) throw invalid();
      await db.prepare("UPDATE share_profiles SET name = ? WHERE owner = ?")
        .bind(data.name.trim(), owner).run();
      return reply({ ok: true });
    }
    if (op === "private") {
      if (!allowedKey(data.key) || typeof data.private !== "boolean") throw invalid();
      await db.batch([
        db.prepare(data.private
          ? "INSERT OR IGNORE INTO share_private_events(owner, event) VALUES (?, ?)"
          : "DELETE FROM share_private_events WHERE owner = ? AND event = ?").bind(owner, data.key),
        db.prepare(`UPDATE share_calendars SET revision = revision + 1
          WHERE EXISTS (SELECT 1 FROM json_each(share_calendars.state, '$.members') WHERE value = ?)`).bind(owner),
      ]);
      return reply({ ok: true });
    }
    if (op === "friend-request" || op === "friend-reply") {
      const code = normalizeCode(data.code);
      if (op === "friend-request") {
        if (!profile.name) throw new ShareError(400, "닉네임부터 정해 주세요.");
        const hour = Math.floor(Date.now() / 3600000);
        const attempt = await db.prepare(`INSERT INTO share_friend_attempts(owner, hour, attempts) VALUES (?, ?, 1)
          ON CONFLICT(owner) DO UPDATE SET hour = excluded.hour,
            attempts = CASE WHEN share_friend_attempts.hour = excluded.hour
              THEN share_friend_attempts.attempts + 1 ELSE 1 END
          WHERE share_friend_attempts.hour <> excluded.hour OR share_friend_attempts.attempts < 20
          RETURNING attempts`).bind(owner, hour).first<{ attempts: number }>();
        if (!attempt) throw new ShareError(429, "친구 신청이 많아요. 잠시 뒤 다시 시도해 주세요.");
      }
      const target = await profileBy("code", code);
      if (!target?.name || target.owner === owner) throw new ShareError(404, "친구 코드를 확인해 주세요.");
      const [first, second] = pair(owner, target.owner);
      if (op === "friend-request") {
        const created = await db.prepare("INSERT OR IGNORE INTO share_friends(first, second, requester) VALUES (?, ?, ?)")
          .bind(first, second, owner).run();
        if (!created.meta.changes) {
          const existing = await relation(owner, target.owner);
          if (!existing) throw conflict();
          if (existing.accepted) throw new ShareError(409, "이미 친구예요.");
          if (existing.requester !== owner)
            throw new ShareError(409, "이미 받은 친구 신청이 있어요. 친구 목록에서 수락해 주세요.");
        }
        return reply({ ok: true });
      }
      if (typeof data.accept !== "boolean") throw invalid();
      const result = await db.prepare(data.accept
        ? "UPDATE share_friends SET accepted = 1 WHERE first = ? AND second = ? AND requester = ? AND accepted = 0"
        : "DELETE FROM share_friends WHERE first = ? AND second = ? AND requester = ? AND accepted = 0")
        .bind(first, second, target.owner).run();
      if (!result.meta.changes) throw conflict();
      return reply({ ok: true });
    }
    async function invitees(members: string[]) {
      const values = data.codes === undefined ? [data.code] : data.codes;
      if (!Array.isArray(values) || !values.length || members.length + values.length > maxShareMembers)
        throw new ShareError(400, "공유 캘린더는 최대 " + maxShareMembers + "명이 함께 쓸 수 있어요.");
      const codes = [...new Set(values.map(normalizeCode))];
      const marks = codes.map(() => "?").join(",");
      const profiles = await db!.prepare(`WITH direct_friends(owner) AS (
        SELECT second FROM share_friends WHERE first = ? AND accepted = 1
        UNION ALL
        SELECT first FROM share_friends WHERE second = ? AND accepted = 1
      )
      SELECT p.owner, p.code FROM share_profiles p
      WHERE p.name <> '' AND p.code IN (${marks}) AND (
        p.owner IN (SELECT owner FROM direct_friends) OR EXISTS (
          SELECT 1 FROM share_friends f WHERE f.accepted = 1 AND (
            (f.first = p.owner AND f.second IN (SELECT owner FROM direct_friends)) OR
            (f.second = p.owner AND f.first IN (SELECT owner FROM direct_friends))
          )
        )
      )`).bind(owner, owner, ...codes).all<{ owner: string; code: string }>();
      const byCode = new Map(profiles.results.map(profile => [profile.code, profile.owner]));
      const candidates = codes.flatMap(code => {
        const id = byCode.get(code);
        return id ? [id] : [];
      });
      if (candidates.length !== codes.length)
        throw new ShareError(403, "친구 코드를 확인해 주세요. 내 친구나 친구의 친구를 초대할 수 있어요.");
      if (candidates.some(id => members.includes(id))) throw invalid();
      return candidates;
    }
    if (op === "create") {
      if (typeof data.title !== "string" || !data.title.trim() || data.title.length > 70) throw invalid();
      const candidates = await invitees([owner]);
      const id = crypto.randomUUID();
      const calendar: Calendar = { title: data.title.trim(), host: owner, members: [owner],
        pending: { candidates, accepted: [owner] }, rules: {} };
      await db.prepare("INSERT INTO share_calendars(id, state) VALUES (?, ?)")
        .bind(id, JSON.stringify(calendar)).run();
      return reply({ id }, 201);
    }
    if (typeof data.id !== "string" || !/^[a-f0-9-]{36}$/.test(data.id)) throw invalid();
    const row = await getGroup(data.id);
    if (!row) throw unavailable();
    const calendar = readCalendar(row);
    const member = calendar.members.includes(owner);
    const pending = calendar.pending;
    if (!member && !pending?.candidates.includes(owner)) throw unavailable();
    if (op === "diary-save" || op === "diary-delete") {
      if (!member) throw unavailable();
      const { day, entryVersion } = data;
      if (!validDay(day) || (entryVersion !== null &&
          (typeof entryVersion !== "string" || !/^[a-f0-9-]{36}$/.test(entryVersion)))) throw invalid();
      const entry = [row.id, day, owner] as const;
      const access = [row.id, owner] as const;
      const match = `group_id = ? AND day = ? AND author = ? AND version = ? AND ${diaryMember}`;
      if (op === "diary-delete") {
        if (entryVersion === null) throw invalid();
        const result = await db.prepare(`DELETE FROM group_diary_entries WHERE ${match}`)
          .bind(...entry, entryVersion, ...access).run();
        if (!result.meta.changes) throw conflict();
        return reply({ ok: true });
      }
      const text = typeof data.text === "string" && data.text.length <= groupDiaryTextLimit ? data.text.trim() : "";
      if (!text) throw invalid();
      const version = crypto.randomUUID();
      const [result] = entryVersion === null
        ? await db.batch([
          db.prepare(`INSERT OR IGNORE INTO group_diary_entries (group_id, day, author, content, version)
            SELECT ?, ?, ?, ?, ? WHERE ${diaryMember}`).bind(...entry, text, version, ...access),
          db.prepare(`INSERT INTO group_diary_push_jobs
            (entry_version, device, recipient, group_id, day, author, created)
            SELECT ?, d.id, d.owner, g.id, ?, ?, ?
            FROM share_calendars g, json_each(g.state, '$.members') m
            JOIN push_devices d ON d.owner = m.value
            WHERE g.id = ? AND m.value <> ?
            AND EXISTS (SELECT 1 FROM group_diary_entries
              WHERE group_id = ? AND day = ? AND author = ? AND version = ?)`)
            .bind(version, day, owner, Date.now(), row.id, owner, ...entry, version),
        ])
        : [await db.prepare(`UPDATE group_diary_entries SET content = ?, version = ? WHERE ${match}`)
          .bind(text, version, ...entry, entryVersion, ...access).run()];
      if (!result.meta.changes) throw conflict();
      if (entryVersion === null) onDiaryCreated?.(version);
      return reply({ day, author: profile.name, mine: true, text, version } satisfies GroupDiaryEntry);
    }
    if (row.revision !== data.revision) throw conflict();
    if (op === "invite") {
      if (!member || calendar.host !== owner || pending || calendar.members.length >= maxShareMembers)
        throw new ShareError(403, "지금은 새 멤버를 초대할 수 없어요.");
      calendar.pending = { candidates: await invitees(calendar.members), accepted: [owner] };
    } else if (op === "vote" && pending && !pending.accepted.includes(owner)) {
      if (typeof data.accept !== "boolean") throw invalid();
      if (data.accept) pending.accepted.push(owner);
      else if (member) pending.candidates = [];
      else pending.candidates = pending.candidates.filter(id => id !== owner);
      if (!pending.candidates.length) delete calendar.pending;
      else if ([...calendar.members, ...pending.candidates].every(id => pending.accepted.includes(id))) {
        calendar.members.push(...pending.candidates);
        delete calendar.pending;
      }
    } else if (op === "rule" && member) {
      calendar.rules[owner] = parseRule(data.rule);
    } else if (op === "leave" && member) {
      if (calendar.host === owner) {
        const result = await db.prepare("DELETE FROM share_calendars WHERE id = ? AND revision = ?")
          .bind(row.id, row.revision).run();
        if (!result.meta.changes) throw conflict();
        return reply({ ok: true });
      }
      calendar.members = calendar.members.filter(id => id !== owner);
      delete calendar.rules[owner];
      delete calendar.pending;
    } else throw invalid();
    const result = await db.prepare("UPDATE share_calendars SET state = ?, revision = revision + 1 WHERE id = ? AND revision = ?")
      .bind(JSON.stringify(calendar), row.id, row.revision).run();
    if (!result.meta.changes) throw conflict();
    return reply({ ok: true });
  } catch (error) {
    if (error instanceof ShareError) return reply({ error: error.message }, error.status);
    return reply({ error: "일정 공유를 불러오거나 저장하지 못했어요. 잠시 후 다시 시도해 주세요." }, 500);
  }
}
