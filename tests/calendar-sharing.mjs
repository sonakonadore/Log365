import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { shareRequest } from "../lib/share/service.ts";
import { dispatchGroupDiaryPush } from "../lib/push-server.ts";
import { runInNewContext } from "node:vm";

const sql = new DatabaseSync(":memory:");
for (const file of ["0000_free_cobalt_man", "0001_event_reminders", "0002_google_calendar_connection",
  "0003_calendar_sharing", "0004_short_friend_codes", "0005_group_diary_and_google_welcome",
  "0006_group_diary_push"])
  sql.exec(readFileSync(new URL("../drizzle/" + file + ".sql", import.meta.url), "utf8"));
const DB = { batch: async (statements) => Promise.all(statements.map(statement => statement.run())), prepare(query) {
  const statement = sql.prepare(query);
  const bind = (...params) => ({
    first: async (column) => {
      const row = statement.get(...params);
      return (column ? row?.[column] : row) ?? null;
    },
    all: async () => ({ results: statement.all(...params) }),
    run: async () => ({ meta: { changes: Number(statement.run(...params).changes) } }),
  });
  return { ...bind(), bind };
} };
const host = "http://localhost:49853";
const save = sql.prepare("INSERT OR REPLACE INTO diary_records (owner, id, period, content, version) VALUES (?, ?, ?, ?, 1)");
const work = { kind: "event", day: "2026-12-04", time: "14:00", title: "파란 일정", color: 7 };
save.run("a", "event-blue", "2026-12", JSON.stringify(work));
save.run("a", "event-red", "2026-12", JSON.stringify({ ...work, color: 0, title: "빨간 일정" }));
save.run("a", "note-2026-12-04", "2026-12", JSON.stringify({ kind: "note", text: "비공개 일기", day: work.day }));
const google = [{
  calendarId: "fixture", eventId: "g1", title: "연결된 일정", day: work.day, endDay: work.day,
  start: work.time, end: "15:00", allDay: false, etag: '"g1"', readOnly: false,
}];
const loadGoogle = async owner => owner === "a" ? google : [];
const createdDiaries = [];
const request = (owner, path, body, origin = host) =>
  shareRequest(new Request(host + "/api/share" + path, body ? {
    method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body),
  } : {}), { DB }, owner ? { userId: owner } : null, loadGoogle, version => createdDiaries.push(version));
const value = async promise => {
  const res = await promise;
  const data = await res.json();
  assert.ok(res.ok, JSON.stringify(data));
  return data;
};
const state = owner => value(request(owner, "?op=state"));
const inbox = owner => value(request(owner, "?op=incoming"));
assert.equal((await request(null, "?op=incoming")).status, 401);
assert.deepEqual(await inbox("new-preview-user"), []);
assert.equal(sql.prepare("SELECT count(*) AS count FROM share_profiles").get().count, 0);
const act = (owner, body) => value(request(owner, "", body));
const codes = {};
for (const owner of ["a", "b", "c", "d", "e", "f"]) {
  const initial = (await state(owner)).me;
  assert.equal(initial.name, "");
  assert.match(initial.code, /^[0-9A-HJKMNP-TV-Z]{8}$/);
  await act(owner, { op: "profile", name: owner.toUpperCase() });
  codes[owner] = (await state(owner)).me.code;
  assert.equal(codes[owner], initial.code);
}
assert.equal(new Set(Object.values(codes)).size, 6);
const apply = async (owner, id, op, options) => {
  const group = (await state(owner)).groups.find(group => group.id === id);
  return act(owner, { id, op, revision: group.revision, ...options });
};
const link = async (from, to) => {
  await act(from, { op: "friend-request", code: codes[to].toLowerCase() });
  const incoming = (await state(to)).incoming[0];
  assert.equal(incoming.code, codes[from]);
  assert.deepEqual(await inbox(to), [incoming]);
  await act(from, { op: "friend-request", code: codes[to] });
  assert.equal((await request(to, "", { op: "friend-request", code: codes[from] })).status, 409);
  assert.equal((await request(from, "", { op: "friend-reply", code: codes[to], accept: true })).status, 409);
  await act(to, { op: "friend-reply", code: codes[from], accept: true });
};
const events = id => "?op=events&month=2026-12&id=" + id;
assert.equal((await request(null, "?op=state")).status, 401);
assert.equal((await request("a", "", { op: "friend-request", code: codes.b }, "https://other.test")).status, 403);
await act("e", { op: "friend-request", code: codes.f });
assert.deepEqual(await inbox("f"), [{ code: codes.e, name: "E" }]);
assert.deepEqual(await inbox("e"), []);
assert.deepEqual(await inbox("d"), []);
await act("f", { op: "friend-reply", code: codes.e, accept: false });
assert.deepEqual(await inbox("f"), []);
await link("a", "b");
await link("a", "c");
assert.deepEqual(await inbox("b"), []);
assert.equal((await state("a")).friends.length, 2);
assert.equal((await request("a", "", { op: "create", title: "친구 미확정", codes: [codes.b, codes.d] })).status, 403);
const { id } = await act("a", { op: "create", title: "공유 달력", code: codes.b });
// A proposal saved before batch invitations still appears and can be accepted.
sql.prepare(`UPDATE share_calendars
  SET state=json_set(json_remove(state, '$.pending.candidates'), '$.pending.candidate', 'b') WHERE id=?`).run(id);
assert.equal((await state("b")).groups.find(group => group.id === id).waiting.candidates[0].code, codes.b);

await apply("a", id, "rule", { rule: { scope: "all" } });
assert.equal((await request("b", events(id))).status, 404);
await apply("b", id, "vote", { accept: true });
const group = (await state("a")).groups[0];
assert.equal(group.members.length, 2);
await act("c", { op: "friend-request", code: codes.d });
assert.equal((await request("a", "", { id, op: "invite", revision: group.revision, code: codes.d })).status, 403);
await act("b", { op: "profile", name: "새 닉네임" });
assert.deepEqual((await state("a")).friends.find(p => p.code === codes.b), { code: codes.b, name: "새 닉네임" });
assert(!(await state("b")).friends.some(p => p.code === codes.c));
sql.prepare("UPDATE share_profiles SET code=? WHERE owner='b'").run("f".repeat(32));
const rotated = (await state("b")).me;
assert.match(rotated.code, /^[0-9A-HJKMNP-TV-Z]{8}$/);
assert.equal(rotated.name, "새 닉네임");
codes.b = rotated.code;
assert((await state("a")).friends.some(p => p.code === codes.b));
for (let n = 0; n < 20; n++) {
  const wrong = await request("d", "", { op: "friend-request", code: "ZZZZZZZZ" });
  assert.equal(wrong.status, 404);
}
assert.equal((await request("d", "", { op: "friend-request", code: codes.b })).status, 429);
await apply("a", id, "invite", { code: codes.c });
const proposal = (await state("b")).groups[0];
await apply("c", id, "vote", { accept: true });
assert.equal((await request("c", events(id))).status, 404);
assert.equal((await request("b", "", { id, op: "vote", revision: proposal.revision, accept: true })).status, 409);
await apply("b", id, "vote", { accept: true });
const titles = async (owner, calendar = id) => (await value(request(owner, events(calendar)))).map(e => e.data.title).sort();
assert.deepEqual(await titles("c"), ["빨간 일정", "연결된 일정", "파란 일정"]);
const sharedGoogle = (await value(request("c", events(id)))).find(event => event.source === "Google");
assert.match(sharedGoogle.key, /^[a-f0-9]{64}$/);
assert(!JSON.stringify(sharedGoogle).includes('"fixture"'));
assert.equal(sharedGoogle.key, (await value(request("b", events(id)))).find(event => event.source === "Google").key);
assert.equal((await request("d", events(id))).status, 404);
assert.equal((await state("d")).groups.length, 0);
await apply("a", id, "rule", { rule: { scope: "colors", colors: [7] } });
assert.deepEqual(await titles("c"), ["연결된 일정", "파란 일정"]);
await act("a", { op: "private", key: "local:event-blue", private: true });
assert.deepEqual(await titles("b"), ["연결된 일정"]);
await apply("a", id, "rule", { rule: { scope: "manual", events: ["local:event-blue", "local:event-red"] } });
assert.deepEqual(await titles("b"), ["빨간 일정"]);
await act("a", { op: "private", key: "local:event-blue", private: false });
save.run("a", "event-blue", "2026-12", JSON.stringify({ ...work, title: "바뀐 원본" }));
assert.deepEqual(await titles("b"), ["바뀐 원본", "빨간 일정"]);
const createBatch = async title => (await act("a", { op: "create", title, codes: [codes.b, codes.c] })).id;
const batch = await createBatch("한 번에 둘");
assert.deepEqual((await state("a")).groups.find(group => group.id === batch).waiting.candidates.map(p => p.code).sort(), [codes.b, codes.c].sort());
await apply("b", batch, "vote", { accept: true });
assert.equal((await request("b", events(batch))).status, 404);
await apply("c", batch, "vote", { accept: true });
assert.equal((await state("b")).groups.find(group => group.id === batch).members.length, 3);
const declined = await createBatch("한 명 거절");
await apply("b", declined, "vote", { accept: true });
await apply("c", declined, "vote", { accept: false });
assert.equal((await state("b")).groups.find(group => group.id === declined).members.length, 2);
assert.equal((await request("c", events(declined))).status, 404);

await link("a", "e");
await link("e", "f");
await act("f", { op: "friend-request", code: codes.d });
await act("d", { op: "friend-reply", code: codes.f, accept: true });
assert(!(await state("a")).friends.some(person => person.code === codes.f));
const beforeBatch = (await state("a")).groups.find(group => group.id === id);
assert.equal((await request("b", "", { id, op: "invite", revision: beforeBatch.revision, code: codes.e })).status, 403);
assert.equal((await request("a", "", { id, op: "invite", revision: beforeBatch.revision, codes: [codes.e, codes.f, codes.d] })).status, 403);
assert.equal((await state("a")).groups.find(group => group.id === id).waiting, undefined);
const { id: indirectGroup } = await act("a", { op: "create", title: "친구의 친구", code: codes.f });
assert.equal((await request("f", events(indirectGroup))).status, 404);
await apply("f", indirectGroup, "vote", { accept: true });
assert.equal((await state("f")).groups.find(group => group.id === indirectGroup).members.length, 2);
await apply("a", id, "invite", { codes: [codes.e, codes.f] });
for (const participant of ["b", "c", "e"]) await apply(participant, id, "vote", { accept: true });
assert.equal((await request("e", events(id))).status, 404);
assert.equal((await request("f", events(id))).status, 404);
await apply("f", id, "vote", { accept: true });
assert.equal((await state("f")).groups.find(group => group.id === id).members.length, 5);
assert.deepEqual(await titles("e"), ["바뀐 원본", "빨간 일정"]);

const encryptionPair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
const keysForTest = {
  p256dh: Buffer.from(await crypto.subtle.exportKey("raw", encryptionPair.publicKey)).toString("base64url"),
  auth: Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("base64url"),
};
const addDevice = sql.prepare("INSERT INTO push_devices (id, owner, subscription, created) VALUES (?, ?, ?, ?)");
for (const [device, owner] of [["author", "a"], ["friend", "b"], ["expired", "b"], ["retry", "c"], ["outsider", "d"]]) {
  const endpoint = "https://fcm.googleapis.com/fcm/send/" + device;
  addDevice.run(device, owner, JSON.stringify({ endpoint, keys: keysForTest, expirationTime: null }), Date.now());
}
const noticePost = { op: "diary-save", id: batch, day: "2026-12-08", text: "푸시에 포함하지 않는 일기 본문", entryVersion: null };
const noticeEntry = await act("a", noticePost);
assert.equal(createdDiaries.at(-1), noticeEntry.version);
const outbox = () => sql.prepare("SELECT entry_version, device FROM group_diary_push_jobs ORDER BY device").all();
assert.deepEqual(outbox().map(row => row.device), ["expired", "friend", "retry"]);
assert.equal((await request("a", "", noticePost)).status, 409);
const editedNotice = await act("a", { ...noticePost, text: "수정", entryVersion: noticeEntry.version });
assert.equal(createdDiaries.at(-1), noticeEntry.version);
assert(outbox().every(row => row.entry_version === noticeEntry.version));

const realFetch = globalThis.fetch;
const deliveries = [];
try {
  globalThis.fetch = async (url, options) => {
    const device = new URL(url).pathname.split("/").at(-1);
    assert.equal(options.redirect, "error");
    assert.equal(new Headers(options.headers).get("content-encoding"), "aes128gcm");
    deliveries.push(device);
    const firstTry = deliveries.filter(sent => sent === device).length === 1;
    return new Response(null, { status: device === "expired" ? 410 : device === "retry" && firstTry ? 503 : 201 });
  };
  const sentAt = Date.now();
  await Promise.all([dispatchGroupDiaryPush(DB, noticeEntry.version, sentAt), dispatchGroupDiaryPush(DB, undefined, sentAt)]);
  assert.deepEqual(deliveries.sort(), ["expired", "friend", "retry"]);
  assert.deepEqual(outbox().map(row => row.device), ["retry"]);
  assert.equal(sql.prepare("SELECT id FROM push_devices WHERE id = 'expired'").get(), undefined);
  await dispatchGroupDiaryPush(DB, undefined, sentAt + 60000);
  assert.equal(deliveries.length, 3);
  await dispatchGroupDiaryPush(DB, undefined, sentAt + 120001);
  assert.equal(deliveries.filter(device => device === "retry").length, 2);
  assert.deepEqual(outbox(), []);
} finally {
  globalThis.fetch = realFetch;
}
await act("a", { ...noticePost, op: "diary-delete", entryVersion: editedNotice.version });
const toDelete = await act("a", { ...noticePost, day: "2026-12-09" });
assert(outbox().length > 0);
await act("a", { ...noticePost, day: toDelete.day, op: "diary-delete", entryVersion: toDelete.version });
assert.deepEqual(outbox(), []);
sql.prepare("DELETE FROM push_devices").run();

const handlers = {};
const opened = [];
runInNewContext(readFileSync(new URL("../public/reminder-sw.js", import.meta.url), "utf8"), {
  URL, URLSearchParams, self: {
    addEventListener: (type, listener) => { handlers[type] = listener; },
    clients: { matchAll: async () => [], openWindow: async path => opened.push(path) },
  },
});
for (const data of [{ day: noticePost.day, group: batch }, { day: work.day }, { day: "invalid", group: "https://evil.test" }]) {
  let operation;
  handlers.notificationclick({ notification: { data, close() {} }, waitUntil: task => { operation = task; } });
  await operation;
}
assert.deepEqual(opened, [`/?day=${noticePost.day}&view=friends&group=${batch}&diary=1`, "/?day=" + work.day, "/"]);
console.log("PASS group diary push audience, encrypted requests, concurrent claims, retries, opt-in and safe notification links");

const diary = (groupId, day = work.day) => "?" + new URLSearchParams({ op: "diary", id: groupId, day });
const diaryMonth = (groupId, month = "2026-12") => "?" + new URLSearchParams({ op: "diary", id: groupId, month });
const diaryBefore = (groupId, before) => "?" + new URLSearchParams({ op: "diary", id: groupId, before });
const post = { op: "diary-save", id, day: work.day, text: "함께 쓴 기록", entryVersion: null };
assert.deepEqual(await value(request("a", diary(id))), []);
assert.equal((await request(null, diary(id))).status, 401);
assert.equal((await request("d", diary(id))).status, 404);
assert.equal((await request("d", "", post)).status, 404);
assert.equal((await request("a", "", { ...post, day: "2026-02-30" })).status, 400);
const [firstEntry, secondEntry] = await Promise.all([act("a", post), act("b", { ...post, text: "친구의 글" })]);
const peerEntries = await value(request("c", diary(id)));
assert.deepEqual(peerEntries.map(entry => entry.text).sort(), ["친구의 글", "함께 쓴 기록"].sort());
assert(peerEntries.every(entry => !entry.mine));
await act("c", { ...post, day: "2026-12-01", text: "앞 날짜 글" });
await act("c", { ...post, day: "2027-01-01", text: "다음 달 글" });
const monthEntries = await value(request("c", diaryMonth(id)));
assert.deepEqual(monthEntries.map(entry => entry.day), ["2026-12-01", work.day, work.day]);
assert.equal(monthEntries[0].text, "앞 날짜 글");
assert.deepEqual((await value(request("c", diaryMonth(id, "2027-01")))).map(entry => entry.text), ["다음 달 글"]);
assert.equal((await request("d", diaryMonth(id))).status, 404);
assert.equal((await request("c", diaryMonth(id, "2026-13"))).status, 400);
assert.equal((await request("c", diaryMonth(id) + "&day=" + work.day)).status, 400);
assert.equal((await request("c", "", { ...post, op: "diary-delete", entryVersion: firstEntry.version })).status, 409);
assert.deepEqual(await value(request("a", diary(batch))), []);
assert.deepEqual(await value(request("a", diary(id, "2026-12-05"))), []);
assert.equal((await request("a", "", post)).status, 409);
const updatedEntry = await act("a", { ...post, entryVersion: firstEntry.version, text: "글 수정" });
assert.equal((await request("a", "", { ...post, entryVersion: firstEntry.version })).status, 409);
await act("a", { ...post, op: "diary-delete", entryVersion: updatedEntry.version });
assert.deepEqual(await value(request("b", diary(id))), [secondEntry]);

// Archive pages cross month and year boundaries, skip empty periods and never split a date.
const archiveDays = Array.from({ length: 13 }, (_, index) => `2026-10-${String(30 - index).padStart(2, "0")}`);
for (const day of archiveDays) await act("a", { ...post, day });
await act("b", { ...post, day: "2026-10-21" });
const newestArchive = await value(request("c", diaryBefore(id, "2027-01-01")));
assert.deepEqual(newestArchive.map(entry => entry.day),
  [work.day, "2026-12-01", ...archiveDays.slice(0, 10), "2026-10-21"]);
const olderArchive = await value(request("c", diaryBefore(id, newestArchive.at(-1).day)));
assert.deepEqual(olderArchive.map(entry => entry.day), archiveDays.slice(10));
assert.deepEqual(await value(request("c", diaryBefore(id, olderArchive.at(-1).day))), []);
assert.deepEqual(await value(request("a", diaryBefore(batch, "2027-01-01"))), []);
assert.equal((await request(null, diaryBefore(id, "2027-01-01"))).status, 401);
assert.equal((await request("d", diaryBefore(id, "2027-01-01"))).status, 404);
assert.equal((await request("c", diaryBefore(id, "2026-02-30"))).status, 400);
assert.equal((await request("c", diaryBefore(id, "2027-01-01") + "&month=2026-12")).status, 400);

await apply("b", id, "leave");
assert.equal((await request("b", events(id))).status, 404);
assert.equal((await request("b", diary(id))).status, 404);
assert.equal((await request("b", "", { ...post, op: "diary-delete", entryVersion: secondEntry.version })).status, 404);
assert.equal((await value(request("a", diary(id))))[0].text, secondEntry.text);
await apply("a", id, "leave");
assert.equal((await request("c", events(id))).status, 404);
assert.equal((await request("c", diary(id))).status, 404);
assert.equal(sql.prepare("SELECT count(*) AS count FROM group_diary_entries").get().count, 0);
assert.equal(sql.prepare("SELECT count(*) AS count FROM diary_records").get().count, 3);
console.log("PASS direct and friends-of-friends group invitations, batch creation, legacy proposals, eight-character codes, nickname updates, attempt limits, friend consent, group admission, three-way membership, outsider isolation, scopes, private override, provider data, and live original updates");
console.log("PASS group diary isolation, concurrent authors, version conflicts, and membership changes");
