import {
  buildPushPayload,
  type PushSubscription,
  type VapidKeys,
} from "@block65/webcrypto-web-push";
import { minute, reminderDue } from "./reminder-time.ts";
import type { DiaryEvent } from "./diary.ts";

const subject = "https://github.com/sonakonadore/Log365";
const encode = (bytes: ArrayBuffer) => Buffer.from(bytes).toString("base64url");

export async function vapidKeys(db: D1Database) {
  const existing = () =>
    db
      .prepare("SELECT value FROM push_state WHERE name='vapid'")
      .first<string>("value");
  let value = await existing();
  if (!value) {
    const pair = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      true,
      ["sign", "verify"],
    );
    const privateKey = (await crypto.subtle.exportKey("jwk", pair.privateKey))
      .d;
    const publicKey = encode(
      await crypto.subtle.exportKey("raw", pair.publicKey),
    );
    await db
      .prepare("INSERT OR IGNORE INTO push_state(name,value) VALUES('vapid',?)")
      .bind(JSON.stringify({ publicKey, privateKey }))
      .run();
    value = await existing();
  }
  return { ...JSON.parse(value!), subject } as VapidKeys;
}

export function validDevice(sub?: PushSubscription): sub is PushSubscription {
  if (
    !sub ||
    typeof sub.endpoint !== "string" ||
    sub.endpoint.length > 2048 ||
    !sub.keys ||
    !/^[\w-]{22}$/.test(sub.keys.auth) ||
    !/^[\w-]{87}$/.test(sub.keys.p256dh)
  )
    return false;
  try {
    const url = new URL(sub.endpoint);
    return (
      url.protocol === "https:" &&
      !url.username &&
      !url.password &&
      !url.port &&
      !url.hash &&
      (url.hostname === "fcm.googleapis.com" ||
        url.hostname.endsWith(".push.apple.com") ||
        url.hostname === "push.apple.com" ||
        url.hostname.endsWith(".push.services.mozilla.com") ||
        url.hostname.endsWith(".notify.windows.com"))
    );
  } catch {
    return false;
  }
}
export async function deviceId(endpoint: string) {
  return encode(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint)),
  );
}

type PushPayload = Parameters<typeof buildPushPayload>[0];

async function sendPush(payload: PushPayload, subscription: PushSubscription, keys: VapidKeys) {
  const request = await buildPushPayload(payload, subscription, keys);
  return fetch(subscription.endpoint, {
    ...request,
    redirect: "error",
    signal: AbortSignal.timeout(10000),
  });
}

type DiaryPushJob = {
  entry_version: string;
  device: string;
  recipient: string;
  group_id: string;
  day: string;
  subscription: string;
  title: string;
  name: string;
};
const diaryPushLifetime = 60 * minute;

export async function dispatchGroupDiaryPush(db: D1Database, entryVersion?: string, now = Date.now()) {
  const newerThan = now - diaryPushLifetime;
  const { results: jobs } = await db.prepare(`SELECT j.entry_version, j.device, j.recipient,
      j.group_id, j.day, d.subscription, json_extract(g.state, '$.title') AS title, p.name
    FROM group_diary_push_jobs j
    JOIN push_devices d ON d.id = j.device AND d.owner = j.recipient
    JOIN share_calendars g ON g.id = j.group_id
    JOIN share_profiles p ON p.owner = j.author
    WHERE j.created > ? AND j.lease <= ?
    AND EXISTS (SELECT 1 FROM json_each(g.state, '$.members') WHERE value = j.recipient)
    ${entryVersion ? "AND j.entry_version = ?" : ""}
    ORDER BY j.created LIMIT 12`).bind(newerThan, now, ...(entryVersion ? [entryVersion] : [])).all<DiaryPushJob>();
  if (!entryVersion) {
    await db.prepare("DELETE FROM group_diary_push_jobs WHERE created <= ?").bind(newerThan).run();
  }
  if (!jobs.length) return;

  const keys = await vapidKeys(db);
  await Promise.all(jobs.map(async job => {
    const lease = now + 2 * minute;
    const claim = await db.prepare(`UPDATE group_diary_push_jobs SET lease = ?
      WHERE entry_version = ? AND device = ? AND lease <= ?
      AND EXISTS (SELECT 1 FROM push_devices
        WHERE id = ? AND owner = ? AND subscription = ?)
      AND EXISTS (SELECT 1 FROM share_calendars g, json_each(g.state, '$.members') m
        WHERE g.id = group_diary_push_jobs.group_id AND m.value = group_diary_push_jobs.recipient)`)
      .bind(lease, job.entry_version, job.device, now, job.device, job.recipient, job.subscription).run();
    if (!claim.meta.changes) return;

    const removeJob = () => db.prepare(
      "DELETE FROM group_diary_push_jobs WHERE entry_version = ? AND device = ? AND lease = ?",
    ).bind(job.entry_version, job.device, lease).run();
    try {
      const subscription = JSON.parse(job.subscription) as PushSubscription;
      if (!validDevice(subscription)) {
        await removeJob();
        return;
      }
      const response = await sendPush({
        data: {
          title: "Log365 · 그룹 다이어리",
          body: `${job.name || "그룹원"}님이 ‘${job.title}’에 다이어리를 적었어요. 확인해보세요!`,
          day: job.day,
          group: job.group_id,
          tag: "group-diary-" + job.entry_version,
        },
        options: { ttl: 3600, urgency: "normal" },
      }, subscription, keys);
      if (response.status === 404 || response.status === 410) {
        await db.prepare("DELETE FROM push_devices WHERE id = ? AND owner = ? AND subscription = ?")
          .bind(job.device, job.recipient, job.subscription).run();
        await removeJob();
      } else if (response.ok) {
        await removeJob();
      } else {
        console.warn("Group diary push service status", response.status);
      }
    } catch {
      console.warn("Group diary push will retry");
    }
  }));
}

export async function dispatchReminders(
  db: D1Database,
  source: "worker" | "github",
  now = Date.now(),
) {
  // Heartbeats contain only the last scheduler timestamp.
  await db
    .prepare(
      "INSERT INTO push_state(name,value) VALUES(?,?) ON CONFLICT(name) DO UPDATE SET value=excluded.value",
    )
    .bind("tick-" + source, String(now))
    .run();
  const windowStart = now - 15 * minute;
  const { results } = await db
    .prepare(
      `SELECT r.owner,r.id,r.version,r.content FROM diary_records r
    WHERE json_type(r.content,'$.reminder')='object' AND r.owner IN (SELECT owner FROM push_devices)`,
    )
    .all<{ id: string; owner: string; version: number; content: string }>();
  let nextDue = Infinity;
  let keys: VapidKeys | undefined;
  for (const row of results) {
    const event = JSON.parse(row.content) as DiaryEvent;
    if (source === "github") {
      const nextMinute = (Math.floor(now / minute) + 1) * minute;
      const upcoming = reminderDue(event, now + 5 * minute, nextMinute);
      if (upcoming) nextDue = Math.min(nextDue, upcoming.due);
    }
    const match = reminderDue(event, now, Math.max(windowStart, row.version));
    if (!match) continue;
    const { results: devices } = await db
      .prepare(
        "SELECT id,subscription FROM push_devices WHERE owner=? AND created<?",
      )
      .bind(row.owner, match.due + minute)
      .all<{ id: string; subscription: string }>();
    for (const device of devices) {
      const args = [device.id, row.id, match.day];
      const claim = await db
        .prepare(
          `INSERT INTO push_deliveries(device,event,occurrence,lease,due,sent)
        SELECT ?,?,?,?,?,0 WHERE EXISTS(SELECT 1 FROM diary_records WHERE owner=? AND id=? AND version=?)
        AND EXISTS(SELECT 1 FROM push_devices WHERE id=? AND owner=?)
        ON CONFLICT(device,event,occurrence) DO UPDATE SET lease=excluded.lease,due=excluded.due
        WHERE sent=0 AND lease<=?`,
        )
        .bind(
          ...args,
          now + 2 * minute,
          match.due,
          row.owner,
          row.id,
          row.version,
          device.id,
          row.owner,
          now,
        )
        .run();
      if (!claim.meta.changes) continue;
      const sub = JSON.parse(device.subscription) as PushSubscription;
      if (!validDevice(sub)) continue;
      keys ??= await vapidKeys(db);
      const body = match.day + " · " + (event.time || "종일");
      try {
        const res = await sendPush({
          data: {
            title: event.title,
            body,
            day: match.day,
            tag: row.id + "-" + match.day,
          },
          options: { ttl: 300, urgency: "high" },
        }, sub, keys);
        if (res.ok)
          await db
            .prepare(
              "UPDATE push_deliveries SET sent=1 WHERE device=? AND event=? AND occurrence=?",
            )
            .bind(...args)
            .run();
        else if (res.status === 404 || res.status === 410)
          await db
            .prepare("DELETE FROM push_devices WHERE id=? AND owner=?")
            .bind(device.id, row.owner)
            .run();
        else console.warn("Push service status", res.status);
      } catch {
        console.warn("Push delivery will retry");
      }
    }
  }
  await db
    .prepare("DELETE FROM push_deliveries WHERE due<?")
    .bind(now - 2 * 86400000)
    .run();
  await dispatchGroupDiaryPush(db, undefined, now).catch(() => console.warn("Group diary push dispatch failed"));
  return Number.isFinite(nextDue)
    ? Math.max(1, Math.ceil((nextDue - Date.now()) / 1000))
    : null;
}
