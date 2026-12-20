"use client";

import { useState } from "react";
import { Minus, Plus, Users } from "lucide-react";
import { Modal } from "@/components/modal";
import { useApp } from "@/contexts/app-context";

const QUICK_COUNTS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];

/** Asked when staff open a table that has no checked-in reservation. */
export function GuestCountPrompt({ tableLabel, busy, onConfirm, onClose }: {
  tableLabel: string;
  busy?: boolean;
  onConfirm: (count: number) => void;
  onClose: () => void;
}) {
  const { translate } = useApp();
  const [count, setCount] = useState(2);
  const clamp = (value: number) => Math.max(1, Math.min(99, value));
  return (
    <Modal open onClose={onClose} title={`${tableLabel} · ${translate("guestCountTitle")}`}>
      <p className="mb-4 text-sm text-gray-500 dark:text-gray-400">{translate("guestCountHint")}</p>
      <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
        {QUICK_COUNTS.map((value) => (
          <button key={value} type="button" disabled={busy} onClick={() => onConfirm(value)}
            className={`flex min-h-14 items-center justify-center rounded-xl border-2 text-xl font-bold tabular-nums transition disabled:opacity-50 ${
              value === count
                ? "border-[#C9A88B] bg-[#C9A88B]/20 text-[var(--foreground)]"
                : "border-[var(--border)] bg-[var(--card)] text-[var(--foreground)] hover:border-[#C9A88B]/60"}`}>
            {value}
          </button>
        ))}
      </div>
      <div className="mt-4 flex items-center gap-2">
        <button type="button" disabled={busy || count <= 1} onClick={() => setCount((value) => clamp(value - 1))}
          aria-label="-1" className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--border)] disabled:opacity-40">
          <Minus className="h-5 w-5" />
        </button>
        <input type="number" inputMode="numeric" min={1} max={99} value={count}
          onChange={(event) => setCount(clamp(Number(event.target.value) || 1))}
          className="pos-input h-12 w-20 text-center text-lg font-bold tabular-nums" />
        <button type="button" disabled={busy || count >= 99} onClick={() => setCount((value) => clamp(value + 1))}
          aria-label="+1" className="inline-flex h-12 w-12 items-center justify-center rounded-xl border border-[var(--border)] disabled:opacity-40">
          <Plus className="h-5 w-5" />
        </button>
        <button type="button" disabled={busy} onClick={() => onConfirm(count)}
          className="ml-auto inline-flex min-h-12 items-center gap-2 rounded-xl bg-[#8B1E2D] px-5 text-sm font-semibold text-white disabled:opacity-50">
          <Users className="h-4 w-4" />{translate("guestCountConfirm")} · {count}
        </button>
      </div>
    </Modal>
  );
}
