"use client";

import { palette } from "../lib/diary";

export function EventColors({
  value,
  onChange,
}: {
  value: number | null;
  onChange: (color: number) => void;
}) {
  return (
    <div className="colorchoices event-colorchoices" role="group" aria-label="일정 색상">
      {palette.map((color, index) => (
        <button
          type="button"
          key={color}
          aria-label={`색상 ${index + 1} 선택`}
          aria-pressed={index === value}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            onChange(index);
          }}
        >
          <i style={{ backgroundColor: color }} />
        </button>
      ))}
    </div>
  );
}
