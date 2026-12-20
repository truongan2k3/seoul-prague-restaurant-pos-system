import { reservationOnVenueDateIso } from "@/lib/reservation-floor-display";
import type { ReservationRecord } from "@/lib/types";

export type KdsDaySummary = {
  /** Tables still expected today (bookings not yet arrived). */
  upcomingTables: number;
  /** Guests still expected today. */
  upcomingGuests: number;
  /** Guests who arrived today (check-ins, walk-ins, finished visits). */
  servedGuests: number;
};

type DayRow = Pick<ReservationRecord, "status" | "partySize" | "actualPartySize" | "reservedAt" | "checkedInAt"
  | "tableId" | "secondaryTableId" | "tertiaryTableId">;

const UPCOMING = new Set(["pending", "confirmed", "late"]);
const ARRIVED = new Set(["checked_in", "completed"]);

/** Kitchen header counts for one venue day. */
export function summarizeKdsDay(rows: DayRow[], todayIso: string): KdsDaySummary {
  let upcomingTables = 0, upcomingGuests = 0, servedGuests = 0;
  for (const row of rows) {
    if (UPCOMING.has(row.status) && reservationOnVenueDateIso(row.reservedAt, todayIso)) {
      upcomingGuests += Math.max(0, row.partySize || 0);
      upcomingTables += Math.max(1, new Set([row.tableId, row.secondaryTableId, row.tertiaryTableId].filter(Boolean)).size);
    } else if (ARRIVED.has(row.status) && reservationOnVenueDateIso(row.checkedInAt ?? row.reservedAt, todayIso)) {
      servedGuests += Math.max(0, row.actualPartySize ?? row.partySize ?? 0);
    }
  }
  return { upcomingTables, upcomingGuests, servedGuests };
}
