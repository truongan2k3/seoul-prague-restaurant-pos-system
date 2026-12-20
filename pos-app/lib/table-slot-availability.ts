import {
  blockedTableLabels,
  tableSlotKey,
  type CapacityReservationInput,
  type OccupiedTableInput,
} from "@/lib/reservation-capacity-engine";
import { normalizeTableLabel, RESERVATION_FLOOR_TABLES } from "@/lib/reservation-floor-plan";
import { venueWallTimeToUtc } from "@/lib/venue-timezone";

/** available: guests may book this table at this start time.
 *  busy: reserved / seated / locked for this seating window.
 *  blocked: staff closed this start time for the table.
 *  past: start time already passed. */
export type TableSlotState = "available" | "busy" | "blocked" | "past";

export type TableSlotRow = {
  label: string;
  capacity: number;
  grill: boolean;
  slots: Record<string, TableSlotState>;
};

export function buildTableSlotGrid(input: {
  dateIso: string;
  times: string[];
  reservations: CapacityReservationInput[];
  occupiedTables: OccupiedTableInput[];
  durationMinutes: number;
  nowMs?: number;
}): TableSlotRow[] {
  const now = input.nowMs ?? Date.now();
  // Staff blocks are shown separately, so leave them out of the busy check.
  const floor = input.occupiedTables.map((table) => ({ ...table, blockedSlots: null }));
  const manual = new Map(input.occupiedTables.map((table) => [normalizeTableLabel(table.label), new Set(table.blockedSlots ?? [])]));
  const busyByTime = new Map<string, Set<string>>();
  for (const time of input.times) {
    busyByTime.set(time, blockedTableLabels({
      reservations: input.reservations, occupiedTables: floor, dateIso: input.dateIso,
      time, durationMinutes: input.durationMinutes, nowMs: now,
    }));
  }
  return RESERVATION_FLOOR_TABLES.map((def) => {
    const label = normalizeTableLabel(def.label);
    const slots: Record<string, TableSlotState> = {};
    for (const time of input.times) {
      if (manual.get(label)?.has(tableSlotKey(input.dateIso, time))) slots[time] = "blocked";
      else if (venueWallTimeToUtc(input.dateIso, time).getTime() <= now) slots[time] = "past";
      else if (busyByTime.get(time)?.has(label)) slots[time] = "busy";
      else slots[time] = "available";
    }
    return { label: def.label, capacity: def.capacity, grill: def.grill, slots };
  });
}

/** Add/remove one closed start time and drop keys from earlier days. */
export function toggleTableSlotBlock(current: string[] | null | undefined, key: string, blocked: boolean, todayIso: string): string[] {
  const next = new Set((current ?? []).filter((entry) => entry.slice(0, 10) >= todayIso));
  if (blocked) next.add(key); else next.delete(key);
  return [...next].sort();
}
