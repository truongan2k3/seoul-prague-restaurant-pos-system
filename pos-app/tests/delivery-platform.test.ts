import test from "node:test";
import assert from "node:assert/strict";
import { currentDeliveryPlatform, isDeliveryPlatformTable, labelForDeliveryPlatform } from "../lib/delivery-platform";

test("Wolt/Bolt table labels switch platform without losing the table code", () => {
  assert.equal(isDeliveryPlatformTable("Wolt / Bolt"), true);
  assert.equal(isDeliveryPlatformTable("A1"), false);
  assert.equal(labelForDeliveryPlatform("Wolt / Bolt", "Bolt"), "Bolt");
  assert.equal(labelForDeliveryPlatform("S5 Wolt", "Bolt"), "S5 Bolt");
  assert.equal(labelForDeliveryPlatform("S5 bolt", "Wolt"), "S5 Wolt");
  assert.equal(currentDeliveryPlatform("S5 Bolt"), "Bolt");
  assert.equal(currentDeliveryPlatform("Wolt/Bolt"), null);
});
