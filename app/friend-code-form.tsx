"use client";
import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent } from "react";

const codeSize = 8;
const codeSlots = Array.from({ length: codeSize }, (_, index) => index);
const reduceMotion = "(prefers-reduced-motion: reduce)";
const landing = [520, 16] as const;
const fade = [400, 28] as const;
const focus = [300, 26] as const;
const join = [260, 24] as const;
const confirm = [220, 28] as const;

// Sample the reference spring at 60 fps with four integration steps per frame.
function springFrames([stiffness, damping]: readonly [number, number]) {
  const samples = [0];
  const step = 1 / 240;
  let position = 0;
  let velocity = 0;
  for (let frame = 1; frame <= 90; frame++) {
    for (let substep = 0; substep < 4; substep++) {
      velocity += (stiffness * (1 - position) - damping * velocity) * step;
      position += velocity * step;
    }
    if (Math.abs(1 - position) < 0.001 && Math.abs(velocity) < 0.01) break;
    samples.push(position);
  }
  return [...samples, 1];
}

function animate(
  element: HTMLElement,
  frames: number[],
  toFrame: (progress: number) => Keyframe,
  delay = 0,
) {
  return element.animate(frames.map(toFrame), {
    duration: (frames.length - 1) * 1000 / 60,
    delay,
    fill: "both",
  });
}

const landFrames = springFrames(landing);
const fadeFrames = springFrames(fade);
const focusFrames = springFrames(focus);
const joinFrames = springFrames(join);
const confirmationFrames = springFrames(confirm);

function FriendCodeSlots({ code, active = -1, selection, slotRefs, digitRefs }: {
  code: string;
  active?: number;
  selection?: [number, number] | null;
  slotRefs?: Array<HTMLSpanElement | null>;
  digitRefs?: Array<HTMLSpanElement | null>;
}) {
  return codeSlots.map(index => (
    <span key={index} className="friend-code-slot"
      ref={slot => { if (slotRefs) slotRefs[index] = slot; }}
      data-active={index === active}
      data-empty={!code[index]}
      data-selected={!!selection && index >= selection[0] && index < selection[1]}>
      <span className="friend-code-character">
        <span ref={digit => { if (digitRefs) digitRefs[index] = digit; }}>{code[index] ?? "·"}</span>
      </span>
    </span>
  ));
}

export function OwnFriendCode({ code }: { code: string }) {
  const id = useId();
  return (
    <label htmlFor={id}><span lang="en">my code</span>
      <span className="friend-code friend-code-display">
        <span className="friend-code-track" aria-hidden="true">
          <FriendCodeSlots code={code} />
        </span>
        <input id={id} className="friend-code-input" readOnly value={code}
          onFocus={event => event.currentTarget.select()}
          onClick={event => event.currentTarget.select()} />
      </span>
    </label>
  );
}

export function FriendCodeForm({ busy, submit }: {
  busy: boolean;
  submit: (code: string) => Promise<boolean>;
}) {
  const id = useId();
  const [code, setCode] = useState("");
  const [sent, setSent] = useState(false);
  const [selection, setSelection] = useState<[number, number] | null>(null);
  const previous = useRef("");
  const previousActive = useRef(-1);
  const slots = useRef<Array<HTMLSpanElement | null>>([]);
  const digits = useRef<Array<HTMLSpanElement | null>>([]);
  const track = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = code;
    if (matchMedia(reduceMotion).matches) return;
    digits.current.forEach((digit, index) => {
      if (!digit || before[index] === code[index]) return;
      digit.getAnimations().forEach(animation => animation.cancel());
      if (!code[index]) return;
      animate(digit, landFrames, amount => ({ transform: `translateY(${-14 * (1 - amount)}px)` }));
      animate(digit, fadeFrames, amount => ({ opacity: Math.min(amount, 1) }));
    });
  }, [code]);

  const active = !sent && selection && selection[0] === selection[1]
    ? Math.min(selection[0], codeSize - 1)
    : -1;
  useLayoutEffect(() => {
    const before = previousActive.current;
    previousActive.current = active;
    if (matchMedia(reduceMotion).matches) return;
    slots.current.forEach((slot, index) => {
      if (!slot) return;
      const target = index === active ? 1 : 0;
      const running = slot.getAnimations();
      const current = running.length
        ? Number(getComputedStyle(slot).getPropertyValue("--friend-code-active"))
        : Number(index === before);
      running.forEach(animation => animation.cancel());
      if (target !== current)
        animate(slot, focusFrames, amount => ({ "--friend-code-active": current + (target - current) * amount }));
    });
  }, [active]);

  useLayoutEffect(() => {
    if (!sent || !track.current || matchMedia(reduceMotion).matches) return;
    const merge = animate(track.current, joinFrames, amount => ({ "--friend-code-merge": amount }), 250);
    const tint = animate(track.current, confirmationFrames, amount => ({ "--friend-code-sent": amount }), 550);
    return () => { merge.cancel(); tint.cancel(); };
  }, [sent]);

  useEffect(() => {
    if (!sent) return;
    const timer = setTimeout(() => {
      setCode("");
      setSent(false);
    }, 2400);
    return () => clearTimeout(timer);
  }, [sent]);

  function change(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    const clean = (value: string) => value.normalize("NFKC").toUpperCase()
      .replace(/O/g, "0").replace(/[IL]/g, "1")
      .replace(/[^0-9A-HJKMNP-TV-Z]/g, "").slice(0, codeSize);
    const next = clean(input.value);
    const caret = clean(input.value.slice(0, input.selectionStart ?? input.value.length)).length;
    if (next !== input.value) {
      input.value = next;
      input.setSelectionRange(caret, caret);
    }
    setSelection([caret, caret]);
    setCode(next);
  }

  return (
    <form className="share-inline friend-code-form" onSubmit={async event => {
      event.preventDefault();
      if (busy || sent || code.length !== codeSize) return;
      if (await submit(code)) setSent(true);
    }}>
      <label htmlFor={id}><span lang="en">friend's code</span>
        <span className="friend-code">
          <span className="friend-code-track" ref={track} aria-hidden="true" data-sent={sent}>
            <FriendCodeSlots code={code} active={active} selection={sent ? null : selection}
              slotRefs={slots.current} digitRefs={digits.current} />
            <span className="friend-code-done">✓ 신청 완료</span>
          </span>
          <input id={id} name="code" className="friend-code-input" value={code} onChange={change}
            autoCapitalize="characters" autoComplete="off" spellCheck={false} readOnly={busy || sent}
            minLength={codeSize} required
            onSelect={event => {
              const input = event.currentTarget;
              setSelection([input.selectionStart ?? 0, input.selectionEnd ?? 0]);
            }}
            onFocus={event => {
              const input = event.currentTarget;
              setSelection([input.selectionStart ?? 0, input.selectionEnd ?? 0]);
            }}
            onBlur={() => setSelection(null)} />
        </span>
      </label>
      <button disabled={busy || sent || code.length !== codeSize}>신청</button>
      <span className="friend-code-announcement" role="status">{sent ? "친구 신청을 보냈어요." : ""}</span>
    </form>
  );
}
