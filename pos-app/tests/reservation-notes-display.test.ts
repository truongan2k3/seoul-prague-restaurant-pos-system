import test from "node:test";
import assert from "node:assert/strict";
import { parseReservationBbqNotes } from "@/lib/reservation-guest-form";

test("guest note keeps line breaks after removing the BBQ tag", () => {
  const { bbq, noteText } = parseReservationBbqNotes("[BBQ: Yes]  Birthday cake\nPlease seat near window\n\nAllergy: nuts");
  assert.equal(bbq, "yes");
  assert.equal(noteText, "Birthday cake\nPlease seat near window\n\nAllergy: nuts");
});
