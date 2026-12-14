import test from "node:test";
import assert from "node:assert/strict";
import { derivePaymentStatusFromItems } from "../lib/table-payment";
import type { OrderItem } from "../lib/types";

const item = (over: Partial<OrderItem>): OrderItem => ({
  name: "Bibimbap", price: 200, quantity: 1, status: "preparing", kitchenStatus: "pending", ...over,
} as OrderItem);
const paid = { paid: true, billSettled: true };

test("paid table stays paid after moving: every live item is paid", () => {
  assert.equal(derivePaymentStatusFromItems([item({ modifiers: paid }), item({ modifiers: paid, kitchenStatus: "served" })]), "paid");
});

test("adding an item to a paid table bills only the new item", () => {
  assert.equal(derivePaymentStatusFromItems([item({ modifiers: paid }), item({})]), "unpaid");
});

test("cancelled items do not affect payment status", () => {
  assert.equal(derivePaymentStatusFromItems([item({ modifiers: paid }), item({ isCancelled: true, kitchenStatus: "cancelled" })]), "paid");
});

test("legacy rows without per-item flags keep the stored table status", () => {
  assert.equal(derivePaymentStatusFromItems([item({}), item({})]), undefined);
});
