import type { DiaryEvent } from "../diary.ts";

export type Scope = "none" | "all" | "colors" | "manual";
export type Rule = { scope: Scope; colors: number[]; events: string[] };
export type Person = { code: string; name: string };
export type Group = {
  id: string;
  revision: number;
  title: string;
  members: Person[];
  host: boolean;
  member: boolean;
  waiting?: { candidate: Person; candidates?: Person[]; names: string[]; canVote: boolean };
  rule: Rule;
};
export type ShareState = {
  me: Person;
  friends: Person[];
  incoming: Person[];
  outgoing: Person[];
  groups: Group[];
};
export type ShareEvent = {
  key: string;
  name?: string;
  source: "Log365" | "Google";
  private?: boolean;
  data: Pick<DiaryEvent, "kind" | "day" | "endDay" | "time" | "title" | "color" | "repeat">;
};
export type GroupDiaryEntry = {
  day: string;
  author: string;
  mine: boolean;
  text: string;
  version: string;
};
export const groupDiaryTextLimit = 6000;
export const maxShareMembers = 12;
export const noSharing: Rule = { scope: "none", colors: [], events: [] };
