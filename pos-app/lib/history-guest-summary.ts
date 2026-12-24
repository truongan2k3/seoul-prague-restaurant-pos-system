import type { SaleRecord } from "@/lib/types";
import { todayIsoDateInVenue, venueParts } from "@/lib/venue-timezone";

type GuestSale = Pick<SaleRecord, "id" | "tableLabel" | "closedAt" | "seatedAt" | "reservationId" | "visitSource" | "partySize" | "deletedAt">;

export type HistoryGuestBucket = { key: string; walkIn: number; reservation: number };

export type HistoryGuestSummary = {
  total: number;
  walkIn: number;
  reservation: number;
  /** Paid visits without a recorded headcount (older bills, takeaway). */
  visitsWithoutCount: number;
  buckets: HistoryGuestBucket[];
};

/** Walk-in check-ins create a reservation row too; their visit source says walk_in. */
export function isReservationVisit(sale: Pick<SaleRecord, "reservationId" | "visitSource">): boolean {
  return sale.visitSource ? sale.visitSource !== "walk_in" : Boolean(sale.reservationId);
}

/**
 * Guests per visit from paid bills. Split bills create several sales for one
 * visit (same table and seating time), so each visit is counted once.
 * byHour buckets by seating hour (one day); otherwise by venue date.
 */
export function summarizeHistoryGuests(sales: GuestSale[], byHour: boolean): HistoryGuestSummary {
  const visits = new Map<string, { guests: number; reservation: boolean; at: Date }>();
  let visitsWithoutCount = 0;
  const uncounted = new Set<string>();
  for (const sale of sales) {
    if (sale.deletedAt) continue;
    const key = sale.seatedAt ? `${sale.tableLabel}|${sale.seatedAt.getTime()}`
      : sale.reservationId ? `res|${sale.reservationId}` : `sale|${sale.id}`;
    const guests = Number(sale.partySize) || 0;
    if (guests <= 0) { uncounted.add(key); continue; }
    const existing = visits.get(key);
    const at = sale.seatedAt ?? sale.closedAt;
    if (!existing) visits.set(key, { guests, reservation: isReservationVisit(sale), at });
    else {
      existing.guests = Math.max(existing.guests, guests);
      existing.reservation ||= isReservationVisit(sale);
    }
  }
  for (const key of uncounted) if (!visits.has(key)) visitsWithoutCount += 1;

  let walkIn = 0, reservation = 0;
  const buckets = new Map<string, HistoryGuestBucket>();
  for (const visit of visits.values()) {
    if (visit.reservation) reservation += visit.guests; else walkIn += visit.guests;
    const bucketKey = byHour ? String(venueParts(visit.at).hour).padStart(2, "0") : todayIsoDateInVenue(visit.at);
    const bucket = buckets.get(bucketKey) ?? { key: bucketKey, walkIn: 0, reservation: 0 };
    if (visit.reservation) bucket.reservation += visit.guests; else bucket.walkIn += visit.guests;
    buckets.set(bucketKey, bucket);
  }
  return {
    total: walkIn + reservation,
    walkIn,
    reservation,
    visitsWithoutCount,
    buckets: [...buckets.values()].sort((a, b) => a.key.localeCompare(b.key)),
  };
}
