import test from "node:test";
import assert from "node:assert/strict";
import {
  collectCancelledItemsFromOpenLogs,
  collectCancelledItemsFromSales,
  mergeCancelledItemSources,
} from "../lib/cancelled-items-history";
import type { SaleRecord } from "../lib/types";

const removal = {
  id: "log-1", orderId: "item-1", itemName: "Hunan (Kuřecí)", action: "removed_from_order",
  staffName: "Adam", meta: { quantity: 1 }, createdAt: new Date("2026-12-08T11:56:00Z"),
};
const sale = (id: string) => ({ id, tableLabel: "A1", items: [], grandTotal: 500, activityLog: [removal] }) as unknown as SaleRecord;

test("one removal shared by every split payment is listed once", () => {
  const rows = collectCancelledItemsFromSales([sale("s1"), sale("s2"), sale("s3"), sale("s4"), sale("s5")]);
  assert.equal(rows.length, 1);
});

test("open log already captured by a split payment is not listed again", () => {
  const fromSales = collectCancelledItemsFromSales([sale("s1")]);
  const fromOpen = collectCancelledItemsFromOpenLogs([{ ...removal, tableLabel: "A1" }]);
  assert.equal(mergeCancelledItemSources(fromSales, fromOpen).length, 1);
});

test("separate removals stay separate", () => {
  const other = { ...sale("s2"), activityLog: [{ ...removal, id: "log-2" }] } as SaleRecord;
  assert.equal(collectCancelledItemsFromSales([sale("s1"), other]).length, 2);
});

import { saleHasHistoryAlert, salePriceOverrides } from "../lib/order-activity";
import type { OrderItem } from "../lib/types";

test("history flags items sold below their original price", () => {
  const items = [
    { name: "Hunan", quantity: 1, price: 0, modifiers: { originalUnitPrice: 219 } },
    { name: "Rice", quantity: 2, price: 39, modifiers: { originalUnitPrice: 39 } },
  ] as OrderItem[];
  assert.deepEqual(salePriceOverrides({ items }).map((row) => row.name), ["Hunan"]);
  assert.equal(saleHasHistoryAlert({ activityLog: [], items }), true);
  assert.equal(saleHasHistoryAlert({ activityLog: [], items: [items[1]] }), false);
});

test("equal split shares and cancelled table messages do not raise the history warning", () => {
  const items = [
    { name: "Seoul Sunset", quantity: 1, price: 109.5, modifiers: { originalUnitPrice: 219 } },
    { name: "Kimchi Hotpot", quantity: 1, price: 340, modifiers: { originalUnitPrice: 680 } },
  ] as OrderItem[];
  assert.equal(saleHasHistoryAlert({ activityLog: [], items, splitMode: "equal", splitCount: 2 }), false);
  assert.equal(saleHasHistoryAlert({ activityLog: [], items, splitMode: "total", splitCount: 1 }), true);
  // A real discount on top of an equal split is still flagged.
  const discounted = [{ name: "Wagyu", quantity: 1, price: 300, modifiers: { originalUnitPrice: 1398 } }] as OrderItem[];
  assert.equal(saleHasHistoryAlert({ activityLog: [], items: discounted, splitMode: "equal", splitCount: 2 }), true);

  const log = (itemName: string, meta: Record<string, unknown> = {}) => ({
    id: itemName, orderId: "", itemName, action: "removed_from_order", staffName: "Adam", createdAt: new Date(), meta,
  });
  assert.equal(saleHasHistoryAlert({ activityLog: [log("优先考虑这张表。他们需要在21:00之前离开")], items: [] }), false);
  assert.equal(saleHasHistoryAlert({ activityLog: [log("Mango", { nonBillable: true })], items: [] }), false);
  assert.equal(saleHasHistoryAlert({ activityLog: [log("Mango")], items: [] }), true);
});
