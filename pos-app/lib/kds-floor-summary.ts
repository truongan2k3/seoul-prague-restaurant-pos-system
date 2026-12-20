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

/** Walk-in visits: paid today (sales without a reservation) or still seated. */
export type KdsWalkIns = {
  sales: Array<{ tableId: string | null; seatedAt: string | null; partySize: number | null; id?: string }>;
  seated: Array<{ tableId: string; occupiedAt: string | null; guestCount: number | null }>;
};

/** Kitchen header counts for one venue day. */
export function summarizeKdsDay(rows: DayRow[], todayIso: string, walkIns: KdsWalkIns = { sales: [], seated: [] }): KdsDaySummary {
  let upcomingTables = 0, upcomingGuests = 0, servedGuests = 0;
  const checkedInTables = new Set(rows.filter((row) => row.status === "checked_in")
    .flatMap((row) => [row.tableId, row.secondaryTableId, row.tertiaryTableId]).filter(Boolean));
  // Split bills create several sales per visit: count each visit once.
  const visits = new Map<string, number>();
  for (const sale of walkIns.sales) {
    if (!sale.partySize || sale.partySize <= 0) continue;
    const key = sale.tableId && sale.seatedAt ? `${sale.tableId}|${new Date(sale.seatedAt).getTime()}` : `sale|${sale.id ?? visits.size}`;
    visits.set(key, Math.max(visits.get(key) ?? 0, sale.partySize));
  }
  for (const table of walkIns.seated) {
    if (!table.guestCount || table.guestCount <= 0 || checkedInTables.has(table.tableId)) continue;
    const key = table.occupiedAt ? `${table.tableId}|${new Date(table.occupiedAt).getTime()}` : `seated|${table.tableId}`;
    if (!visits.has(key)) visits.set(key, table.guestCount);
  }
  for (const guests of visits.values()) servedGuests += guests;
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
