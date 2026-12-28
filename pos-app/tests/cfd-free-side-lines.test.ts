import test from "node:test";
import assert from "node:assert/strict";
import { isFreeSideLine } from "../lib/cfd-display";
import type { OrderItem } from "../lib/types";

test("customer display hides free sides but keeps paid and comped items", () => {
  const line = (order: Partial<OrderItem>) => ({ name: "x", quantity: 1, price: 0, ...order }) as OrderItem;
  assert.equal(isFreeSideLine(line({ name: "BBQ Sauces · 4", notes: "BBQ Sauces · 4" })), true);
  assert.equal(isFreeSideLine(line({ name: "Banchan" })), true);
  assert.equal(isFreeSideLine(line({ name: "Mango", price: 109 })), false);
  assert.equal(isFreeSideLine(line({ name: "Hunan", modifiers: { originalUnitPrice: 219 } })), false);
});
