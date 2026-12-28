import type { ReservationRecord } from "@/lib/types";

const ACTIVE = new Set(["pending", "confirmed", "late"]);

/** Last five digits of a phone number, or null when it has fewer digits. */
export function phoneTail(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  return digits.length >= 5 ? digits.slice(-5) : null;
}

/**
 * Active bookings (pending, confirmed, late) from today on that share the last
 * five phone digits: the guest likely booked again without cancelling.
 * Returns, per reservation id, the other bookings of the same guest.
 */
export function findDuplicateBookings(
  reservations: Array<Pick<ReservationRecord, "id" | "status" | "reservedAt" | "guestPhone">>,
  since: Date,
): Map<string, string[]> {
  const byTail = new Map<string, string[]>();
  for (const row of reservations) {
    if (!ACTIVE.has(row.status) || row.reservedAt.getTime() < since.getTime()) continue;
    const tail = phoneTail(row.guestPhone);
    if (!tail) continue;
    byTail.set(tail, [...(byTail.get(tail) ?? []), row.id]);
  }
  const result = new Map<string, string[]>();
  for (const ids of byTail.values()) {
    if (ids.length < 2) continue;
    for (const id of ids) result.set(id, ids.filter((other) => other !== id));
  }
  return result;
}
