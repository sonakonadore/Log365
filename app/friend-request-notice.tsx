"use client";
import { useEffect, useRef, useState } from "react";
import type { Person } from "../lib/share/types";

type Inbox = { requests: Person[]; notices: Person[] };
const emptyInbox: Inbox = { requests: [], notices: [] };

export function useFriendRequests(enabled: boolean, showNotices: boolean) {
  const [inbox, setInbox] = useState<Inbox>(emptyInbox);
  const reading = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!enabled) return;

    async function check() {
      if (document.hidden || reading.current) return;
      const controller = new AbortController();
      reading.current = controller;
      try {
        const response = await fetch("/api/share?op=incoming", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok && response.status !== 401) return;
        const requests = response.status === 401 ? [] : await response.json() as Person[];
        if (controller.signal.aborted) return;
        setInbox(previous => {
          const known = new Set(previous.requests.map(person => person.code));
          const visible = new Set(previous.notices.map(person => person.code));
          const notices = showNotices
            ? requests.filter(person => visible.has(person.code) || !known.has(person.code))
            : [];
          return { requests, notices };
        });
      } catch {
        // Keep the last known requests during a temporary connection failure.
      } finally {
        if (reading.current === controller) reading.current = null;
      }
    }

    void check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    const timer = window.setInterval(check, 15000);
    return () => {
      reading.current?.abort();
      reading.current = null;
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
      window.clearInterval(timer);
    };
  }, [enabled, showNotices]);

  return {
    ...(enabled ? inbox : emptyInbox),
    dismiss() { setInbox(previous => ({ ...previous, notices: [] })); },
    resolve(code: string) {
      reading.current?.abort();
      reading.current = null;
      setInbox(previous => ({
        requests: previous.requests.filter(person => person.code !== code),
        notices: previous.notices.filter(person => person.code !== code),
      }));
    },
  };
}

export function FriendRequestNotice({ notices, onOpen, onDismiss }: {
  notices: Person[];
  onOpen: () => void;
  onDismiss: () => void;
}) {
  const count = notices.length;
  const message = count === 1
    ? notices[0].name + "님이 친구 요청을 보냈어요."
    : count > 1 ? "친구 요청 " + count + "건이 왔어요." : "";
  return (
    <div className="friend-request-notice" data-visible={!!count || undefined}>
      <div className="friend-request-card">
        <p role="status" aria-atomic="true">{message}</p>
        {count > 0 && <>
          <button type="button" onClick={onOpen}>요청 보기</button>
          <button type="button" className="plain friend-request-dismiss" aria-label="친구 요청 알림 닫기"
            onClick={onDismiss}>×</button>
        </>}
      </div>
    </div>
  );
}
