"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { ChevronsLeft, ChevronsRight, CreditCard } from "lucide-react";

/** Distance (px) the card must travel before the action fires. */
export const SWIPE_ACTION_THRESHOLD = 44;
const MAX_DRAG = 130;
/** Movement before we decide between a sideways swipe and a scroll / tap. */
const START_SLOP = 5;

type SwipeActionProps = {
  enabled: boolean;
  /** Direction the card is dragged. */
  direction: "left" | "right";
  onAction: () => void;
  label: string;
  icon: ReactNode;
  /** Background revealed under the card. */
  tone: "emerald" | "rose";
  /**
   * "pan-y" keeps vertical scrolling over the card (lists). "none" gives every
   * touch to the gesture (free-position floor map), so the browser never
   * steals a slightly diagonal swipe as a scroll.
   */
  touchAction?: "pan-y" | "none";
  children: ReactNode;
};

const TONE = {
  emerald: { idle: "bg-emerald-500/25 text-emerald-700 dark:text-emerald-200", ready: "bg-emerald-500 text-white" },
  rose: { idle: "bg-rose-500/25 text-rose-700 dark:text-rose-200", ready: "bg-rose-500 text-white" },
} as const;

type Gesture = { id: number; x: number; y: number; active: boolean; dead: boolean };

/**
 * Drag a card sideways to run an action. Movement is tracked on window (not
 * the card), so a finger sliding off the card keeps the drag alive, and a
 * plain tap still reaches the card.
 */
export function SwipeAction({ enabled, direction, onAction, label, icon, tone, touchAction = "pan-y", children }: SwipeActionProps) {
  const [offset, setOffset] = useState(0);
  const offsetRef = useRef(0);
  const gesture = useRef<Gesture | null>(null);
  const suppressClick = useRef(false);
  const actionRef = useRef(onAction);
  const detachRef = useRef<(() => void) | null>(null);
  const sign = direction === "right" ? 1 : -1;
  useEffect(() => { actionRef.current = onAction; }, [onAction]);
  useEffect(() => () => detachRef.current?.(), []);

  const move = (value: number) => { offsetRef.current = value; setOffset(value); };

  const begin = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!enabled || (event.pointerType === "mouse" && event.button !== 0)) return;
    detachRef.current?.();
    suppressClick.current = false;
    gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, active: false, dead: false };

    const onMove = (ev: PointerEvent) => {
      const state = gesture.current;
      if (!state || ev.pointerId !== state.id || state.dead) return;
      const along = (ev.clientX - state.x) * sign;
      const across = Math.abs(ev.clientY - state.y);
      if (!state.active) {
        if (Math.hypot(along, across) < START_SLOP) return;
        // Anything heading our way (up to ~60° off horizontal) counts as a swipe.
        if (along > 0 && along * 1.8 >= across) state.active = true;
        else { state.dead = true; return; }
      }
      if (ev.cancelable) ev.preventDefault();
      move(Math.max(0, Math.min(MAX_DRAG, along)));
    };
    const onEnd = (ev: PointerEvent) => {
      const state = gesture.current;
      if (!state || ev.pointerId !== state.id) return;
      detach();
      gesture.current = null;
      if (!state.active) return;
      suppressClick.current = true;
      const reached = ev.type === "pointerup" && offsetRef.current >= SWIPE_ACTION_THRESHOLD;
      move(0);
      if (reached) actionRef.current();
    };
    const detach = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      detachRef.current = null;
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    detachRef.current = detach;
  };

  const progress = Math.min(1, offset / SWIPE_ACTION_THRESHOLD);
  const Arrow = direction === "right" ? ChevronsRight : ChevronsLeft;
  // Same element tree whether enabled or not, so toggling never remounts the card.
  return (
    <div className="relative select-none" style={{ touchAction: enabled ? touchAction : undefined }}
      onPointerDown={begin}
      onDragStart={(event) => { if (enabled) event.preventDefault(); }}
      onClickCapture={(event) => {
        if (!suppressClick.current) return;
        suppressClick.current = false;
        event.preventDefault();
        event.stopPropagation();
      }}>
      {offset > 0 && (
        <div aria-hidden className={`absolute inset-0 flex items-center gap-2 overflow-hidden rounded-2xl px-3 text-sm font-semibold transition-colors ${
          direction === "left" ? "flex-row-reverse" : ""} ${progress >= 1 ? TONE[tone].ready : TONE[tone].idle}`}>
          <span className="shrink-0">{icon}</span>
          <span className="truncate">{label}</span>
          <Arrow className="h-4 w-4 shrink-0" style={{ opacity: 0.4 + progress * 0.6 }} />
        </div>
      )}
      <div className="relative" style={{ transform: offset ? `translateX(${offset * sign}px)` : undefined, transition: offset === 0 ? "transform 180ms ease-out" : "none" }}>
        {children}
      </div>
    </div>
  );
}

/** Drag an occupied table card to the right to open its bill. */
export function SwipeToCheckout({ enabled, onCheckout, label, touchAction, children }: {
  enabled: boolean; onCheckout: () => void; label: string; touchAction?: "pan-y" | "none"; children: ReactNode;
}) {
  return (
    <SwipeAction enabled={enabled} direction="right" tone="emerald" onAction={onCheckout} label={label} touchAction={touchAction}
      icon={<CreditCard className="h-5 w-5" />}>
      {children}
    </SwipeAction>
  );
}
