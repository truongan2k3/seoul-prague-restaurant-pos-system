"use client";

import { useRef, useState, type ReactNode } from "react";
import { ChevronsRight, CreditCard } from "lucide-react";

/** Distance (px) the card must travel to the right before it opens the bill. */
export const SWIPE_CHECKOUT_THRESHOLD = 90;
const MAX_DRAG = 170;

/**
 * Hold and drag a table card to the right to open its bill.
 * Vertical scrolling keeps working (touch-action: pan-y); a tap still opens the order.
 */
export function SwipeToCheckout({ enabled, onCheckout, label, children }: {
  enabled: boolean;
  onCheckout: () => void;
  label: string;
  children: ReactNode;
}) {
  const [offset, setOffset] = useState(0);
  const offsetRef = useRef(0);
  const gesture = useRef<{ x: number; y: number; active: boolean } | null>(null);
  const suppressClick = useRef(false);

  const move = (value: number) => { offsetRef.current = value; setOffset(value); };
  const finish = () => {
    const state = gesture.current;
    gesture.current = null;
    if (!state?.active) return;
    suppressClick.current = true;
    const reached = offsetRef.current >= SWIPE_CHECKOUT_THRESHOLD;
    move(0);
    if (reached) onCheckout();
  };

  if (!enabled) return <>{children}</>;
  const progress = Math.min(1, offset / SWIPE_CHECKOUT_THRESHOLD);
  return (
    <div className="relative" style={{ touchAction: "pan-y" }}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        suppressClick.current = false;
        gesture.current = { x: event.clientX, y: event.clientY, active: false };
      }}
      onPointerMove={(event) => {
        const state = gesture.current;
        if (!state) return;
        const dx = event.clientX - state.x;
        const dy = event.clientY - state.y;
        if (!state.active) {
          if (dx > 12 && dx > Math.abs(dy) * 1.4) {
            state.active = true;
            event.currentTarget.setPointerCapture?.(event.pointerId);
          } else if (Math.abs(dy) > 12 || dx < -12) {
            gesture.current = null;
            return;
          } else return;
        }
        move(Math.max(0, Math.min(MAX_DRAG, dx)));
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
        <div aria-hidden className={`absolute inset-0 flex items-center gap-2 overflow-hidden rounded-2xl pl-3 text-sm font-semibold transition-colors ${
          progress >= 1 ? "bg-emerald-500 text-white" : "bg-emerald-500/20 text-emerald-700 dark:text-emerald-200"}`}>
          <CreditCard className="h-5 w-5 shrink-0" />
          <span className="truncate">{label}</span>
          <ChevronsRight className="h-4 w-4 shrink-0" style={{ opacity: 0.4 + progress * 0.6 }} />
        </div>
      )}
      <div className="relative" style={{ transform: `translateX(${offset}px)`, transition: offset === 0 ? "transform 180ms ease-out" : "none" }}>
        {children}
      </div>
    </div>
  );
}
