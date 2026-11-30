import test from "node:test";
import assert from "node:assert/strict";
import {
  countHistoryAttributeMatches,
  DEFAULT_HISTORY_ATTRIBUTE_FILTERS,
  filterHistorySalesByAttributes,
} from "../lib/history-filters";
import {
  parseServerScreenConfig,
  serverScreenConfigToDb,
} from "../lib/server-screen";
import { resolveChristmasSurface } from "../components/christmas-theme-overlay";
import type { SaleRecord } from "../lib/types";

function makeSale(id: string, patch: Partial<SaleRecord> = {}): SaleRecord {
  return {
    id,
    tableLabel: "A1",
    staffName: "Staff",
    subtotal: 1000,
    discountAmount: 0,
    tip: 0,
    grandTotal: 1000,
    paymentMethod: "card",
    items: [],
    closedAt: new Date("2026-12-01T18:00:00Z"),
    ...patch,
  };
}

test("history attribute filters identify discounts, reservations, adjustments, and combinations", () => {
  const plain = makeSale("plain");
  const discounted = makeSale("disc", { discountAmount: 150 });
  const reserved = makeSale("res", { reservationId: "res-1", guestName: "Anna" });
  const adjusted = makeSale("adj", {
    activityLog: [
      {
        id: "log-1",
        orderId: "ord-1",
        action: "cancel_item",
        staffName: "Chef",
        createdAt: new Date("2026-12-01T17:45:00Z"),
      },
    ],
  });
  const resWithDiscount = makeSale("both", {
    visitSource: "online",
    referralDiscountAmount: 100,
  });

  const all = [plain, discounted, reserved, adjusted, resWithDiscount];

  assert.deepEqual(countHistoryAttributeMatches(all), {
    discount: 2,
    reservation: 2,
    adjusted: 1,
  });

  assert.deepEqual(
    filterHistorySalesByAttributes(all, { ...DEFAULT_HISTORY_ATTRIBUTE_FILTERS, discount: true }).map((s) => s.id),
    ["disc", "both"],
  );
  assert.deepEqual(
    filterHistorySalesByAttributes(all, { ...DEFAULT_HISTORY_ATTRIBUTE_FILTERS, reservation: true }).map((s) => s.id),
    ["res", "both"],
  );
  assert.deepEqual(
    filterHistorySalesByAttributes(all, { ...DEFAULT_HISTORY_ATTRIBUTE_FILTERS, adjusted: true }).map((s) => s.id),
    ["adj"],
  );
  assert.deepEqual(
    filterHistorySalesByAttributes(all, {
      discount: true,
      reservation: true,
      adjusted: false,
    }).map((s) => s.id),
    ["both"],
  );
});

test("parseServerScreenConfig and resolveChristmasSurface preserve and route theme cleanly", () => {
  const enabled = parseServerScreenConfig({ christmasThemeEnabled: true });
  assert.equal(enabled.christmasThemeEnabled, true);
  assert.equal(serverScreenConfigToDb(enabled).christmasThemeEnabled, true);

  assert.equal(resolveChristmasSurface("/app"), "pos");
  assert.equal(resolveChristmasSurface("/client"), "client");
  assert.equal(resolveChristmasSurface("/kds"), "kitchen");
  assert.equal(resolveChristmasSurface("/bar"), "kitchen");
  assert.equal(resolveChristmasSurface("/"), "guest");
  assert.equal(resolveChristmasSurface("/reservation"), "guest");
  assert.equal(resolveChristmasSurface("/voucher"), "guest");
  assert.equal(resolveChristmasSurface("/print-station"), "off");
});
