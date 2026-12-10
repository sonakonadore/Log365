import {
  calendarDays,
  palette,
  shift,
  validDay,
  validMonth,
  type EventItem,
} from "../diary.ts";

export const zone = "Asia/Seoul";
// Google has one green ID for the two greens in the Log365 palette.
const googleColorIds: readonly string[] = ["11", "6", "5", "10", "10", "2", "7", "9", "1", "3", "4", "8", "6", "8"];
// Custom Log365 shades sharing a native Google color need an explicit marker.
const customColorIds = [3, 12, 13];
function customColorIndex(raw: WireEvent) {
  const marker = raw.extendedProperties?.private?.log365Color;
  return customColorIds.find(id => marker === String(id) && raw.colorId === googleColorIds[id]);
}
function googleColorIndex(colorId?: string | null) {
  const index = googleColorIds.slice(0, 12).lastIndexOf(colorId ?? "");
  return index === -1 ? null : index;
}
export function googleFilterColor(fields: Pick<EventFields, "colorId" | "filterColor">) {
  return fields.filterColor === undefined ? googleColorIndex(fields.colorId) : fields.filterColor;
}
export type EventFields = {
  colorId?: string | null;
  filterColor?: number | null;
  title: string;
  allDay: boolean;
  day: string;
  endDay: string;
  start: string;
  end: string;
};
export type GoogleEvent = EventFields & {
  calendarId: string;
  eventId: string;
  etag: string;
  readOnly: boolean;
  deleteRestricted?: true;
  recurringInstance?: true;
  endTimeUnspecified?: true;
};
export type DisplayEvent = EventItem & { google?: GoogleEvent };
type Boundary = { date?: string; dateTime?: string; timeZone?: string };
export type WireEvent = {
  id: string;
  etag: string;
  summary?: string;
  colorId?: string;
  status?: string;
  start: Boundary;
  end: Boundary;
  recurringEventId?: string;
  recurrence?: string[];
  attendees?: unknown[];
  attendeesOmitted?: boolean;
  organizer?: { self?: boolean };
  guestsCanModify?: boolean;
  locked?: boolean;
  endTimeUnspecified?: boolean;
  eventType?: string;
  extendedProperties?: { private?: Record<string, string> };
};
export class CalendarError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}
export const connectionMessages = {
  connected:
    "Google 계정 연결 완료 · 설정 → Google Calendar에서 대상 캘린더를 선택해 주세요.",
  session:
    "Log365 로그인이나 연결 요청이 만료됐어요. 같은 브라우저에서 다시 연결해 주세요.",
  denied: "Google 승인이 취소됐어요. 설정에서 다시 연결할 수 있어요.",
  permissions:
    "Google Calendar 연결에는 캘린더 목록 조회와 소유한 일정 편집 권한이 모두 필요해요.",
  grant:
    "Google이 연결 요청을 승인하지 않았어요. 설정에서 새 연결을 시작해 주세요.",
  offline:
    "Google에서 장기 연결 권한을 받지 못했어요. 설정에서 다시 연결해 주세요.",
  network: "Log365 서버에서 Google 인증 서버에 연결하지 못했어요.",
  failed: "Google 연결을 완료하지 못했어요. 설정에서 다시 시도해 주세요.",
} as const;
export type ConnectionResult = keyof typeof connectionMessages;
const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
export function adjustEndAfterStart(fields: EventFields): EventFields {
  if (!validDay(fields.day)) return fields;
  if (fields.allDay) {
    return fields.endDay < fields.day ? { ...fields, endDay: fields.day } : fields;
  }
  if (!clock.test(fields.start) || !clock.test(fields.end) ||
      fields.day + fields.start < fields.endDay + fields.end) return fields;

  const hour = Number(fields.start.slice(0, 2)) + 1;
  return {
    ...fields,
    endDay: hour === 24 ? shift(fields.day, 1) : fields.day,
    end: String(hour % 24).padStart(2, "0") + fields.start.slice(2),
  };
}
export function validateFields(fields: EventFields, original?: GoogleEvent) {
  if (
    !fields ||
    typeof fields.title !== "string" ||
    !fields.title.trim() ||
    fields.title.length > 256 ||
    typeof fields.allDay !== "boolean" ||
    !validDay(fields.day) ||
    !validDay(fields.endDay) ||
    fields.endDay < fields.day
  )
    throw new CalendarError(400, "제목과 날짜를 확인해 주세요.");
  if ((fields.colorId != null && googleColorIndex(fields.colorId) === null) ||
      (fields.filterColor != null && (!Number.isInteger(fields.filterColor) ||
        fields.filterColor < 0 || fields.filterColor >= palette.length)))
    throw new CalendarError(400, "Google 일정 색상을 확인해 주세요.");
  const keepExistingTimes =
    original && !original.allDay &&
    fields.day === original.day && fields.endDay === original.endDay &&
    fields.start === original.start && fields.end === original.end;
  if (
    !fields.allDay &&
    (typeof fields.start !== "string" ||
      typeof fields.end !== "string" ||
      !clock.test(fields.start) ||
      !clock.test(fields.end) ||
      (!keepExistingTimes && fields.day + fields.start >= fields.endDay + fields.end))
  )
    throw new CalendarError(400, "종료 시각은 시작 시각보다 늦어야 해요.");
}
const seoul = new Intl.DateTimeFormat("sv-SE", {
  timeZone: zone,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
function local(boundary: Boundary) {
  if (boundary.date && validDay(boundary.date)) return [boundary.date, ""];
  const iso = boundary.dateTime ?? "";
  if (!/(Z|[+-]\d\d:\d\d)$/i.test(iso) || !Number.isFinite(Date.parse(iso)))
    throw new CalendarError(502, "Google 일정의 시간대를 읽을 수 없어요.");
  return seoul.format(new Date(iso)).split(" ");
}
export function projectEvent(calendarId: string, raw: WireEvent): GoogleEvent {
  const [day, start] = local(raw.start),
    [until, end] = local(raw.end);
  const allDay = Boolean(raw.start.date);
  const hasGuests = Boolean(raw.attendees?.length || raw.attendeesOmitted);
  const canEditDetails = raw.organizer?.self === true || raw.guestsCanModify === true ||
    (!raw.organizer && !hasGuests);
  return {
    calendarId,
    colorId: googleColorIndex(raw.colorId) === null ? undefined : raw.colorId,
    filterColor: customColorIndex(raw),
    eventId: raw.id,
    etag: raw.etag,
    title: raw.summary || "(제목 없음)",
    day,
    start,
    allDay,
    end,
    endDay: allDay ? shift(until, -1) : until,
    recurringInstance: raw.recurringEventId ? true : undefined,
    endTimeUnspecified: raw.endTimeUnspecified ? true : undefined,
    deleteRestricted: hasGuests || raw.recurringEventId || raw.endTimeUnspecified ||
      (raw.organizer && raw.organizer.self !== true) ? true : undefined,
    readOnly: Boolean(
      raw.recurrence?.length ||
        raw.locked ||
        !raw.etag ||
        !canEditDetails ||
        (raw.eventType && raw.eventType !== "default"),
    ),
  };
}
export function displayEvent(event: GoogleEvent): DisplayEvent {
  const last =
    !event.allDay && event.end === "00:00" && event.endDay > event.day
      ? shift(event.endDay, -1)
      : event.endDay;
  return {
    id: "google:" + JSON.stringify([event.calendarId, event.eventId]),
    version: 0,
    google: event,
    data: {
      kind: "event",
      day: event.day,
      endDay: last,
      title: event.title,
      time: event.start,
      color: googleFilterColor(event) ?? 7,
    },
  };
}
export function eventAccent(event: DisplayEvent) {
  return palette[event.data.color];
}
export function eventBody(f: EventFields, original?: GoogleEvent) {
  validateFields(f, original);
  type WriteBoundary = {
    date?: string | null;
    dateTime?: string | null;
    timeZone?: string | null;
  };
  const body: {
    colorId?: string | null;
    extendedProperties?: { private: { log365Color: string | null } };
    summary?: string;
    start?: WriteBoundary;
    end?: WriteBoundary;
    endTimeUnspecified?: false;
  } = {};
  function boundary(day: string, time: string): WriteBoundary {
    const changingType = original && original.allDay !== f.allDay;
    if (f.allDay)
      return {
        date: day,
        ...(changingType ? { dateTime: null, timeZone: null } : {}),
      };
    return {
      dateTime: day + "T" + time + ":00",
      timeZone: zone,
      ...(changingType ? { date: null } : {}),
    };
  }
  const colorId = f.filterColor === undefined ? f.colorId
    : f.filterColor === null ? null : googleColorIds[f.filterColor];
  const colorChanged = colorId !== undefined && colorId !== (original?.colorId ?? null);
  if (colorChanged) body.colorId = colorId;
  if (f.filterColor != null && customColorIds.includes(f.filterColor) && original?.filterColor !== f.filterColor) {
    body.extendedProperties = { private: { log365Color: String(f.filterColor) } };
  } else if (original?.filterColor != null && customColorIds.includes(original.filterColor) &&
      (f.filterColor !== undefined || colorChanged) && f.filterColor !== original.filterColor &&
      (f.filterColor == null || !customColorIds.includes(f.filterColor))) {
    body.extendedProperties = { private: { log365Color: null } };
  }
  if (!original || f.title !== original.title) body.summary = f.title.trim();
  if (
    !original ||
    f.allDay !== original.allDay ||
    f.day !== original.day ||
    f.start !== original.start
  )
    body.start = boundary(f.day, f.start);
  if (
    !original ||
    f.allDay !== original.allDay ||
    f.endDay !== original.endDay ||
    f.end !== original.end
  ) {
    body.end = boundary(f.allDay ? shift(f.endDay, 1) : f.endDay, f.end);
    if (original?.endTimeUnspecified) body.endTimeUnspecified = false;
  }
  return body;
}
export function windowFor(month: string) {
  if (!validMonth(month)) throw new CalendarError(400, "달을 확인해 주세요.");
  const days = calendarDays(month);
  return {
    timeMin: days[0] + "T00:00:00+09:00",
    timeMax: shift(days[days.length - 1], 1) + "T00:00:00+09:00",
  };
}
