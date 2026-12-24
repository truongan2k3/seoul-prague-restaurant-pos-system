import test from "node:test";
import assert from "node:assert/strict";
import { summarizeHistoryGuests } from "../lib/history-guest-summary";

test("history guest summary splits walk-ins and reservations and counts split bills once", () => {
  const seated = new Date("2026-12-23T18:36:00Z");
  const sales = [
    // One visit paid in two equal-split bills.
    { id: "1", tableLabel: "A1", closedAt: new Date("2026-12-23T20:40:00Z"), seatedAt: seated, partySize: 4, visitSource: "online" as const, reservationId: "r1" },
    { id: "2", tableLabel: "A1", closedAt: new Date("2026-12-23T20:42:00Z"), seatedAt: seated, partySize: 4, visitSource: "online" as const, reservationId: "r1" },
    // Walk-in checked in through the reservations screen.
    { id: "3", tableLabel: "C2", closedAt: new Date("2026-12-23T19:00:00Z"), seatedAt: new Date("2026-12-23T17:10:00Z"), partySize: 3, visitSource: "walk_in" as const, reservationId: "r2" },
    // Walk-in opened from the floor map.
    { id: "4", tableLabel: "B1", closedAt: new Date("2026-12-23T19:30:00Z"), seatedAt: new Date("2026-12-23T18:05:00Z"), partySize: 2 },
    // No headcount recorded.
    { id: "5", tableLabel: "S1", closedAt: new Date("2026-12-23T12:00:00Z") },
    // Voided bill.
    { id: "6", tableLabel: "D1", closedAt: new Date("2026-12-23T12:00:00Z"), partySize: 6, deletedAt: new Date() },
  ];
  const summary = summarizeHistoryGuests(sales, true);
  assert.equal(summary.total, 9);
  assert.equal(summary.reservation, 4);
  assert.equal(summary.walkIn, 5);
  assert.equal(summary.visitsWithoutCount, 1);
  assert.deepEqual(summary.buckets.map((b) => [b.key, b.walkIn, b.reservation]), [["18", 3, 0], ["19", 2, 4]]);
});
