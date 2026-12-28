import type { CheckoutPaymentRecord } from "@/lib/checkout-calculations";
import { menuItemMatchesOrderName } from "@/lib/menu-display";
import { RECEIPT_BUSINESS, VAT_RATES, type TaxGroup } from "@/lib/receipt-config";
import { defaultTaxGroupForItemType } from "@/lib/tax-summary";
import type { MenuItem, OrderItem, PaymentMethod } from "@/lib/types";
import { grillGuestCountFromPrepOrder, isGrillGuestPrepOrder } from "@/lib/grill-guest-count";

export type ReceiptGuest = { guestName?: string; guestEmail?: string; partySize?: number };

export interface ReceiptLineItem {
  code: string;
  name: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
  taxGroup: TaxGroup;
}

export interface ReceiptTaxGroupSummary {
  group: TaxGroup;
  rate: number;
  gross: number;
  base: number;
  vat: number;
}

export interface ReceiptData extends ReceiptGuest {
  orderNumber: string;
  tableLabel: string;
  staffName?: string;
  items: ReceiptLineItem[];
  subtotal: number;
  discountAmount: number;
  discountLabel?: string;
  discountPercent?: number;
  tip: number;
  /** Gift voucher value deducted from the bill (CELKEM is already net of it). */
  voucherAmount?: number;
  voucherCodes?: string[];
  grandTotal: number;
  paymentMethod: PaymentMethod;
  amountGiven?: number;
  changeDue?: number;
  closedAt: Date;
  taxGroups: ReceiptTaxGroupSummary[];
  cardAuthCode?: string;
  cardLast4?: string;
  cardBrand?: string;
  showEur?: boolean;
  showUsd?: boolean;
  eurRate?: number;
  usdRate?: number;
  /** Guest check / temporary bill — not a final paid receipt. */
  provisional?: boolean;
  business?: {
    brandName: string;
    brandAddress: string;
    legalName: string;
    companyAddress: string;
    ico: string;
    dic: string;
    phone: string;
    footerLines: string[];
  };
}

/** Czech receipt amount: 1 398,00 */
export function formatReceiptAmount(amount: number): string {
  const fixed = amount.toFixed(2);
  const [intPart, decPart] = fixed.split(".");
  const withSpaces = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${withSpaces},${decPart}`;
}

export function formatReceiptDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
}

export function formatReceiptTime(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** Short daily receipt index shown large at top (e.g. 019). */
export function formatReceiptDisplayIndex(orderNumber: string): string {
  const digits = orderNumber.replace(/\D/g, "");
  const tail = digits.slice(-3);
  return tail.padStart(3, "0");
}

export function generateOrderNumber(closedAt: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${closedAt.getFullYear()}${pad(closedAt.getMonth() + 1)}${pad(closedAt.getDate())}${pad(closedAt.getHours())}${pad(closedAt.getMinutes())}${pad(closedAt.getSeconds())}`;
}

export function receiptGuestLines(guest: ReceiptGuest): string[] {
  const singleLine = (value: string) => value.trim().replace(/[\r\n\t]+/g, " ");
  return [
    guest.guestName?.trim() ? `Zákazník: ${singleLine(guest.guestName)}` : undefined,
    guest.partySize && guest.partySize > 0 ? `Počet osob: ${guest.partySize}` : undefined,
    guest.guestEmail?.trim() ? `E-mail: ${singleLine(guest.guestEmail)}` : undefined,
  ].filter((line): line is string => Boolean(line));
}

function resolveTaxGroup(menuItem?: MenuItem, order?: OrderItem): TaxGroup {
  if (order?.taxGroup === "A" || order?.taxGroup === "B") return order.taxGroup;
  if (menuItem?.taxGroup === "A" || menuItem?.taxGroup === "B") return menuItem.taxGroup;
  const itemType = order?.itemType ?? menuItem?.itemType;
  if (itemType) return defaultTaxGroupForItemType(itemType);
  return "B";
}

export function resolveItemCode(
  menuItem: MenuItem | undefined,
  index: number,
  order?: Pick<OrderItem, "itemType">,
): string {
  if (menuItem) {
    const prefix = menuItem.itemType === "drink" ? "D" : "P";
    const num = menuItem.sortOrder > 0 ? menuItem.sortOrder : index + 1;
    return `${prefix}${num}`;
  }
  if (order?.itemType) {
    const prefix = order.itemType === "drink" ? "D" : "P";
    return `${prefix}${index + 1}`;
  }
  return `X${index + 1}`;
}

export function buildReceiptLines(
  orders: OrderItem[],
  menuById: Map<string, MenuItem>,
): ReceiptLineItem[] {
  const raw = orders.map((item, index) => {
    const menuItem = item.menuItemId ? menuById.get(item.menuItemId) : undefined;
    const matchedMenu =
      menuItem ??
      [...menuById.values()].find(
        (m) => menuItemMatchesOrderName(m, item.name) && m.price === item.price,
      );

    return {
      code: resolveItemCode(matchedMenu, index, item),
      name: item.name,
      quantity: item.quantity,
      unitPrice: item.price,
      lineTotal: item.price * item.quantity,
      taxGroup: resolveTaxGroup(matchedMenu, item),
    };
  });

  return mergeReceiptLines(raw);
}

function receiptLineMergeKey(line: ReceiptLineItem): string {
  return `${line.name}\u0000${line.unitPrice.toFixed(2)}\u0000${line.taxGroup}`;
}

/** Combine identical items on printed receipt (same name, price, VAT group). */
export function mergeReceiptLines(lines: ReceiptLineItem[]): ReceiptLineItem[] {
  const merged: ReceiptLineItem[] = [];
  const indexByKey = new Map<string, number>();

  for (const line of lines) {
    const key = receiptLineMergeKey(line);
    const existingIndex = indexByKey.get(key);
    if (existingIndex === undefined) {
      indexByKey.set(key, merged.length);
      merged.push({ ...line });
      continue;
    }
    const existing = merged[existingIndex];
    existing.quantity += line.quantity;
    existing.lineTotal += line.lineTotal;
  }

  return merged;
}

/** VAT-inclusive gross → base (Základ) and DPH */
export function grossToVatBreakdown(gross: number, rate: number) {
  const base = gross / (1 + rate / 100);
  const vat = gross - base;
  return { base, vat };
}

export function calcReceiptTaxGroups(
  items: ReceiptLineItem[],
  subtotal: number,
  discountAmount: number,
): ReceiptTaxGroupSummary[] {
  if (subtotal <= 0) return [];

  const discountRatio = Math.max(0, (subtotal - discountAmount) / subtotal);

  const grossByGroup: Record<TaxGroup, number> = { A: 0, B: 0 };
  for (const line of items) {
    grossByGroup[line.taxGroup] += line.lineTotal * discountRatio;
  }

  return (["A", "B"] as const)
    .filter((group) => grossByGroup[group] > 0.001)
    .map((group) => {
      const gross = grossByGroup[group];
      const rate = VAT_RATES[group];
      const { base, vat } = grossToVatBreakdown(gross, rate);
      return { group, rate, gross, base, vat };
    });
}

export function buildReceiptData(input: {
  tableLabel: string;
  staffName?: string;
  guest?: ReceiptGuest;
  referralCode?: string;
  referralPercent?: number;
  orders: OrderItem[];
  payment: CheckoutPaymentRecord;
  menuItems: MenuItem[];
  closedAt?: Date;
  showEur?: boolean;
  showUsd?: boolean;
  eurRate?: number;
  usdRate?: number;
  provisional?: boolean;
  business?: ReceiptData["business"];
}): ReceiptData {
  const closedAt = input.closedAt ?? new Date();
  const menuById = new Map(input.menuItems.map((m) => [m.id, m]));
  const allItems = buildReceiptLines(input.orders, menuById);
  const customerOrders = input.orders.filter(order => {
    if (isGrillGuestPrepOrder(order)) return false;
    const menu = order.menuItemId ? menuById.get(order.menuItemId) : undefined;
    return ![order.name, menu?.nameEn, menu?.nameCz, menu?.nameZh, menu?.category]
      .some(name => name && /\bbanchan\b/i.test(name));
  });
  const items = buildReceiptLines(customerOrders, menuById);

  // Payment payload is already one person's share for equal split (orders are scaled too).
  const subtotal = input.payment.subtotal;
  const discountAmount = input.payment.discountAmount;
  const tip = input.payment.tip;
  const grandTotal = input.payment.grandTotal;

  const referralCode = (input.referralCode ?? input.payment.referral?.code)?.trim();
  const referralPercent = input.referralPercent ?? input.payment.referral?.discountPercent ?? 0;
  const manualValue = input.payment.discountValue;
  const hasReferral = referralPercent > 0 || Boolean(referralCode);
  const effectivePercent = subtotal > 0 ? discountAmount / subtotal * 100 : 0;
  const discountPercent = discountAmount <= 0 ? undefined
    : hasReferral && manualValue <= 0 && referralPercent > 0 ? referralPercent
    : !hasReferral && input.payment.discountType === "percent" && manualValue > 0 ? manualValue
    : hasReferral || input.payment.discountType === "percent" ? effectivePercent : undefined;
  const percentLabel = discountPercent && discountPercent > 0
    ? ` (${Number(discountPercent.toFixed(2))}%)` : "";
  const discountLabel = discountAmount > 0
    ? `Sleva${referralCode ? ` ${referralCode}` : ""}${percentLabel}:` : undefined;

  // Hidden customer rows still contribute to the paid totals and VAT.
  const taxGroups = calcReceiptTaxGroups(allItems, subtotal, discountAmount);
  const prepGuestCount = input.orders.filter(isGrillGuestPrepOrder)
    .map(grillGuestCountFromPrepOrder).find(count => count != null && count > 0);

  return {
    orderNumber: generateOrderNumber(closedAt),
    tableLabel: input.tableLabel,
    staffName: input.staffName,
    guestName: input.guest?.guestName?.trim() || undefined,
    guestEmail: input.guest?.guestEmail?.trim() || undefined,
    partySize: input.guest?.partySize ?? prepGuestCount ?? undefined,
    items,
    subtotal,
    discountAmount,
    discountLabel,
    discountPercent,
    tip,
    voucherAmount: (input.payment.voucherDiscountAmount ?? 0) > 0 ? input.payment.voucherDiscountAmount : undefined,
    voucherCodes: input.payment.voucherCodes?.length ? input.payment.voucherCodes : undefined,
    grandTotal,
    paymentMethod: input.payment.paymentMethod,
    amountGiven: input.provisional ? undefined : input.payment.amountGiven,
    changeDue: input.provisional ? undefined : input.payment.changeDue,
    cardAuthCode: input.provisional ? undefined : input.payment.cardAuthCode,
    cardLast4: input.provisional ? undefined : input.payment.cardLast4,
    cardBrand: input.provisional ? undefined : input.payment.cardBrand,
    closedAt,
    taxGroups,
    showEur: input.showEur,
    showUsd: input.showUsd,
    eurRate: input.eurRate,
    usdRate: input.usdRate,
    provisional: input.provisional,
    business: input.business,
  };
}

export function buildTestReceiptData(business: ReceiptData["business"]): ReceiptData {
  const closedAt = new Date();
  return {
    orderNumber: generateOrderNumber(closedAt),
    tableLabel: "T5",
    staffName: "Master Liu",
    items: [
      {
        code: "P1",
        name: "Signature Hotpot Broth",
        quantity: 2,
        unitPrice: 189,
        lineTotal: 378,
        taxGroup: "B",
      },
      {
        code: "D1",
        name: "Plum Juice",
        quantity: 2,
        unitPrice: 59,
        lineTotal: 118,
        taxGroup: "A",
      },
    ],
    subtotal: 496,
    discountAmount: 49.6,
    discountLabel: "Sleva (10%):",
    discountPercent: 10,
    tip: 50,
    grandTotal: 496.4,
    paymentMethod: "card",
    cardAuthCode: "A98765",
    cardLast4: "4321",
    cardBrand: "Mastercard",
    closedAt,
    taxGroups: [
      { group: "A", rate: 21, gross: 106.2, base: 87.77, vat: 18.43 },
      { group: "B", rate: 12, gross: 340.2, base: 303.75, vat: 36.45 },
    ],
    business,
  };
}

export { RECEIPT_BUSINESS };

/** Receipt label for the gift voucher line, e.g. "Dárkový poukaz SP-AB12:". */
export function receiptVoucherLabel(data: Pick<ReceiptData, "voucherCodes">): string {
  const codes = (data.voucherCodes ?? []).filter(Boolean);
  return `Dárkový poukaz${codes.length ? ` ${codes.join(", ")}` : ""}:`;
}

/** Voucher amount as shown on the receipt (negative: it reduces what the guest pays). */
export function receiptVoucherValue(data: Pick<ReceiptData, "voucherAmount">, format: (n: number) => string): string {
  return `-${format(data.voucherAmount ?? 0)}`;
}
