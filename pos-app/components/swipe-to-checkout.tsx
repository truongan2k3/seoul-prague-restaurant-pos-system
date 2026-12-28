"use client";

import { useRef, useState, type ReactNode } from "react";
import { ChevronsLeft, ChevronsRight, CreditCard } from "lucide-react";

/** Distance (px) the card must travel before the action fires. */
export const SWIPE_ACTION_THRESHOLD = 56;
const MAX_DRAG = 140;

type SwipeActionProps = {
  enabled: boolean;
  /** Direction the card is dragged. */
  direction: "left" | "right";
  onAction: () => void;
  label: string;
  icon: ReactNode;
  /** Background revealed under the card. */
  tone: "emerald" | "rose";
  children: ReactNode;
};

const TONE = {
  emerald: { idle: "bg-emerald-500/20 text-emerald-700 dark:text-emerald-200", ready: "bg-emerald-500 text-white" },
  rose: { idle: "bg-rose-500/20 text-rose-700 dark:text-rose-200", ready: "bg-rose-500 text-white" },
} as const;

/**
 * Drag a card sideways to run an action. Vertical scrolling keeps working
 * (touch-action: pan-y) and a plain tap still reaches the card.
 */
export function SwipeAction({ enabled, direction, onAction, label, icon, tone, children }: SwipeActionProps) {
  const [offset, setOffset] = useState(0);
  const offsetRef = useRef(0);
  const gesture = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const suppressClick = useRef(false);
  const sign = direction === "right" ? 1 : -1;

  const move = (value: number) => { offsetRef.current = value; setOffset(value); };
  const finish = () => {
    const state = gesture.current;
    gesture.current = null;
    if (!state?.active) return;
    suppressClick.current = true;
    const reached = offsetRef.current >= SWIPE_ACTION_THRESHOLD;
    move(0);
    if (reached) onAction();
  };

  if (!enabled) return <>{children}</>;
  const progress = Math.min(1, offset / SWIPE_ACTION_THRESHOLD);
  const Arrow = direction === "right" ? ChevronsRight : ChevronsLeft;
  return (
    <div className="relative select-none" style={{ touchAction: "pan-y" }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        suppressClick.current = false;
        gesture.current = { x: event.clientX, y: event.clientY, active: false };
      }}
      onPointerMove={(event) => {
        const state = gesture.current;
        if (!state) return;
        const along = (event.clientX - state.x) * sign;
        const across = event.clientY - state.y;
        if (!state.active) {
          // Low start distance and a loose angle so a quick, slightly diagonal drag still counts.
          if (along > 6 && along > Math.abs(across)) {
            state.active = true;
            event.currentTarget.setPointerCapture?.(event.pointerId);
          } else if (Math.abs(across) > 14 || along < -14) {
            gesture.current = null;
            return;
          } else return;
        }
        move(Math.max(0, Math.min(MAX_DRAG, along)));
      }}
      onPointerUp={finish}
      onPointerCancel={() => { gesture.current = null; move(0); }}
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
      <div className="relative" style={{ transform: `translateX(${offset * sign}px)`, transition: offset === 0 ? "transform 180ms ease-out" : "none" }}>
        {children}
      </div>
    </div>
  );
}

/** Drag an occupied table card to the right to open its bill. */
export function SwipeToCheckout({ enabled, onCheckout, label, children }: {
  enabled: boolean; onCheckout: () => void; label: string; children: ReactNode;
}) {
  return (
    <SwipeAction enabled={enabled} direction="right" tone="emerald" onAction={onCheckout} label={label}
      icon={<CreditCard className="h-5 w-5" />}>
      {children}
    </SwipeAction>
  );
}
