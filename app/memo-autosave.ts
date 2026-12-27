"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Entry, Item } from "../lib/diary";
import { RecordSaveError, saveRecord } from "./editor";

type Memo = Extract<Entry, { kind: "note" | "week-note" }>;
type MemoSaved = (item: Pick<Item, "id" | "version">, data: Memo | null, version: number) => void;
type Draft = {
  text: string;
  savedText: string;
  version: number;
  timer?: number;
  sending?: string;
  error?: string;
  conflict?: boolean;
};

export function useMemoAutosave(day: string, savedText: string, version: number, onSaved: MemoSaved, kind: Memo["kind"] = "note") {
  const pending = useRef(new Map<string, Draft>());
  const composing = useRef("");
  const saved = useRef(onSaved);
  saved.current = onSaved;
  const [, render] = useState(0);
  const hasPending = pending.current.size > 0;

  const save = useCallback(async (date: string): Promise<void> => {
    const draft = pending.current.get(date);
    if (!draft) return;
    window.clearTimeout(draft.timer);
    draft.timer = undefined;
    if (draft.sending !== undefined || draft.error || composing.current === date) return;

    const text = draft.text.trim() ? draft.text : "";
    if (text === draft.savedText) {
      pending.current.delete(date);
      render(value => value + 1);
      return;
    }

    draft.sending = draft.text;
    render(value => value + 1);
    const item = { id: kind + "-" + date, version: draft.version };
    // Keep a cleared overall memo so it doesn't fall back to the old task list.
    const data = text || kind === "week-note" ? { kind, day: date, text } : null;
    try {
      const result = await saveRecord(item, data, { keepalive: true });
      if (!Number.isSafeInteger(result.version)) throw new Error("저장 결과를 확인하지 못했어요.");
      draft.version = result.version;
      draft.savedText = text;
      saved.current(item, data, result.version);
      if (draft.text === draft.sending) {
        window.clearTimeout(draft.timer);
        pending.current.delete(date);
      }
    } catch (error) {
      draft.conflict = error instanceof RecordSaveError && error.status === 409;
      draft.error = draft.conflict
        ? "다른 기기에서 메모가 바뀌었어요. 작성한 내용은 이 탭에 남아 있어요."
        : "메모를 저장하지 못했어요. 연결을 확인해 주세요.";
    } finally {
      draft.sending = undefined;
      render(value => value + 1);
    }
    if (pending.current.has(date) && !draft.timer && !draft.error && composing.current !== date) {
      void save(date);
    }
  }, [kind]);

  useEffect(() => {
    const flush = () => { for (const date of pending.current.keys()) void save(date); };
    const onVisibility = () => { if (document.hidden) flush(); };
    const onOnline = () => {
      for (const [date, draft] of pending.current) {
        if (draft.conflict) continue;
        draft.error = undefined;
        void save(date);
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flush);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("online", onOnline);
      for (const draft of pending.current.values()) window.clearTimeout(draft.timer);
    };
  }, [save]);

  useEffect(() => {
    if (!hasPending) return;
    const onLeave = (event: BeforeUnloadEvent) => {
      for (const date of pending.current.keys()) void save(date);
      if ([...pending.current.values()].some(draft => draft.sending !== draft.text)) {
        event.preventDefault();
        event.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onLeave);
    return () => window.removeEventListener("beforeunload", onLeave);
  }, [hasPending, save]);

  const draft = pending.current.get(day);
  function change(text: string) {
    const next = pending.current.get(day) ?? { text, savedText, version };
    pending.current.set(day, next);
    next.text = text;
    if (!next.conflict) next.error = undefined;
    window.clearTimeout(next.timer);
    next.timer = composing.current === day ? undefined : window.setTimeout(() => void save(day), 650);
    render(value => value + 1);
  }

  return {
    text: draft?.text ?? savedText,
    pending: !!draft,
    error: draft?.error,
    retry: draft?.error && !draft.conflict ? () => { draft.error = undefined; void save(day); } : undefined,
    change,
    flush: () => void save(day),
    beginComposition: () => { composing.current = day; },
    endComposition: (text: string) => { composing.current = ""; change(text); },
  };
}
