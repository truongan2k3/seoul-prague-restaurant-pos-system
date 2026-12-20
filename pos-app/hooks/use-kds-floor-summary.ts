"use client";

import { useEffect, useMemo, useState } from "react";
import { summarizeKdsFloor, type KdsFloorSummary } from "@/lib/kds-floor-summary";
import type { RestaurantTable } from "@/lib/types";
import type { StationOrderItem } from "@/lib/realtime-pos-sync";
import { fetchCheckedInReservations, subscribeToReservationChanges } from "@/src/lib/reservation-actions";

type SeatedParty = Parameters<typeof summarizeKdsFloor>[1][number];

/** Seated tables + guests for the kitchen header. Reservations (incl. walk-ins)
 * load once and on reservation changes, debounced. */
export function useKdsFloorSummary(tables: RestaurantTable[], items: StationOrderItem[]): KdsFloorSummary {
  const [reservations, setReservations] = useState<SeatedParty[]>([]);
  useEffect(() => {
    let cancelled = false;
    let timer: number | undefined;
    const load = async () => {
      try {
        const { data, error } = await fetchCheckedInReservations();
        if (cancelled || error) return;
        setReservations((data ?? []).map((row) => ({
          status: "checked_in",
          partySize: Number(row.party_size) || 0,
          actualPartySize: row.actual_party_size == null ? undefined : Number(row.actual_party_size),
          tableId: row.table_id ?? undefined,
          secondaryTableId: row.secondary_table_id ?? undefined,
          tertiaryTableId: row.tertiary_table_id ?? undefined,
        })));
      } catch { /* keep the last counts */ }
    };
    void load();
    const unsubscribe = subscribeToReservationChanges({
      onChange: () => { window.clearTimeout(timer); timer = window.setTimeout(() => void load(), 2000); },
    });
    return () => { cancelled = true; window.clearTimeout(timer); unsubscribe(); };
  }, []);
  return useMemo(() => summarizeKdsFloor(tables, reservations, items), [tables, reservations, items]);
}
