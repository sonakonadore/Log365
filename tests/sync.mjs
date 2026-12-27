import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

const base = new URL(
  process.env.LOG365_TEST_URL ||
    process.env.NAKILOG_TEST_URL ||
    "http://127.0.0.1:48161",
);
assert.equal(base.hostname, "127.0.0.1", "Use a local test Worker");
const url = new URL("/api/diary?month=2032-02", base);
const owner = "test-" + randomUUID();
const identity = (user) => ({
  "oai-authenticated-user-id": user,
  "oai-authenticated-user-email": user + "@example.test",
});
const read = async (user = owner) => {
  const res = await fetch(url, { headers: identity(user) });
  assert.equal(res.status, 200);
  return res.json();
};
const write = (id, data, version) =>
  fetch(url, {
    method: "POST",
    headers: { ...identity(owner), "content-type": "application/json" },
    body: JSON.stringify({ id, data, version }),
  });
assert.equal((await fetch(base)).status, 200);
assert.equal((await fetch(url)).status, 401);
const id = "event-" + randomUUID();
const event = {
  kind: "event",
  day: "2032-02-29",
  title: "동기화 검사",
  time: "09:00",
  color: 11,
};
assert.equal((await write(id, event, 0)).status, 200);
const [saved] = await read();
assert.deepEqual(saved.data, event);
assert.deepEqual(await read(owner + "-other"), []);
const concurrent = await Promise.all(
  ["새 제목 A", "새 제목 B"].map((title) =>
    write(id, { ...event, title }, saved.version),
  ),
);
assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 409]);
const [latest] = await read();
assert.equal((await write(id, null, latest.version)).status, 200);
assert.deepEqual(await read(), []);
for (const [period, limit] of [
  ["2032-02", 7],
  ["2032", 12],
]) {
  const goal = {
    kind: "goal",
    period,
    slot: limit - 1,
    title: "마지막 목표",
    mark: "△",
  };
  const key = "goal-" + period + "-" + goal.slot;
  assert.equal((await write(key, goal, 0)).status, 200);
  assert.equal(
    (await write("goal-" + period + "-" + limit, { ...goal, slot: limit }, 0))
      .status,
    400,
  );
  const row = (await read()).find((r) => r.id === key);
  assert.equal(row.data.mark, "△");
  assert.equal((await write(key, null, row.version)).status, 200);
}
const summaryUrl = new URL("/api/diary?goalYear=2032", base);
const periods = ["2032-01", "2032-12", "2032", "2031-12"];
for (const period of periods) {
  const goal = { kind: "goal", period, slot: 0, title: period, mark: "✓" };
  assert.equal((await write(`goal-${period}-0`, goal, 0)).status, 200);
}
assert.equal((await write(id, event, 0)).status, 200);
assert.equal((await fetch(summaryUrl)).status, 401);
const summary = await (
  await fetch(summaryUrl, { headers: identity(owner) })
).json();
assert.deepEqual(summary.map((row) => row.data.period).sort(), [
  "2032-01",
  "2032-12",
]);
assert.deepEqual(
  await (
    await fetch(summaryUrl, { headers: identity(owner + "-other") })
  ).json(),
  [],
);
for (const period of periods) {
  const lookup = new URL(
    "/api/diary?month=" + (period.length === 4 ? period + "-01" : period),
    base,
  );
  const rows = await (await fetch(lookup, { headers: identity(owner) })).json();
  const goal = rows.find((r) => r.id === `goal-${period}-0`);
  assert.equal((await write(goal.id, null, goal.version)).status, 200);
}
const remaining = (await read()).find((row) => row.id === id);
assert.equal((await write(id, null, remaining.version)).status, 200);
const span = { ...event, day: "2032-01-30", endDay: "2032-03-01" };
assert.equal((await write(id, span, 0)).status, 200);
for (const month of ["2032-01", "2032-02", "2032-03", "2032-04"]) {
  const response = await fetch(new URL("/api/diary?month=" + month, base), {
    headers: identity(owner),
  });
  assert.equal(response.status, 200);
  const rows = await response.json();
  assert.equal(
    rows.some((r) => r.id === id),
    month !== "2032-04",
  );
}
const [storedSpan] = await read();
assert.equal(
  (await write(id, { ...span, endDay: "2032-01-29" }, storedSpan.version))
    .status,
  400,
);
assert.equal(
  (
    await write(
      id,
      { ...span, day: "2032-05-01", endDay: "2032-06-01" },
      storedSpan.version,
    )
  ).status,
  200,
);
assert.deepEqual(await read(), []);
const may = await (
  await fetch(new URL("/api/diary?month=2032-05", base), {
    headers: identity(owner),
  })
).json();
assert.equal((await write(id, null, may[0].version)).status, 200);
const todoId = "todo-" + Date.now() + "-" + randomUUID();
const todo = { kind: "todo", day: "2032-02-29", title: "매일 할 일", mark: "" };
assert.equal((await write(todoId, todo, 0)).status, 200);
let [task] = await read();
assert.deepEqual(task.data, todo);
assert.deepEqual(await read(owner + "-other"), []);
assert.equal(
  (await write(todoId, { ...todo, mark: "?" }, task.version)).status,
  400,
);
for (const mark of ["✓", "△", "×", ""]) {
  assert.equal(
    (await write(todoId, { ...todo, mark }, task.version)).status,
    200,
  );
  [task] = await read();
  assert.equal(task.data.mark, mark);
}
assert.equal((await write(todoId, null, task.version)).status, 200);

const tomorrowUrl = new URL("/api/diary?month=2032-03", base);
async function readTomorrow() {
  const response = await fetch(tomorrowUrl, { headers: identity(owner) });
  assert.equal(response.status, 200);
  return response.json();
}
async function copyTodos() {
  const response = await fetch(url, {
    method: "POST",
    headers: { ...identity(owner), "content-type": "application/json" },
    body: JSON.stringify({ action: "rolloverTodos", day: todo.day }),
  });
  assert.equal(response.status, 200);
  return (await response.json()).copied;
}
const copyFixtures = [
  { ...todo, mark: "△", title: "부분 완료", order: 1 },
  { ...todo, mark: "×", title: "미완료", order: 2 },
  { ...todo, mark: "", title: "마지막으로 표시할 일" },
  { ...todo, day: "2032-03-01", mark: "✓", title: "다음 날 기존 할 일", order: 5 },
];
const copyIds = [];
for (const fixture of copyFixtures) {
  const key = `todo-${Date.now()}-${randomUUID()}`;
  assert.equal((await write(key, fixture, 0)).status, 200);
  copyIds.push(key);
}
const nextDayBefore = await readTomorrow();
assert.equal(await copyTodos(), 0);
assert.deepEqual(await readTomorrow(), nextDayBefore);
const pendingTask = (await read()).find((record) => record.id === copyIds[2]);
assert.equal((await write(pendingTask.id, { ...pendingTask.data, mark: "✓" }, pendingTask.version)).status, 200);
const originalTasks = await read();
assert.deepEqual((await Promise.all([copyTodos(), copyTodos()])).sort(), [0, 2]);
assert.deepEqual(await read(), originalTasks);
const nextDayAfter = (await readTomorrow()).sort((a, b) => a.data.order - b.data.order);
assert.equal(nextDayAfter.length, 3);
assert.deepEqual(nextDayAfter[0], nextDayBefore[0]);
for (const [index, copy] of nextDayAfter.slice(1).entries()) {
  assert.notEqual(copy.id, copyIds[index]);
  assert.deepEqual(copy.data, {
    ...copyFixtures[index], day: "2032-03-01", mark: "", order: 6 + index, copiedFrom: copyIds[index],
  });
  assert.equal((await write(copy.id, { ...copy.data, mark: "✓" }, copy.version)).status, 200);
}
assert.equal(await copyTodos(), 0);
for (const record of [...originalTasks, ...await readTomorrow()]) {
  assert.equal((await write(record.id, null, record.version)).status, 200);
}

const weekUrl = new URL("/api/diary?week=2032-01-01", base);
const weekTasks = ["2031-12-28", "2031-12-29", "2032-01-04", "2032-01-05"];
const weeklyFixtures = [];
for (const day of weekTasks) {
  for (const data of [{ ...todo, day }, { kind: "note", day, text: day }]) {
    const fixtureId = data.kind === "todo" ? `todo-${Date.now()}-${randomUUID()}` : `note-${day}`;
    const saved = await write(fixtureId, data, 0);
    assert.equal(saved.status, 200);
    weeklyFixtures.push({ id: fixtureId, version: (await saved.json()).version });
  }
}
const overallId = `todo-${Date.now()}-${randomUUID()}`;
const overall = { ...todo, day: "2031-12-29", title: "This week", weekly: true };
assert.equal((await write(overallId, { ...overall, day: "2031-12-30" }, 0)).status, 400);
const overallWrite = await write(overallId, overall, 0);
assert.equal(overallWrite.status, 200);
weeklyFixtures.push({ id: overallId, version: (await overallWrite.json()).version });
const overallNoteId = "week-note-" + overall.day;
const overallNote = { kind: "week-note", day: overall.day, text: "이번 주 메모\n자유롭게 작성" };
assert.equal((await write("note-" + overall.day, overallNote, 0)).status, 400);
assert.equal((await write("week-note-2031-12-30", { ...overallNote, day: "2031-12-30" }, 0)).status, 400);
assert.equal((await write(overallNoteId, overallNote, 0)).status, 200);
assert.equal((await fetch(weekUrl)).status, 401);
assert.deepEqual(await (await fetch(weekUrl, { headers: identity(owner + "-other") })).json(), []);
const weekly = await (await fetch(weekUrl, { headers: identity(owner) })).json();
assert.deepEqual(weekly.find((r) => r.id === overallId)?.data, overall);
const savedOverall = weekly.find((record) => record.id === overallNoteId);
assert.deepEqual(savedOverall?.data, overallNote);
assert.deepEqual(weekly.filter((r) => r.id !== overallId && r.id !== overallNoteId).map((r) => `${r.data.day}:${r.data.kind}`).sort(), [
  "2031-12-29:note", "2031-12-29:todo", "2032-01-04:note", "2032-01-04:todo",
]);
const nextWeek = await (await fetch(new URL("/api/diary?week=2032-01-05", base), { headers: identity(owner) })).json();
assert.ok(nextWeek.every((r) => r.id !== overallId && r.id !== overallNoteId));
assert.equal((await write(overallNoteId, { ...overallNote, text: "" }, savedOverall.version)).status, 200);
const clearedOverall = (await (await fetch(weekUrl, { headers: identity(owner) })).json())
  .find((record) => record.id === overallNoteId);
assert.equal(clearedOverall?.data.text, "");
weeklyFixtures.push(clearedOverall);
for (const fixture of weeklyFixtures) {
  assert.equal((await write(fixture.id, null, fixture.version)).status, 200);
}
const series = {
  ...event,
  day: "2031-12-29",
  repeat: { frequency: "weekly", count: 8 },
};
assert.equal((await write(id, series, 0)).status, 200);
const [inFebruary] = await read();
assert.deepEqual(inFebruary.data, series);
assert.deepEqual(await read(owner + "-other"), []);
assert.equal(
  (
    await write(
      id,
      { ...series, repeat: { frequency: "weekly", count: 1 } },
      inFebruary.version,
    )
  ).status,
  200,
);
assert.deepEqual(await read(), []);
const initialMonth = new URL("/api/diary?month=2031-12", base);
const [shortened] = await (
  await fetch(initialMonth, { headers: identity(owner) })
).json();
assert.equal(
  (
    await write(
      id,
      { ...series, repeat: { frequency: "yearly", count: null } },
      shortened.version,
    )
  ).status,
  200,
);
const nextYear = new URL("/api/diary?month=2032-12", base);
const [annual] = await (
  await fetch(nextYear, { headers: identity(owner) })
).json();
assert.equal(annual.id, id);
assert.equal((await write(id, null, annual.version)).status, 200);
assert.deepEqual(
  await (await fetch(nextYear, { headers: identity(owner) })).json(),
  [],
);
console.log(
  "Passed: authentication, isolation, concurrent writes, recurrence, goal limits, daily and weekly to-dos, and next-day copies.",
);
