import { asDate, shift } from "./diary.ts";

type Holiday = { day: string; name: string; substitute?: "weekend" | "sunday" };

const fixedHolidays = [
  ["01-01", "신정", undefined],
  ["03-01", "삼일절", "weekend"],
  ["05-05", "어린이날", "weekend"],
  ["06-06", "현충일", undefined],
  ["08-15", "광복절", "weekend"],
  ["10-03", "개천절", "weekend"],
  ["10-09", "한글날", "weekend"],
  ["12-25", "성탄절", "weekend"],
] as const;

// Election days and temporary holidays announced separately from the annual rules.
const extraHolidays: Holiday[] = [
  { day: "2023-10-02", name: "임시공휴일" },
  { day: "2024-04-10", name: "국회의원선거" },
  { day: "2024-10-01", name: "임시공휴일" },
  { day: "2025-01-27", name: "임시공휴일" },
  { day: "2025-06-03", name: "대통령선거" },
  { day: "2026-06-03", name: "지방선거" },
  { day: "2028-04-12", name: "국회의원선거" },
];

const lunarDate = new Intl.DateTimeFormat("en-US-u-ca-dangi", {
  timeZone: "Asia/Seoul",
  month: "numeric",
  day: "numeric",
});
const supportsKoreanLunarDates = lunarDate.resolvedOptions().calendar === "dangi";

export function koreanHolidays(year: string) {
  const dates = new Map<string, string[]>();
  // Use the modern substitute-holiday rules starting in 2023.
  if (year < "2023") return dates;

  const holidays: Holiday[] = fixedHolidays.map(([day, name, substitute]) =>
    ({ day: year + "-" + day, name, substitute }));
  // The 2026 amendments added Labor Day and Constitution Day.
  if (year >= "2026") {
    holidays.push(
      { day: year + "-05-01", name: "노동절", substitute: "weekend" },
      { day: year + "-07-17", name: "제헌절", substitute: "weekend" },
    );
  }
  if (supportsKoreanLunarDates) {
    for (let day = year + "-01-01"; day <= year + "-12-31"; day = shift(day, 1)) {
      // Use Korea time and skip intercalary months, which carry a 'bis' suffix.
      const lunar = lunarDate.format(new Date(day + "T03:00:00Z"));
      if (lunar === "4/8") {
        holidays.push({ day, name: "부처님오신날", substitute: "weekend" });
      } else if (lunar === "1/1" || lunar === "8/15") {
        const name = lunar === "1/1" ? "설날" : "추석";
        for (const offset of [-1, 0, 1]) {
          holidays.push({ day: shift(day, offset), name, substitute: "sunday" });
        }
      }
    }
  }

  for (const { day, name } of holidays) {
    dates.set(day, [...(dates.get(day) ?? []), name]);
  }
  const substituteDates = new Set<string>();
  for (const { day, substitute } of holidays) {
    if (!substitute) continue;
    const weekday = asDate(day).getDay();
    if (weekday === 0 || (weekday === 6 && substitute === "weekend") ||
        (weekday !== 0 && weekday !== 6 && dates.get(day)!.length > 1)) {
      substituteDates.add(day);
    }
  }
  for (const { day, name } of extraHolidays) {
    if (day.startsWith(year + "-")) dates.set(day, [...(dates.get(day) ?? []), name]);
  }
  for (const day of [...substituteDates].sort()) {
    let next = shift(day, 1);
    while (dates.has(next) || [0, 6].includes(asDate(next).getDay())) {
      next = shift(next, 1);
    }
    dates.set(next, ["대체공휴일"]);
  }
  return dates;
}
