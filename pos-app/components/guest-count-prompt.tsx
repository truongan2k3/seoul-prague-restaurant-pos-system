"use client";

import { useState } from "react";
import { Minus, Plus } from "lucide-react";
import { Modal } from "@/components/modal";
import { useApp } from "@/contexts/app-context";
import { defaultGuestButtons } from "@/lib/guest-count-presets";

const MAX_GUESTS = 30;
const TILE = "flex h-20 w-20 items-center justify-center rounded-2xl border-2 text-3xl font-bold tabular-nums transition active:scale-95 disabled:opacity-50 sm:h-24 sm:w-24 sm:text-4xl";

/** Asked when staff open a table without a checked-in reservation. One tap on a number opens the table. */
export function GuestCountPrompt({ tableLabel, busy, onConfirm, onClose }: {
  tableLabel: string;
  busy?: boolean;
  onConfirm: (count: number) => void;
  onClose: () => void;
}) {
  const { translate } = useApp();
  const base = defaultGuestButtons(tableLabel);
  const [shown, setShown] = useState(base);
  const counts = Array.from({ length: shown }, (_, index) => index + 1);
  return (
    <Modal open onClose={onClose} title={`${translate("table")} ${tableLabel}`}>
      <p className="mb-4 text-center text-lg font-semibold text-[var(--foreground)]">{translate("guestCountTitle")}</p>
      <div className="mx-auto flex max-w-[30rem] flex-wrap justify-center gap-3">
        {counts.map((value) => (
          <button key={value} type="button" disabled={busy} onClick={() => onConfirm(value)}
            aria-label={`${value} ${translate("guestCountUnit")}`}
            className={`${TILE} ${value > base ? "border-[#C9A88B]/70 bg-[#C9A88B]/15" : "border-[var(--border)] bg-[var(--card)]"} text-[var(--foreground)] hover:border-[#C9A88B]`}>
            {value}
          </button>
        ))}
        {shown > base && (
          <button type="button" disabled={busy} onClick={() => setShown((value) => Math.max(base, value - 1))}
            aria-label="-1" className={`${TILE} border-dashed border-[var(--border)] text-[var(--muted)] hover:text-[var(--foreground)]`}>
            <Minus className="h-8 w-8" />
          </button>
        )}
        {shown < MAX_GUESTS && (
          <button type="button" disabled={busy} onClick={() => setShown((value) => Math.min(MAX_GUESTS, value + 1))}
            aria-label="+1" className={`${TILE} border-dashed border-[#C9A88B]/60 text-[#C9A88B] hover:bg-[#C9A88B]/10`}>
            <Plus className="h-8 w-8" />
          </button>
        )}
      </div>
      <p className="mt-4 text-center text-xs text-[var(--muted)]">{translate("guestCountHint")}</p>
    </Modal>
  );
}
