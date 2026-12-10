"use client";

import { palette, paletteOrder, canonicalColor } from "../lib/diary";

export function EventColors({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (color: number) => void;
}) {
  return (
    <div className="colorchoices event-colorchoices" role="group" aria-label="일정 색상">
      {paletteOrder.map((index, position) => (
        <button
          type="button"
          key={index}
          aria-label={`색상 ${position + 1} 선택`}
          aria-pressed={value !== null && index === canonicalColor(value)}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            onChange(index);
          }}
        >
          <i style={{ backgroundColor: palette[index] }} />
        </button>
      ))}
    </div>
  );
}
