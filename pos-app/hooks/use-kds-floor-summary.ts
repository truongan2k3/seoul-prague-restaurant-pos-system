"use client";

import { useEffect, useMemo, useState } from "react";
import { summarizeKdsDay, type KdsDaySummary, type KdsWalkIns } from "@/lib/kds-floor-summary";
import { todayIsoDateInVenue } from "@/lib/venue-timezone";
import { fetchKdsDayReservations, fetchKdsWalkIns, subscribeToReservationChanges } from "@/src/lib/reservation-actions";

type DayRow = Parameters<typeof summarizeKdsDay>[0][number];

/** Upcoming tables/guests and served guests for today. Loads once and on
 * reservation changes (debounced); the date re-checks every 10 minutes. */
export function useKdsDaySummary(enabled: boolean, floorVersion = ""): KdsDaySummary | null {
  const [rows, setRows] = useState<DayRow[] | null>(null);
  const [walkIns, setWalkIns] = useState<KdsWalkIns>({ sales: [], seated: [] });
  const [today, setToday] = useState(() => todayIsoDateInVenue());
  // Floor changes (tables opened / paid) refresh walk-in guests, debounced.
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void fetchKdsWalkIns(today).then((next) => { if (!cancelled) setWalkIns(next); }, () => { /* keep */ });
    }, 1500);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [enabled, today, floorVersion]);
  useEffect(() => {
    if (!enabled) return;
    const timer = window.setInterval(() => setToday(todayIsoDateInVenue()), 10 * 60_000);
    return () => window.clearInterval(timer);
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let timer: number | undefined;
    const load = () => {
      void fetchKdsDayReservations(today).then(({ data, error }) => {
        if (cancelled || error) return;
        setRows((data ?? []).map((row) => ({
          status: row.status,
          partySize: Number(row.party_size) || 0,
          actualPartySize: row.actual_party_size == null ? undefined : Number(row.actual_party_size),
          reservedAt: new Date(row.reserved_at),
          checkedInAt: row.checked_in_at ? new Date(row.checked_in_at) : undefined,
          tableId: row.table_id ?? undefined,
          secondaryTableId: row.secondary_table_id ?? undefined,
          tertiaryTableId: row.tertiary_table_id ?? undefined,
        })));
      }, () => { /* keep the last counts */ });
    };
    load();
    const unsubscribe = subscribeToReservationChanges({
      onChange: () => { window.clearTimeout(timer); timer = window.setTimeout(load, 2000); },
    });
    return () => { cancelled = true; window.clearTimeout(timer); unsubscribe(); };
  }, [enabled, today]);
  return useMemo(() => (rows ? summarizeKdsDay(rows, today, walkIns) : null), [rows, today, walkIns]);
}
