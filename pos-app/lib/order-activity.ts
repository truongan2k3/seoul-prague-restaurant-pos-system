import type { OrderLogEntry, PaymentMethod, SaleRecord } from "@/lib/types";
import { formatCzk } from "@/lib/currency";

export const CANCEL_ACTIVITY_ACTIONS = [
  "cancel_item",
  "qty_reduced",
  "removed_from_order",
] as const;

export const TIP_EDIT_ACTIVITY_ACTION = "tip_edited" as const;

export const HISTORY_ALERT_ACTIONS = [
  ...CANCEL_ACTIVITY_ACTIONS,
  TIP_EDIT_ACTIVITY_ACTION,
] as const;

export type CancelActivityAction = (typeof CANCEL_ACTIVITY_ACTIONS)[number];

export function isCancelActivityAction(action: string): boolean {
  return (CANCEL_ACTIVITY_ACTIONS as readonly string[]).includes(action);
}

export function isHistoryAlertAction(action: string): boolean {
  return (HISTORY_ALERT_ACTIONS as readonly string[]).includes(action);
}

/**
 * Staff table messages / notes are not billed, so cancelling them is not an
 * adjustment. Newer logs carry meta.nonBillable; older ones are recognised by
 * the Chinese text kitchen messages are stored with (menu item names are not).
 */
export function isNonBillableActivityEntry(entry: Pick<OrderLogEntry, "itemName" | "meta">): boolean {
  if (entry.meta?.nonBillable === true) return true;
  return /[\u3400-\u9fff]/.test(entry.itemName ?? "");
}

/** Activity entries that should raise the History warning. */
export function historyAlertEntries(sale: Pick<SaleRecord, "activityLog">): OrderLogEntry[] {
  return (sale.activityLog ?? []).filter((entry) =>
    isHistoryAlertAction(entry.action) && !(isCancelActivityAction(entry.action) && isNonBillableActivityEntry(entry)));
}

export function saleHasCancelActivity(sale: Pick<SaleRecord, "activityLog">): boolean {
  return (sale.activityLog ?? []).some((entry) => isCancelActivityAction(entry.action));
}

export type SalePriceOverride = { name: string; quantity: number; originalPrice: number; price: number };

type PriceOverrideSale = Partial<Pick<SaleRecord, "items" | "splitMode" | "splitCount">>;

/** Items sold below/above their original unit price (line discount, free item, manual price). */
export function salePriceOverrides(sale: PriceOverrideSale): SalePriceOverride[] {
  const rows: SalePriceOverride[] = [];
  // An equal split stores each guest's share of every line, e.g. half price for 2 guests.
  const shares = sale.splitMode === "equal" && Number(sale.splitCount) > 1 ? Number(sale.splitCount) : 1;
  for (const item of sale.items ?? []) {
    if (item.isPrintedNote || item.modifiers?.kitchenMessage || item.quantity <= 0) continue;
    const original = Number(item.modifiers?.originalUnitPrice ?? item.originalPrice);
    const price = Number(item.price);
    if (!Number.isFinite(original) || !Number.isFinite(price) || Math.abs(original - price) < 0.005) continue;
    if (shares > 1 && Math.abs(original - price * shares) <= 0.01 * shares) continue;
    rows.push({ name: item.name, quantity: item.quantity, originalPrice: original, price });
  }
  return rows;
}

export function saleHasPriceOverride(sale: PriceOverrideSale): boolean {
  return salePriceOverrides(sale).length > 0;
}

export function saleHasHistoryAlert(sale: Pick<SaleRecord, "activityLog"> & PriceOverrideSale): boolean {
  return historyAlertEntries(sale).length > 0 || saleHasPriceOverride(sale);
}

export function formatCancelActivityLine(entry: OrderLogEntry): string {
  const qty = Number(entry.meta?.quantity ?? 1);
  const reason = typeof entry.meta?.reason === "string" ? entry.meta.reason : "";
  const status = typeof entry.meta?.previousStatus === "string" ? entry.meta.previousStatus : "";
  const name = entry.itemName?.trim() || "Item";
  const qtyLabel = qty > 1 ? `${qty}× ${name}` : name;
  const bits = [qtyLabel];
  if (status) bits.push(`(${status})`);
  if (reason) bits.push(`— ${reason}`);
  return bits.join(" ");
}

export function formatTipEditActivityLine(entry: OrderLogEntry): string {
  const previousTip = Number(entry.meta?.previousTip ?? 0);
  const newTip = Number(entry.meta?.newTip ?? 0);
  const previousTipMethod =
    (entry.meta?.previousTipPaymentMethod as PaymentMethod | undefined) ?? "cash";
  const newTipMethod =
    (entry.meta?.newTipPaymentMethod as PaymentMethod | undefined) ?? previousTipMethod;
  const previousPaymentMethod =
    (entry.meta?.previousPaymentMethod as PaymentMethod | undefined) ?? previousTipMethod;
  const newPaymentMethod =
    (entry.meta?.newPaymentMethod as PaymentMethod | undefined) ?? previousPaymentMethod;

  const parts: string[] = [];
  if (previousTip !== newTip || previousTipMethod !== newTipMethod) {
    const tipPart = `${formatCzk(previousTip)} → ${formatCzk(newTip)}`;
    parts.push(
      previousTipMethod !== newTipMethod ? `${tipPart} (${previousTipMethod} → ${newTipMethod})` : tipPart,
    );
  }
  if (previousPaymentMethod !== newPaymentMethod) {
    parts.push(`payment ${previousPaymentMethod} → ${newPaymentMethod}`);
  }
  return parts.length > 0 ? parts.join(" · ") : formatCzk(newTip);
}

export function formatHistoryActivityLine(entry: OrderLogEntry): string {
  if (entry.action === TIP_EDIT_ACTIVITY_ACTION) {
    return formatTipEditActivityLine(entry);
  }
  return formatCancelActivityLine(entry);
}

export function historyActivityLogLabelKey(
  action: string,
): "logCancelItem" | "logTipEdited" {
  return action === TIP_EDIT_ACTIVITY_ACTION ? "logTipEdited" : "logCancelItem";
}
