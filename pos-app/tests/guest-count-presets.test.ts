import test from "node:test";
import assert from "node:assert/strict";
import { defaultGuestButtons } from "@/lib/guest-count-presets";

test("guest count buttons follow table size", () => {
  for (const label of ["C1", "C2", "C3", "D2", "D3"]) assert.equal(defaultGuestButtons(label), 4);
  for (const label of ["B1", "b2", "B3", "D4"]) assert.equal(defaultGuestButtons(label), 2);
  for (const label of ["D1", "A1", "A2", " A3 "]) assert.equal(defaultGuestButtons(label), 6);
  assert.equal(defaultGuestButtons("Bar"), 4);
});
