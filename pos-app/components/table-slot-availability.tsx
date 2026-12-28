"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Loader2, LockKeyhole, RefreshCw, Unlock } from "lucide-react";
import { Modal } from "@/components/modal";
import type { TableSlotState } from "@/lib/table-slot-availability";
import type { LanguageCode } from "@/lib/types";
import { todayIsoDateInVenue } from "@/lib/venue-timezone";

const COPY = {
  en: {
    button: "Availability", title: "Availability by table", today: "Today",
    available: "Free", busy: "Booked / seated", blocked: "Closed by staff",
    hint: "Tap green times to close them for a table (guests can no longer book them), red times to reopen. Select as many as you need, then press Save.",
    save: "Save", discard: "Discard", changes: "changes selected", saved: "Saved",
    none: "No more times today.", loading: "Loading…", error: "Could not load times.",
    limitsOff: "Booking limits are off in reservation settings, so guests can still pick any time.",
    close: "Close", reopen: "Reopen", seats: "seats",
  },
  cs: {
    button: "Availability", title: "Availability podle stolů", today: "Dnes",
    available: "Volno", busy: "Rezervováno / obsazeno", blocked: "Uzavřeno obsluhou",
    hint: "Klepnutím na zelené časy je pro stůl uzavřete (hosté si je už nemohou rezervovat), na červené je znovu otevřete. Vyberte vše potřebné a stiskněte Uložit.",
    save: "Uložit", discard: "Zrušit", changes: "vybraných změn", saved: "Uloženo",
    none: "Dnes už nejsou žádné časy.", loading: "Načítání…", error: "Časy se nepodařilo načíst.",
    limitsOff: "Limity rezervací jsou v nastavení vypnuté, hosté si tak mohou vybrat jakýkoli čas.",
    close: "Uzavřít", reopen: "Otevřít", seats: "míst",
  },
  vi: {
    button: "Availability", title: "Availability theo bàn", today: "Hôm nay",
    available: "Còn trống", busy: "Đã đặt / đang ngồi", blocked: "Staff đã khóa",
    hint: "Chạm các giờ màu xanh để khóa cho bàn (khách không chọn được nữa), giờ màu đỏ để mở lại. Chọn bao nhiêu giờ tùy ý rồi bấm Lưu.",
    save: "Lưu", discard: "Bỏ chọn", changes: "thay đổi đã chọn", saved: "Đã lưu",
    none: "Hôm nay không còn khung giờ nào.", loading: "Đang tải…", error: "Không tải được khung giờ.",
    limitsOff: "Giới hạn đặt bàn đang tắt trong cài đặt, nên khách vẫn chọn được mọi giờ.",
    close: "Khóa", reopen: "Mở lại", seats: "chỗ",
  },
} as const;

type Copy = (typeof COPY)[keyof typeof COPY];
const copyFor = (language: LanguageCode): Copy => (language === "cs" || language === "vi" ? COPY[language] : COPY.en);

type SlotTable = { id: string | null; label: string; capacity: number; grill: boolean; slots: Record<string, TableSlotState> };
type SlotGrid = { date: string; times: string[]; tables: SlotTable[]; setupRequired: boolean; capacityLimitsEnabled: boolean };

function shiftDate(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + days));
  return next.toISOString().slice(0, 10);
}

const STATE_CLASS: Record<TableSlotState, string> = {
  available: "border-emerald-500/50 bg-emerald-500/15 text-emerald-700 hover:bg-emerald-500/25 dark:text-emerald-200",
  blocked: "border-rose-500/60 bg-rose-500/20 text-rose-700 hover:bg-rose-500/30 dark:text-rose-200",
  busy: "border-[var(--border)] bg-[var(--accent)] text-[var(--muted)] opacity-60",
  past: "hidden",
};

export function TableSlotAvailabilityModal({ open, onClose, language }: {
  open: boolean; onClose: () => void; language: LanguageCode;
}) {
  const copy = copyFor(language);
  const today = todayIsoDateInVenue();
  const [date, setDate] = useState(today);
  const [grid, setGrid] = useState<SlotGrid | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Selected but unsaved changes: "tableId|time" → close (true) or reopen (false). */
  const [pending, setPending] = useState<Map<string, boolean>>(() => new Map());
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const loading = refreshing || (!error && grid?.date !== date);

  const load = useCallback(async (day: string) => {
    try {
      const response = await fetch(`/api/reservations/table-slots?date=${day}`, { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? copy.error);
      setGrid(result as SlotGrid);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.error);
    } finally {
      setRefreshing(false);
    }
  }, [copy.error]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    fetch(`/api/reservations/table-slots?date=${date}`, { cache: "no-store" })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? copy.error);
        return result as SlotGrid;
      })
      .then((result) => { if (!cancelled) { setGrid(result); setError(null); } })
      .catch((err) => { if (!cancelled) setError(err instanceof Error ? err.message : copy.error); });
    return () => { cancelled = true; };
  }, [open, date, copy.error]);

  const changeDate = (next: string) => { setError(null); setPending(new Map()); setDate(next); };

  const toggle = (table: SlotTable, time: string, state: TableSlotState) => {
    if (!table.id || (state !== "available" && state !== "blocked")) return;
    const key = `${table.id}|${time}`;
    setSavedFlash(false);
    setPending((prev) => {
      const next = new Map(prev);
      if (next.has(key)) next.delete(key); else next.set(key, state === "available");
      return next;
    });
  };

  const save = async () => {
    if (!grid || pending.size === 0) return;
    setSaving(true);
    try {
      const changes = [...pending].map(([key, blocked]) => {
        const [tableId, time] = key.split("|");
        return { tableId, date: grid.date, time, blocked };
      });
      const response = await fetch("/api/reservations/table-slots", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ changes }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? copy.error);
      setPending(new Map());
      setError(null);
      setSavedFlash(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : copy.error);
    } finally {
      setSaving(false);
      void load(grid.date);
    }
  };

  const visibleTimes = grid?.times.filter((time) => grid.tables.some((table) => table.slots[time] !== "past")) ?? [];

  return (
    <Modal open={open} onClose={onClose} title={copy.title} size="xl" zIndexClass="z-[120]" bodyClassName="px-4 py-4 sm:px-6">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" aria-label="-1" disabled={date <= today} onClick={() => changeDate(shiftDate(date, -1))}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border)] disabled:opacity-30">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <input type="date" value={date} min={today} onChange={(event) => { if (event.target.value) changeDate(event.target.value); }}
            className="pos-input h-10 w-auto" />
          <button type="button" aria-label="+1" onClick={() => changeDate(shiftDate(date, 1))}
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border)]">
            <ChevronRight className="h-4 w-4" />
          </button>
          {date !== today && <button type="button" onClick={() => changeDate(today)}
            className="h-10 rounded-lg border border-[var(--border)] px-3 text-sm">{copy.today}</button>}
          <button type="button" onClick={() => { setRefreshing(true); void load(date); }} aria-label="Refresh"
            className="ml-auto inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--muted)]">
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
          </button>
        </div>

        <div className="flex flex-wrap gap-3 text-xs text-[var(--muted)]">
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-emerald-500" />{copy.available}</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-gray-400" />{copy.busy}</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full bg-rose-500" />{copy.blocked}</span>
        </div>
        <p className="text-xs text-[var(--muted)]">{copy.hint}</p>
        {grid && !grid.capacityLimitsEnabled && <p className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-200">{copy.limitsOff}</p>}
        {grid?.setupRequired && <p className="rounded-lg border border-amber-400/40 bg-amber-400/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-200">Run supabase/patch-table-slot-blocks.sql in Supabase to enable closing time slots.</p>}
        {error && <p role="alert" className="text-sm text-red-600 dark:text-red-300">{error}</p>}

        {!grid ? <p className="py-8 text-center text-sm text-[var(--muted)]">{loading ? copy.loading : error ?? copy.loading}</p>
          : visibleTimes.length === 0 ? <p className="py-8 text-center text-sm text-[var(--muted)]">{copy.none}</p>
          : <ul className="space-y-2">
            {grid.tables.map((table) => (
              <li key={table.label} className="rounded-xl border border-[var(--border)] bg-[var(--card)] p-3">
                <p className="mb-2 flex items-baseline gap-2">
                  <strong className="text-base">{table.label}</strong>
                  <span className="text-xs text-[var(--muted)]">{table.capacity} {copy.seats}{table.grill ? " · BBQ" : ""}</span>
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {visibleTimes.map((time) => {
                    const state = table.slots[time] ?? "busy";
                    if (state === "past") return null;
                    const actionable = (state === "available" || state === "blocked") && Boolean(table.id) && !grid.setupRequired;
                    const change = table.id ? pending.get(`${table.id}|${time}`) : undefined;
                    const selected = change !== undefined;
                    const chipClass = !selected ? STATE_CLASS[state]
                      : change ? "border-rose-500 border-dashed bg-rose-500/30 text-rose-800 ring-2 ring-rose-500/40 dark:text-rose-100"
                        : "border-emerald-500 border-dashed bg-emerald-500/30 text-emerald-800 ring-2 ring-emerald-500/40 dark:text-emerald-100";
                    return (
                      <button key={time} type="button" disabled={!actionable || saving} aria-pressed={selected}
                        onClick={() => toggle(table, time, state)}
                        aria-label={`${table.label} ${time}: ${state === "available" ? copy.close : state === "blocked" ? copy.reopen : copy.busy}`}
                        className={`inline-flex min-h-9 min-w-[4.25rem] items-center justify-center gap-1 rounded-lg border px-2 text-sm font-semibold tabular-nums transition-colors disabled:cursor-default ${chipClass}`}>
                        {selected ? (change ? <LockKeyhole className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />)
                          : state === "blocked" ? <LockKeyhole className="h-3.5 w-3.5" /> : null}
                        {time}
                      </button>
                    );
                  })}
                </div>
              </li>
            ))}
          </ul>}

        {(pending.size > 0 || savedFlash) && (
          <div className="sticky bottom-0 -mx-4 flex flex-wrap items-center gap-2 border-t border-[var(--border)] bg-[var(--card)]/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6">
            {pending.size > 0 ? <>
              <span className="text-sm font-semibold tabular-nums">{pending.size} {copy.changes}</span>
              <button type="button" disabled={saving} onClick={() => setPending(new Map())}
                className="ml-auto h-10 rounded-lg border border-[var(--border)] px-4 text-sm">{copy.discard}</button>
              <button type="button" disabled={saving} onClick={() => void save()}
                className="inline-flex h-10 items-center gap-2 rounded-lg bg-[#C9A88B] px-5 text-sm font-semibold text-zinc-950 disabled:opacity-60">
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}{copy.save}
              </button>
            </> : <span className="inline-flex items-center gap-1.5 text-sm text-emerald-700 dark:text-emerald-300"><Check className="h-4 w-4" />{copy.saved}</span>}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Green status dot button that opens the per-table free-time sheet. */
export function TableSlotAvailabilityButton({ language, className = "" }: { language: LanguageCode; className?: string }) {
  const [open, setOpen] = useState(false);
  const copy = copyFor(language);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-label={copy.button} title={copy.button}
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-2 py-1 text-[11px] font-semibold text-emerald-700 transition-colors hover:bg-emerald-500/20 sm:rounded-lg sm:px-3 sm:py-1.5 sm:text-sm dark:text-emerald-200 ${className}`}>
        <span className="relative flex h-2.5 w-2.5">
          <span className="absolute inset-0 animate-ping rounded-full bg-emerald-400/60 motion-reduce:hidden [animation-duration:2.4s]" />
          <span className="relative h-2.5 w-2.5 rounded-full bg-emerald-500 shadow-[0_0_8px_rgba(52,211,153,0.7)]" />
        </span>
        <span className="hidden sm:inline">{copy.button}</span>
      </button>
      {open && <TableSlotAvailabilityModal open onClose={() => setOpen(false)} language={language} />}
    </>
  );
}
