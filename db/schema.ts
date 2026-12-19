import {
  integer,
  foreignKey,
  index,
  primaryKey,
  sqliteTable,
  text,
} from "drizzle-orm/sqlite-core";

export const records = sqliteTable(
  "diary_records",
  {
    owner: text("owner").notNull(),
    id: text("id").notNull(),
    period: text("period").notNull(),
    content: text("content").notNull(),
    version: integer("version").notNull(),
  },
  (row) => [primaryKey({ columns: [row.owner, row.id] })],
);

export const pushState = sqliteTable("push_state", {
  name: text("name").primaryKey(),
  value: text("value").notNull(),
});
export const pushDevices = sqliteTable(
  "push_devices",
  {
    id: text("id").primaryKey(),
    owner: text("owner").notNull(),
    subscription: text("subscription").notNull(),
    created: integer("created").notNull(),
  },
  (t) => [index("push_devices_owner").on(t.owner)],
);
export const pushDeliveries = sqliteTable(
  "push_deliveries",
  {
    device: text("device").notNull(),
    event: text("event").notNull(),
    occurrence: text("occurrence").notNull(),
    lease: integer("lease").notNull(),
    due: integer("due").notNull(),
    sent: integer("sent").notNull(),
  },
  (t) => [primaryKey({ columns: [t.device, t.event, t.occurrence] })],
);

export const googleLinks = sqliteTable("google_calendar_links", {
  owner: text("owner").primaryKey(),
  generation: text("generation").notNull(),
  tokens: text("tokens").notNull(),
  calendar: text("calendar"),
});

export const googleStates = sqliteTable("google_calendar_states", {
  owner: text("owner").primaryKey(),
  digest: text("digest").notNull(),
  verifier: text("verifier").notNull(),
  expires: integer("expires").notNull(),
});

export const shareProfiles = sqliteTable("share_profiles", {
  owner: text("owner").primaryKey().notNull(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
});

export const shareFriends = sqliteTable("share_friends", {
  first: text("first").notNull(),
  second: text("second").notNull(),
  requester: text("requester").notNull(),
  accepted: integer("accepted").notNull().default(0),
}, (t) => [
  primaryKey({ columns: [t.first, t.second] }),
  index("share_friends_second").on(t.second),
]);

export const shareCalendars = sqliteTable("share_calendars", {
  id: text("id").primaryKey().notNull(),
  revision: integer("revision").notNull().default(1),
  state: text("state").notNull(),
});

export const groupDiaryEntries = sqliteTable("group_diary_entries", {
  groupId: text("group_id").notNull().references(() => shareCalendars.id, { onDelete: "cascade" }),
  day: text("day").notNull(),
  author: text("author").notNull(),
  content: text("content").notNull(),
  version: text("version").notNull(),
}, (t) => [primaryKey({ columns: [t.groupId, t.day, t.author] })]);

export const groupDiaryPushJobs = sqliteTable("group_diary_push_jobs", {
  entryVersion: text("entry_version").notNull(),
  device: text("device").notNull(),
  recipient: text("recipient").notNull(),
  groupId: text("group_id").notNull(),
  day: text("day").notNull(),
  author: text("author").notNull(),
  created: integer("created").notNull(),
  lease: integer("lease").notNull().default(0),
}, (t) => [
  primaryKey({ columns: [t.entryVersion, t.device] }),
  foreignKey({
    columns: [t.groupId, t.day, t.author],
    foreignColumns: [groupDiaryEntries.groupId, groupDiaryEntries.day, groupDiaryEntries.author],
  }).onDelete("cascade"),
  index("group_diary_push_jobs_created").on(t.created),
]);

export const googleCalendarWelcome = sqliteTable("google_calendar_welcome", {
  owner: text("owner").primaryKey().notNull(),
});

export const sharePrivateEvents = sqliteTable("share_private_events", {
  owner: text("owner").notNull(),
  event: text("event").notNull(),
}, (t) => [primaryKey({ columns: [t.owner, t.event] })]);

export const shareFriendAttempts = sqliteTable("share_friend_attempts", {
  owner: text("owner").primaryKey().notNull(),
  hour: integer("hour").notNull(),
  attempts: integer("attempts").notNull(),
});
