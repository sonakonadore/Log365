"use client";

import type { useMemoAutosave } from "./memo-autosave";

export function MemoField({ id, rows, ready, saved, memo }: {
  id: string;
  rows: number;
  ready: boolean;
  saved: boolean;
  memo: ReturnType<typeof useMemoAutosave>;
}) {
  return (
    <>
      <textarea
        id={id}
        rows={rows}
        maxLength={6000}
        disabled={!ready}
        value={memo.text}
        onChange={(e) => memo.change(e.currentTarget.value)}
        onCompositionStart={memo.beginComposition}
        onCompositionEnd={(e) => memo.endComposition(e.currentTarget.value)}
        onBlur={memo.flush}
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            memo.flush();
          }
        }}
      />
      <div className="memo-actions">
        {memo.error ? <small role="alert">{memo.error}</small> : (
          <small className="muted" role="status">{memo.pending ? "저장 중…" : saved ? "자동 저장됨" : "자동 저장"}</small>
        )}
        {memo.retry && <button type="button" onClick={memo.retry}>다시 시도</button>}
      </div>
    </>
  );
}
