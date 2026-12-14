import { saleHasHistoryAlert } from "@/lib/order-activity";
import type { SaleRecord } from "@/lib/types";

export type HistoryAttributeFilterKey = "discount" | "reservation" | "adjusted";
export type HistoryAttributeFilters = Record<HistoryAttributeFilterKey, boolean>;

export const DEFAULT_HISTORY_ATTRIBUTE_FILTERS: HistoryAttributeFilters = {
  discount: false,
  reservation: false,
  adjusted: false,
};

export function saleHasDiscount(
  sale: Pick<SaleRecord, "discountAmount" | "referralDiscountAmount">,
): boolean {
  return sale.discountAmount > 0 || (sale.referralDiscountAmount ?? 0) > 0;
}

export function saleHasReservation(
  sale: Pick<SaleRecord, "reservationId" | "visitSource" | "guestName">,
): boolean {
  return (
    Boolean(sale.reservationId) ||
    (Boolean(sale.visitSource) && sale.visitSource !== "walk_in") ||
    Boolean(sale.guestName?.trim())
  );
}

export function saleHasAdjustment(sale: Pick<SaleRecord, "activityLog"> & Partial<Pick<SaleRecord, "items">>): boolean {
  return saleHasHistoryAlert(sale);
}

export function activeHistoryFilterCount(filters: HistoryAttributeFilters): number {
  return (
    (filters.discount ? 1 : 0) +
    (filters.reservation ? 1 : 0) +
    (filters.adjusted ? 1 : 0)
  );
}

export function filterHistorySalesByAttributes<T extends SaleRecord>(
  sales: T[],
  filters: HistoryAttributeFilters,
): T[] {
  if (!filters.discount && !filters.reservation && !filters.adjusted) {
    return sales;
  }
  return sales.filter((sale) => {
    if (filters.discount && !saleHasDiscount(sale)) return false;
    if (filters.reservation && !saleHasReservation(sale)) return false;
    if (filters.adjusted && !saleHasAdjustment(sale)) return false;
    return true;
  });
}

export function countHistoryAttributeMatches(
  sales: SaleRecord[],
): Record<HistoryAttributeFilterKey, number> {
  let discount = 0;
  let reservation = 0;
  let adjusted = 0;
  for (const sale of sales) {
    if (saleHasDiscount(sale)) discount += 1;
    if (saleHasReservation(sale)) reservation += 1;
    if (saleHasAdjustment(sale)) adjusted += 1;
  }
  return { discount, reservation, adjusted };
}
