import { isDeliveryPlatformTable } from "@/lib/delivery-platform";
import { grillGuestCountFromPrepOrder, isGrillGuestPrepOrder } from "@/lib/grill-guest-count";
import type { OrderItem, ReservationRecord, RestaurantTable } from "@/lib/types";

export type KdsFloorSummary = {
  /** Occupied dine-in tables (Wolt/Bolt delivery tables excluded). */
  tables: number;
  /** Guests known from check-ins / walk-ins and BBQ guest prep. */
  guests: number;
  /** Occupied tables with no known guest count. */
  unknownTables: number;
};

/** Count seated dine-in tables and guests for the kitchen header. */
export function summarizeKdsFloor(
  tables: Pick<RestaurantTable, "id" | "label" | "status">[],
  reservations: Pick<ReservationRecord, "status" | "partySize" | "actualPartySize" | "tableId" | "secondaryTableId" | "tertiaryTableId">[],
  items: Pick<OrderItem, "tableId" | "name" | "notes" | "notesTranslated">[],
): KdsFloorSummary {
  const active = tables.filter((table) => table.status !== "empty" && !isDeliveryPlatformTable(table.label));
  const activeIds = new Set(active.map((table) => table.id));
  const guestsByTable = new Map<string, number>();
  // One party seated across several tables counts once, on its first table.
  for (const row of reservations) {
    if (row.status !== "checked_in") continue;
    const ids = [row.tableId, row.secondaryTableId, row.tertiaryTableId].filter((id): id is string => Boolean(id && activeIds.has(id)));
    if (!ids.length) continue;
    const party = Math.max(0, row.actualPartySize ?? row.partySize ?? 0);
    guestsByTable.set(ids[0], (guestsByTable.get(ids[0]) ?? 0) + party);
    for (const id of ids.slice(1)) if (!guestsByTable.has(id)) guestsByTable.set(id, 0);
  }
  for (const item of items) {
    if (!item.tableId || !activeIds.has(item.tableId) || guestsByTable.has(item.tableId)) continue;
    if (!isGrillGuestPrepOrder(item as OrderItem)) continue;
    const count = grillGuestCountFromPrepOrder(item as OrderItem);
    if (count) guestsByTable.set(item.tableId, count);
  }
  let guests = 0;
  for (const count of guestsByTable.values()) guests += count;
  return { tables: active.length, guests, unknownTables: active.filter((table) => !guestsByTable.has(table.id)).length };
}
