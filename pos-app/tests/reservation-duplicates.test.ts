import test from "node:test";
import assert from "node:assert/strict";
import { findDuplicateBookings, phoneTail } from "../lib/reservation-duplicates";

test("duplicate bookings match on the last five phone digits", () => {
  assert.equal(phoneTail("+420 777 123 456"), "23456");
  assert.equal(phoneTail("123"), null);
  const since = new Date("2026-12-28T00:00:00Z");
  const row = (id: string, phone: string, at: string, status = "confirmed") =>
    ({ id, guestPhone: phone, reservedAt: new Date(at), status: status as "confirmed" });
  const found = findDuplicateBookings([
    row("a", "+420777123456", "2026-12-28T17:00:00Z"),
    row("b", "777 123 456", "2026-12-28T19:00:00Z", "pending"),
    row("c", "00420777123456", "2027-01-02T18:00:00Z"),
    row("d", "777123456", "2026-12-20T18:00:00Z"), // past
    row("e", "777123456", "2026-12-29T18:00:00Z", "cancelled"),
    row("f", "111222333", "2026-12-29T18:00:00Z"),
  ], since);
  assert.deepEqual(found.get("a"), ["b", "c"]);
  assert.deepEqual(found.get("c"), ["a", "b"]);
  assert.equal(found.has("d") || found.has("e") || found.has("f"), false);
});

import { matchesReservationSearch } from "../lib/reservation-duplicates";

test("reservation search matches name, email, code and phone digits", () => {
  const row = { guestName: "Jiwon Hong", guestEmail: "jiwon@example.com", guestPhone: "+1 647 633 5533", bookingCode: "SP-SG77", notes: "Casual dining" };
  assert.equal(matchesReservationSearch(row, "jiwon"), true);
  assert.equal(matchesReservationSearch(row, "hong sp-sg"), true);
  assert.equal(matchesReservationSearch(row, "6335533"), true);
  assert.equal(matchesReservationSearch(row, "example.com"), true);
  assert.equal(matchesReservationSearch(row, "kyra"), false);
  assert.equal(matchesReservationSearch(row, ""), true);
});
