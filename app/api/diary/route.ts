import { and, between, eq, inArray, like, or, sql } from "drizzle-orm";
import { getChatGPTUser } from "../../chatgpt-auth";
import { getDb } from "../../../db";
import { records } from "../../../db/schema";
import {
  calendarDays,
  occurrenceInRange,
  validEntry,
  validDay,
  validMonth,
  weekDays,
  periodFor,
  shift,
  type Entry,
} from "../../../lib/diary";

export const dynamic = "force-dynamic";
const reply = (value: unknown, status = 200) =>
  Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
export async function GET(request: Request) {
  const user = await getChatGPTUser();
  if (!user) return reply({ error: "로그인 후 이용해 주세요." }, 401);
  const params = new URL(request.url).searchParams;
  const year = params.get("goalYear");
  const week = params.get("week");
  const month = params.get("month");
  const valid = year !== null ? /^\d{4}$/.test(year) : week !== null ? validDay(week) : validMonth(month);
  if (!valid)
    return reply({ error: "날짜를 확인해 주세요." }, 400);
  let selection;
  const days = year === null && week === null && month ? calendarDays(month) : [];
  if (year !== null) {
    selection = or(
      eq(records.id, "settings"),
      like(records.id, `goal-${year}-__-%`),
    );
  } else if (week !== null) {
    const dates = weekDays(week);
    const start = dates[0], end = dates[6];
    selection = or(
      eq(records.id, "settings"),
      between(records.id, "note-" + start, "note-" + end),
      eq(records.id, "week-note-" + start),
      and(
        like(records.id, "todo-%"),
        inArray(records.period, [...new Set(dates.map((date) => date.slice(0, 7)))]),
        sql`json_extract(${records.content}, '$.day') between ${start} and ${end}`,
      ),
    );
  } else {
    selection = or(
      between(records.id, "note-" + days[0], "note-" + days[days.length - 1]),
      inArray(records.period, [month!, month!.slice(0, 4), "settings"]),
      and(
        like(records.id, "event-%"),
        sql`json_extract(${records.content}, '$.day') <= ${days[days.length - 1]}`,
        or(
          sql`json_extract(${records.content}, '$.repeat.frequency') is not null`,
          sql`coalesce(json_extract(${records.content}, '$.endDay'), json_extract(${records.content}, '$.day')) >= ${days[0]}`,
        ),
      ),
    );
  }
  const rows = await getDb()
    .select()
    .from(records)
    .where(and(eq(records.owner, user.userId), selection));
  return reply(
    rows
      .map((r) => ({
        id: r.id,
        version: r.version,
        data: JSON.parse(r.content) as Entry,
      }))
      .filter(
        ({ data }) =>
          data.kind !== "event" ||
          !data.repeat ||
          occurrenceInRange(data, days[0], days[days.length - 1]),
      ),
  );
}
async function copyUnfinishedTodos(owner: string, day: unknown) {
  if (!validDay(day)) return reply({ error: "날짜를 확인해 주세요." }, 400);
  const nextDay = shift(day, 1);
  if (!validDay(nextDay)) return reply({ error: "다음 날짜를 확인해 주세요." }, 400);

  const dailyTodos = (date: string) => sql`
    owner = ${owner} AND period = ${date.slice(0, 7)} AND id LIKE 'todo-%'
    AND json_extract(content, '$.kind') = 'todo'
    AND json_extract(content, '$.day') = ${date}
    AND coalesce(json_extract(content, '$.weekly'), 0) = 0
  `;
  const taskOrder = sql`coalesce(json_extract(content, '$.order'), cast(substr(id, 6, 13) AS INTEGER))`;
  const now = Date.now();
  // Check the marks and existing copies atomically with the insert.
  const copies = await getDb().all<{ id: string }>(sql`
    WITH source AS MATERIALIZED (
      SELECT id, content, json_extract(content, '$.mark') AS mark, ${taskOrder} AS task_order
      FROM ${records}
      WHERE ${dailyTodos(day)}
    ), destination AS MATERIALIZED (
      SELECT json_extract(content, '$.copiedFrom') AS copied_from, ${taskOrder} AS task_order
      FROM ${records}
      WHERE ${dailyTodos(nextDay)}
    ), copying AS (
      SELECT id, content, row_number() OVER (ORDER BY task_order, id) AS position
      FROM source
      WHERE mark IN ('△', '×')
      AND NOT EXISTS (SELECT 1 FROM source WHERE coalesce(mark, '') NOT IN ('✓', '△', '×'))
      AND NOT EXISTS (SELECT 1 FROM destination WHERE copied_from = source.id)
    )
    INSERT INTO ${records} (owner, id, period, content, version)
    SELECT ${owner},
      printf('todo-%d-%s-%s-4%s-8%s-%s', ${now},
        lower(hex(randomblob(4))), lower(hex(randomblob(2))),
        substr(lower(hex(randomblob(2))), 2), substr(lower(hex(randomblob(2))), 2),
        lower(hex(randomblob(6)))),
      ${nextDay.slice(0, 7)},
      json_set(content, '$.day', ${nextDay}, '$.mark', '', '$.copiedFrom', id,
        '$.order', (SELECT coalesce(max(task_order), 0) FROM destination) + position),
      ${now}
    FROM copying
    RETURNING id
  `);
  return reply({ copied: copies.length });
}

export async function POST(request: Request) {
  const user = await getChatGPTUser();
  if (!user) return reply({ error: "로그인 후 이용해 주세요." }, 401);
  const origin = request.headers.get("origin");
  if (
    origin &&
    new URL(origin).host !== new URL(request.url).host &&
    new URL(origin).host !== request.headers.get("host")
  )
    return reply({ error: "잘못된 요청입니다." }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return reply({}, 415);
  const payload = (await request.json().catch(() => null)) as {
    action?: "rolloverTodos";
    day?: unknown;
    id: string;
    data: Entry | null;
    version: number;
  } | null;
  if (!payload) return reply({}, 400);
  if (payload.action === "rolloverTodos") return copyUnfinishedTodos(user.userId, payload.day);
  const { id, data, version } = payload;
  if (
    typeof id !== "string" ||
    id.length > 90 ||
    !Number.isSafeInteger(version) ||
    version < 0 ||
    (data === null ? version === 0 : !validEntry(id, data))
  )
    return reply({ error: "입력값을 확인해 주세요." }, 400);
  const db = getDb(),
    owner = user.userId;
  const match = and(
    eq(records.owner, owner),
    eq(records.id, id),
    eq(records.version, version),
  );
  let changed;
  if (data === null) {
    changed = await db
      .delete(records)
      .where(match)
      .returning({ version: records.version });
  } else {
    const values = {
      content: JSON.stringify(data),
      period: periodFor(data),
      version: Math.max(Date.now(), version + 1),
    };
    changed =
      version === 0
        ? await db
            .insert(records)
            .values({ owner, id, ...values })
            .onConflictDoNothing()
            .returning({ version: records.version })
        : await db
            .update(records)
            .set(values)
            .where(match)
            .returning({ version: records.version });
  }
  return changed.length
    ? reply({ ok: true, version: data === null ? 0 : changed[0].version })
    : reply(
        {
          error:
            "다른 기기에서 이 항목을 수정했습니다. 창을 닫고 최신 내용을 확인해 주세요.",
        },
        409,
      );
}
