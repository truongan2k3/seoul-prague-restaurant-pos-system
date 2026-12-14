import { resolveKitchenStatus } from "@/lib/auto-serve";
import type { OrderItem, RestaurantTable } from "@/lib/types";

/** Paid early / takeaway while kitchen is still working. */
export function isTablePaidInProgress(table: Pick<RestaurantTable, "paymentStatus" | "fulfillmentStatus">): boolean {
  return table.paymentStatus === "paid" && table.fulfillmentStatus !== "completed";
}

export function isTableFullySettled(table: Pick<RestaurantTable, "paymentStatus" | "fulfillmentStatus">): boolean {
  return table.paymentStatus === "paid" && table.fulfillmentStatus === "completed";
}

type PaymentItem = Pick<OrderItem, "kitchenStatus" | "status" | "isCancelled" | "modifiers">;

const isItemPaid = (item: PaymentItem) => Boolean(item.modifiers?.paid || item.modifiers?.billSettled);

/**
 * Table-level paid flag derived from its items (paid is tracked per item).
 * Returns undefined for legacy rows without per-item flags: keep the stored value.
 */
export function derivePaymentStatusFromItems(items: PaymentItem[]): "paid" | "unpaid" | undefined {
  const live = items.filter((item) => {
    const kitchenStatus = resolveKitchenStatus(item);
    return kitchenStatus !== "cancelled" && kitchenStatus !== "archived" && !item.isCancelled;
  });
  if (!live.some(isItemPaid)) return undefined;
  return live.some((item) => !isItemPaid(item)) ? "unpaid" : "paid";
}
