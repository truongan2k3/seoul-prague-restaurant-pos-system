import test from "node:test";
import assert from "node:assert/strict";
import { blockedTableLabels, evaluateReservationCapacity, tableSlotKey } from "@/lib/reservation-capacity-engine";
import { RESERVATION_FLOOR_TABLES } from "@/lib/reservation-floor-plan";
import { buildTableSlotGrid, toggleTableSlotBlock } from "@/lib/table-slot-availability";
import { summarizeKdsDay } from "@/lib/kds-floor-summary";

const date = "2030-06-14";
const floor = (blockedSlots: Record<string, string[]> = {}) => RESERVATION_FLOOR_TABLES.map((table) => ({
  label: table.label, occupied: false, blockedSlots: blockedSlots[table.label] ?? null,
}));
const nowMs = new Date("2030-06-14T08:00:00Z").getTime();

test("a closed start time blocks only that table at that time", () => {
  const tables = floor({ A1: [tableSlotKey(date, "19:00")] });
  const at19 = blockedTableLabels({ reservations: [], occupiedTables: tables, dateIso: date, time: "19:00", durationMinutes: 120, nowMs });
  const at1930 = blockedTableLabels({ reservations: [], occupiedTables: tables, dateIso: date, time: "19:30", durationMinutes: 120, nowMs });
  assert.ok(at19.has("A1"));
  assert.ok(!at1930.has("A1"));
  assert.ok(!at19.has("A2"));
});

test("guests cannot book a slot when every fitting table is closed", () => {
  const big = RESERVATION_FLOOR_TABLES.filter((table) => table.capacity >= 12).map((table) => table.label);
  const closed = Object.fromEntries(big.map((label) => [label, [tableSlotKey(date, "19:00")]]));
  const input = { dateIso: date, time: "19:00", partySize: 12, grill: null, reservations: [], durationMinutes: 120, nowMs };
  assert.notEqual(evaluateReservationCapacity({ ...input, occupiedTables: floor() }).availability, "full");
  assert.equal(evaluateReservationCapacity({ ...input, occupiedTables: floor(closed) }).availability, "full");
});

test("grid marks closed, booked and free start times", () => {
  const rows = buildTableSlotGrid({
    dateIso: date, times: ["18:00", "19:00"], durationMinutes: 120, nowMs,
    reservations: [{ id: "r1", partySize: 10, reservedAt: "2030-06-14T16:00:00Z", status: "confirmed", tableLabel: "A2" }],
    occupiedTables: floor({ A1: [tableSlotKey(date, "19:00")] }),
  });
  const a1 = rows.find((row) => row.label === "A1")!;
  const a2 = rows.find((row) => row.label === "A2")!;
  assert.deepEqual(a1.slots, { "18:00": "available", "19:00": "blocked" });
  assert.equal(a2.slots["18:00"], "busy");
});

test("toggling keeps today and later, drops past days", () => {
  const next = toggleTableSlotBlock(["2030-06-13T19:00", "2030-06-14T18:00"], "2030-06-14T19:00", true, "2030-06-14");
  assert.deepEqual(next, ["2030-06-14T18:00", "2030-06-14T19:00"]);
  assert.deepEqual(toggleTableSlotBlock(next, "2030-06-14T18:00", false, "2030-06-14"), ["2030-06-14T19:00"]);
});

test("KDS header counts upcoming bookings and guests served today", () => {
  const at = (hhmm: string) => new Date(`2030-06-14T${hhmm}:00Z`);
  const summary = summarizeKdsDay([
    { status: "confirmed", partySize: 4, reservedAt: at("17:00"), tableId: "t1" },
    { status: "pending", partySize: 10, reservedAt: at("18:00"), tableId: "t2", secondaryTableId: "t3" },
    { status: "late", partySize: 2, reservedAt: at("10:00") },
    { status: "checked_in", partySize: 6, actualPartySize: 7, reservedAt: at("09:00"), checkedInAt: at("09:10") },
    { status: "completed", partySize: 3, reservedAt: at("08:00") },
    { status: "confirmed", partySize: 5, reservedAt: new Date("2030-06-15T17:00:00Z") },
  ], date);
  assert.deepEqual(summary, { upcomingTables: 4, upcomingGuests: 16, servedGuests: 10 });
});

test("KDS served guests include walk-ins once per visit", () => {
  const checkedIn = [{ status: "checked_in" as const, partySize: 6, reservedAt: new Date("2030-06-14T09:00:00Z"), checkedInAt: new Date("2030-06-14T09:00:00Z"), tableId: "t9" }];
  const summary = summarizeKdsDay(checkedIn, date, {
    sales: [
      // one walk-in visit paid in two split bills
      { id: "s1", tableId: "t1", seatedAt: "2030-06-14T10:00:00Z", partySize: 4 },
      { id: "s2", tableId: "t1", seatedAt: "2030-06-14T10:00:00Z", partySize: 4 },
      { id: "s3", tableId: "t2", seatedAt: "2030-06-14T11:00:00Z", partySize: 3 },
    ],
    seated: [
      { tableId: "t3", occupiedAt: "2030-06-14T12:00:00Z", guestCount: 5 },
      // still open after a partial split payment: already counted from sales
      { tableId: "t2", occupiedAt: "2030-06-14T11:00:00Z", guestCount: 3 },
      // checked-in reservation table: counted from the reservation instead
      { tableId: "t9", occupiedAt: "2030-06-14T09:00:00Z", guestCount: 2 },
    ],
  });
  assert.equal(summary.servedGuests, 6 + 4 + 3 + 5);
});
