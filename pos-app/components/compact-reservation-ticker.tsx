"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useReducedMotion } from "framer-motion";
import { CalendarClock } from "lucide-react";
import { GuestRedFlagBadge } from "@/components/guest-red-flag-badge";
import { useApp } from "@/contexts/app-context";
import { useSettings } from "@/contexts/settings-context";
import {
  reservationStatusLabelKey,
  reservationStatusTone,
} from "@/lib/reservation-analytics";
import {
  parseReservationBbqNotes,
  pickEventTypeLabel,
  type GuestReservationLang,
  type ReservationBbqPreference,
} from "@/lib/reservation-guest-form";
import type { ReservationRecord, ReservationStatus } from "@/lib/types";
import { reservationOnVenueDateIso } from "@/lib/reservation-floor-display";
import { todayIsoDateInVenue } from "@/lib/venue-timezone";
const DEFAULT_INTERVAL_SEC = 6;
const MIN_INTERVAL_SEC = 2;
const MAX_INTERVAL_SEC = 30;

/** Guests who have not arrived yet — hide after check-in / cancel / no-show / complete. */
const UPCOMING_STATUSES: ReservationStatus[] = ["pending", "confirmed", "late"];

const FADE_MS = 420;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";

function clampTickerSeconds(value: number | undefined): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_INTERVAL_SEC;
  return Math.min(MAX_INTERVAL_SEC, Math.max(MIN_INTERVAL_SEC, Math.round(n)));
}

function formatTime(date: Date, language: string): string {
  return new Intl.DateTimeFormat(language === "vi" ? "vi-VN" : language === "cs" ? "cs-CZ" : "en-GB", {
    timeZone: "Europe/Prague",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function bbqBadgeClass(bbq: ReservationBbqPreference): string {
  if (bbq === "yes") {
    return "bg-orange-100 text-orange-800 dark:bg-orange-950/60 dark:text-orange-200";
  }
  if (bbq === "no") {
    return "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300";
  }
  return "bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-200";
}

export function CompactReservationTicker({ reservations, action, dateIso }: { reservations: ReservationRecord[]; action?: ReactNode; dateIso?: string }) {
  const { translate, language } = useApp();
  const { settings } = useSettings();
  const intervalMs = clampTickerSeconds(settings.mapReservationTickerSeconds) * 1000;

  const reduced = useReducedMotion();
  const today = dateIso ?? todayIsoDateInVenue();
  const rows = useMemo(() => reservations.filter((row) => row.source !== "walk_in"
    && UPCOMING_STATUSES.includes(row.status) && reservationOnVenueDateIso(row.reservedAt, today))
    .sort((a, b) => a.reservedAt.getTime() - b.reservedAt.getTime()), [reservations, today]);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<"in" | "out">("in");

  useEffect(() => {
    setIndex((prev) => rows.length ? prev % rows.length : 0);
    setPhase("in");
    if (rows.length <= 1) return;
    let fadeTimer: ReturnType<typeof setTimeout> | undefined;
    const timer = setInterval(() => {
      if (document.hidden) return;
      if (reduced) { setIndex((prev) => (prev + 1) % rows.length); return; }
      setPhase("out");
      fadeTimer = setTimeout(() => {
        setIndex((prev) => (prev + 1) % rows.length);
        setPhase("in");
      }, FADE_MS);
    }, intervalMs);
    return () => { clearInterval(timer); if (fadeTimer) clearTimeout(fadeTimer); };
  }, [intervalMs, rows.length, reduced]);

  if (rows.length === 0) return null;

  const current = rows[index] ?? rows[0];
  if (!current) return null;

  const entering = phase === "in";
  const { bbq, noteText } = parseReservationBbqNotes(current.notes);
  // Only show a badge for BBQ or Casual — hide when guest chose "I don't know".
  const bbqLabel =
    bbq === "yes"
      ? translate("mapResTickerBbqYes")
      : bbq === "no"
        ? translate("mapResTickerBbqNo")
        : null;

  const eventTypeLang: GuestReservationLang = language === "cs" ? "cs" : "en";
  const eventTypeLabel = current.eventType
    ? pickEventTypeLabel(
        settings.reservationEventTypes.find((option) => option.id === current.eventType) ?? {
          id: current.eventType,
          labels: {
            en: current.eventType,
            cs: current.eventType,
            vi: current.eventType,
            de: current.eventType,
            ko: current.eventType,
          },
        },
        eventTypeLang,
      )
    : null;

  return (
    <aside className="flex shrink-0 flex-col gap-1 border-t border-gray-200 bg-white px-3 py-2 dark:border-gray-800 dark:bg-gray-900 sm:h-14 sm:flex-row sm:items-center sm:gap-3.5 sm:px-5 sm:py-0">
      <div className="flex shrink-0 items-center gap-2 text-gray-500 dark:text-gray-400">
        <CalendarClock className="h-4 w-4 text-red-500" />
        <span className="text-[10px] font-semibold uppercase tracking-wide sm:text-xs">
          {translate("mapResTickerTitle")}
        </span>
        <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-gray-600 dark:bg-gray-800 dark:text-gray-300">
          {index + 1}/{rows.length}
        </span>
      </div>

      <div className="relative min-h-[1.75rem] min-w-0 flex-1 overflow-hidden">
        <div
          key={current.id + String(index)}
          className="flex min-w-0 flex-col gap-1 sm:flex-row sm:items-center sm:gap-3.5"
          style={{
            transition: reduced ? "none" : `opacity ${FADE_MS}ms ${EASE}, transform ${FADE_MS}ms ${EASE}`,
            opacity: entering ? 1 : 0,
            transform: entering ? "translateY(0)" : "translateY(10px)",
          }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span className="shrink-0 font-mono text-base font-bold tabular-nums text-gray-900 dark:text-gray-100">
              {formatTime(current.reservedAt, language)}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-gray-900 sm:text-[15px] dark:text-gray-100">
              {current.guestName}
              <span className="font-normal text-gray-500 dark:text-gray-400">
                {" "}
                · {current.partySize}
              </span>
            </span>
            <GuestRedFlagBadge
              compact
              email={current.guestEmail}
              phone={current.guestPhone}
              excludeReservationId={current.id}
              beforeAt={current.reservedAt}
            />
          </div>
          <div className="flex min-w-0 items-center gap-1.5 pl-[0.15rem] sm:min-w-0 sm:flex-1 sm:pl-0">
            <span
              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase sm:px-2.5 sm:text-[11px] ${reservationStatusTone(current.status)}`}
            >
              {translate(reservationStatusLabelKey(current.status))}
            </span>
            {eventTypeLabel ? (
              <span className="shrink-0 rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-sky-800 sm:text-[11px] dark:bg-sky-950/50 dark:text-sky-200">
                {eventTypeLabel}
              </span>
            ) : null}
            {bbq && bbqLabel ? (
              <span
                className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase sm:text-[11px] ${bbqBadgeClass(bbq)}`}
              >
                {bbqLabel}
              </span>
            ) : null}
            <span
              className="min-w-0 truncate text-xs text-gray-500 sm:text-sm dark:text-gray-400"
              title={noteText || undefined}
            >
              {current.tableLabel
                ? `${translate("resTablePlanned")}: ${current.tableLabel}`
                : translate("mapResTickerNoTable")}
              {current.bookingCode ? ` · ${current.bookingCode}` : ""}
              {noteText ? ` · ${translate("mapResTickerNotes")}: ${noteText}` : ""}
            </span>
          </div>
        </div>
      </div>
      {action ? <div className="shrink-0 self-end sm:self-auto">{action}</div> : null}
    </aside>
  );
}
