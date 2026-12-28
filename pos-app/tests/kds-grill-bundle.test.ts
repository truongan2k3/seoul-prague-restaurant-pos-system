import test from "node:test";
import assert from "node:assert/strict";
import { bundleGrillSideLines, type ServerScreenOrderCardLine } from "../lib/server-screen";

const companion = (id: string, done = false): ServerScreenOrderCardLine => ({
  key: `p1::${id}`, kind: "companion", name: id, nameZh: null, note: null,
  remainingIds: done ? [] : [`p1::${id}`], unitIds: [`p1::${id}`], doneCount: done ? 1 : 0,
  companionKey: `p1::${id}`, parentItemId: "p1", isGrill: true,
});

test("grill sides merge into BBQ sauces line plus charcoal", () => {
  const sauce: ServerScreenOrderCardLine = { key: "s", kind: "item", name: "BBQ Sauces · 4", nameZh: null, note: null,
    remainingIds: ["sauce1"], unitIds: ["sauce1"], doneCount: 0, isSubitem: true };
  const lines = bundleGrillSideLines({
    sauceLines: [sauce],
    companionLines: ["banchan", "lettuce", "garlic", "leek", "charcoal"].map((id) => companion(id, id === "garlic")),
    sauceGuests: 4, language: "en", chinesePrimary: false, showChineseForGrill: false, waveId: "w", parentId: "p1",
  });
  assert.equal(lines.length, 2);
  assert.equal(lines[0].name, "BBQ Sauces (4) - Banchan - Garlic - Lettuce - Leek Salad");
  assert.deepEqual(lines[0].remainingIds, ["sauce1", "p1::banchan", "p1::lettuce", "p1::leek"]);
  assert.equal(lines[0].isBundle, true);
  assert.equal(lines[1].companionKey, "p1::charcoal");
  const zh = bundleGrillSideLines({ sauceLines: [sauce], companionLines: [companion("banchan")], sauceGuests: 4,
    language: "en", chinesePrimary: true, waveId: "w", parentId: "p1" });
  assert.equal(zh[0].name, "BBQ酱料 (4) - 小菜");
  assert.equal(zh[0].nameZh, "BBQ Sauces (4) - Banchan");
});
