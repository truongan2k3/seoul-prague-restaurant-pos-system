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

/**
 * Staff search over bookings: guest name, email, phone (digits, any format),
 * booking code, referral code and notes. Every word must match.
 */
export function matchesReservationSearch(
  row: Pick<ReservationRecord, "guestName" | "guestEmail" | "guestPhone" | "bookingCode" | "notes" | "referralCode">,
  query: string,
): boolean {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const haystack = [row.guestName, row.guestEmail, row.guestPhone, row.bookingCode, row.referralCode, row.notes]
    .filter(Boolean).join(" ").toLowerCase();
  const phoneDigits = (row.guestPhone ?? "").replace(/\D/g, "");
  return words.every((word) => {
    if (haystack.includes(word)) return true;
    const digits = word.replace(/\D/g, "");
    return digits.length >= 3 && digits === word.replace(/[\s+()-]/g, "") && phoneDigits.includes(digits);
  });
}
