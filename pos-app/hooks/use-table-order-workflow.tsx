"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ItemTransferModal } from "@/components/item-transfer-modal";
import { ChangeTableModal } from "@/components/change-table-modal";
import { DeliveryPlatformPicker } from "@/components/delivery-platform-picker";
import { GuestCountPrompt } from "@/components/guest-count-prompt";
import { isDeliveryPlatformTable, labelForDeliveryPlatform, type DeliveryPlatform } from "@/lib/delivery-platform";
import { NewOrderModal } from "@/components/new-order-modal";
import { PaymentModal } from "@/components/payment-modal";
import { PosVoucherAppliedOverlay } from "@/components/pos-voucher-applied-overlay";
import type { CheckoutSubmitPayload } from "@/components/checkout-panel";
import { useApp } from "@/contexts/app-context";
import { useReceiptPrint } from "@/contexts/receipt-print-context";
import { useSettings } from "@/contexts/settings-context";
import {
  applyFulfillmentModeToNewOrders,
  shouldPrintKitchenOnSend,
} from "@/lib/kitchen-fulfillment-mode";
import { reportPrintFailed } from "@/lib/print-failed-alert";
import { expectPrintStationAck } from "@/lib/print-station-ack";
import { ordersFromLines } from "@/lib/checkout-calculations";
import { finalizeBillOnlyOrder, isBillOnlyOrderLine } from "@/lib/menu-item-dispatch";
import { isKitchenMessageOrder } from "@/lib/kitchen-message-order";
import { resolveKitchenStatus } from "@/lib/auto-serve";
import { filterItemsForBoard } from "@/lib/order-board";
import { sendCfdEvent } from "@/lib/cfd-display";
import type { MenuCategoryRecord, MenuItem, OrderItem, RestaurantTable } from "@/lib/types";
import type { VoucherCode } from "@/lib/voucher";
import {
  appendOrdersToTable,
  checkoutTable,
  forceCloseTable,
  mergeTables,
  occupyTable,
  transferTable,
  updateTableOrders,
  writeTableGuestCount,
} from "@/src/lib/table-actions";
import { inferServiceChannel } from "@/lib/tax-summary";
import { mapTableRow, updateTableMetadata } from "@/src/lib/supabase-data";
import { fetchReceiptGuest } from "@/src/lib/receipt-guest";

export type AppliedVoucherLine = { code: string; denominationCzk: number };

export type TableOrderModalState =
  | { type: "new-order"; tableId: string; mode: "new" | "append" }
  | { type: "change-table"; tableId: string; returnTo?: "new-order-append" }
  | { type: "checkout"; tableId: string; orders: OrderItem[] }
  | null;

interface UseTableOrderWorkflowOptions {
  tables: RestaurantTable[];
  setTables: React.Dispatch<React.SetStateAction<RestaurantTable[]>>;
  menuItems: MenuItem[];
  categories: MenuCategoryRecord[];
  orderItems: OrderItem[];
  onRefresh: () => void;
  onRefreshFloor?: () => void;
}

function mapAppliedCodes(codes: VoucherCode[]): AppliedVoucherLine[] {
  return codes.map((code) => ({
    code: code.code,
    denominationCzk: Number(code.denominationCzk) || 0,
  }));
}

export function useTableOrderWorkflow({
  tables,
  setTables,
  menuItems,
  categories,
  orderItems,
  onRefresh,
  onRefreshFloor,
}: UseTableOrderWorkflowOptions) {
  const refreshAfterAction = onRefreshFloor ?? onRefresh;
  const { staff, logAction, translate } = useApp();
  const { settings } = useSettings();
  const { printReceipt, printKitchenOrder } = useReceiptPrint();
  const [modal, setModal] = useState<TableOrderModalState>(null);
  const [transferTableId, setTransferTableId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const actionLockRef = useRef(false);
  const [appliedVouchers, setAppliedVouchers] = useState<AppliedVoucherLine[]>([]);
  const [appliedVouchersTableId, setAppliedVouchersTableId] = useState<string | null>(null);
  const [voucherAppliedFlash, setVoucherAppliedFlash] = useState<VoucherCode | null>(null);

  useEffect(() => {
    if (modal?.type !== "new-order" || modal.tableId !== transferTableId) setTransferTableId(null);
  }, [modal, transferTableId]);

  const selectedTable = modal ? tables.find((t) => t.id === modal.tableId) : undefined;
  const activeTableIdForVoucher =
    modal?.type === "new-order" || modal?.type === "checkout" ? modal.tableId : null;

  const refreshAppliedVouchers = useCallback(async (tableId?: string | null) => {
    const id = tableId ?? activeTableIdForVoucher;
    if (!id) {
      setAppliedVouchers([]);
      setAppliedVouchersTableId(null);
      return;
    }
    try {
      const response = await fetch(
        `/api/vouchers/staff/apply?tableId=${encodeURIComponent(id)}`,
      );
      const payload = (await response.json()) as { codes?: VoucherCode[]; error?: string };
      if (!response.ok) {
        setAppliedVouchers([]);
        setAppliedVouchersTableId(id);
        return;
      }
      setAppliedVouchers(mapAppliedCodes(payload.codes ?? []));
      setAppliedVouchersTableId(id);
    } catch {
      setAppliedVouchers([]);
      setAppliedVouchersTableId(id);
    }
  }, [activeTableIdForVoucher]);

  useEffect(() => {
    if (!activeTableIdForVoucher) {
      setAppliedVouchers([]);
      setAppliedVouchersTableId(null);
      return;
    }
    if (appliedVouchersTableId === activeTableIdForVoucher) return;
    void refreshAppliedVouchers(activeTableIdForVoucher);
  }, [activeTableIdForVoucher, appliedVouchersTableId, refreshAppliedVouchers]);

  const handleVoucherApplied = useCallback(
    (code: VoucherCode) => {
      void refreshAppliedVouchers();
      setVoucherAppliedFlash(code);
      // Guest-facing display: green "voucher redeemed" animation with the amount.
      void sendCfdEvent("VOUCHER_APPLIED", {
        amountCzk: Number(code.denominationCzk) || 0,
        code: code.code,
        tableLabel: tables.find((table) => table.id === code.appliedTableId)?.label ?? null,
      });
    },
    [refreshAppliedVouchers, tables],
  );

  const applyVoucherCode = useCallback(
    async (code: string, tableId?: string, tableLabel?: string) => {
      const id = tableId ?? activeTableIdForVoucher;
      if (!id) return { error: "No active table." };
      const label =
        tableLabel ??
        tables.find((table) => table.id === id)?.label ??
        undefined;
      try {
        const response = await fetch("/api/vouchers/staff/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            action: "apply",
            code,
            tableId: id,
            tableLabel: label,
          }),
        });
        const payload = (await response.json()) as { code?: VoucherCode; error?: string };
        if (!response.ok) {
          return { error: payload.error || "Could not apply voucher." };
        }
        await refreshAppliedVouchers(id);
        return { error: null, code: payload.code };
      } catch {
        return { error: "Could not apply voucher." };
      }
    },
    [activeTableIdForVoucher, refreshAppliedVouchers, tables],
  );

  const removeVoucher = useCallback(
    async (code: string) => {
      const id = activeTableIdForVoucher;
      if (!id) return;
      try {
        await fetch("/api/vouchers/staff/apply", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "release", code, tableId: id }),
        });
      } catch {
        /* ignore — refresh will show current state */
      }
      await refreshAppliedVouchers(id);
    },
    [activeTableIdForVoucher, refreshAppliedVouchers],
  );

  const redeemAppliedVouchers = useCallback(
    async (tableId: string, tableLabel: string) => {
      try {
        await fetch("/api/vouchers/staff/redeem-applied", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ tableId, tableLabel }),
        });
      } catch {
        /* payment already succeeded — redeem is best-effort */
      }
      if (activeTableIdForVoucher === tableId) {
        setAppliedVouchers([]);
      }
    },
    [activeTableIdForVoucher],
  );

  const openChangeTable = (tableId: string, returnTo?: "new-order-append") => {
    setActionError(null);
    setModal({ type: "change-table", tableId, returnTo });
  };

  const openNewOrder = (tableId: string, mode: "new" | "append" = "new") => {
    setActionError(null);
    setModal({ type: "new-order", tableId, mode });
  };

  const [platformPickTableId, setPlatformPickTableId] = useState<string | null>(null);
  const [platformSaving, setPlatformSaving] = useState(false);

  /** Shared Wolt/Bolt table: rename to the chosen platform, then start the order. */
  const pickDeliveryPlatform = async (platform: DeliveryPlatform) => {
    const table = tables.find((candidate) => candidate.id === platformPickTableId);
    if (!table) { setPlatformPickTableId(null); return; }
    const nextLabel = labelForDeliveryPlatform(table.label, platform);
    if (nextLabel !== table.label) {
      setPlatformSaving(true);
      const { error } = await updateTableMetadata(table.id, { label: nextLabel });
      setPlatformSaving(false);
      if (error) { setActionError(error.message); return; }
      setTables((prev) => prev.map((row) => (row.id === table.id ? { ...row, label: nextLabel } : row)));
      logAction("delivery platform", `${table.label} → ${nextLabel}`);
    }
    setPlatformPickTableId(null);
    openNewOrder(table.id, "new");
  };

  const [guestPromptTableId, setGuestPromptTableId] = useState<string | null>(null);
  const [guestSaving, setGuestSaving] = useState(false);

  /** Walk-in table: remember the guest count, then start the order. */
  const confirmGuestCount = async (count: number) => {
    const tableId = guestPromptTableId;
    if (!tableId) return;
    setGuestSaving(true);
    const { error } = await writeTableGuestCount(tableId, count);
    setGuestSaving(false);
    if (error) { setActionError(error.message); return; }
    setTables((prev) => prev.map((row) => (row.id === tableId ? { ...row, guestCount: count } : row)));
    setGuestPromptTableId(null);
    openNewOrder(tableId, "new");
  };

  /** Empty → new order; occupied → split menu + current bill (Send / Checkout). */
  const handleTableClick = (table: RestaurantTable) => {
    if (table.status === "empty" && isDeliveryPlatformTable(table.label)) {
      setActionError(null);
      setPlatformPickTableId(table.id);
      return;
    }
    if (table.status === "empty" && inferServiceChannel(table.label) === "dine_in") {
      // Checked-in reservations already seat the table, so an empty table is a walk-in.
      setActionError(null);
      setGuestPromptTableId(table.id);
      return;
    }
    if (table.status === "empty") {
      openNewOrder(table.id, "new");
    } else {
      openNewOrder(table.id, "append");
    }
  };

  const handleSendToKitchen = async (orders: OrderItem[]) => {
    if (!modal || modal.type !== "new-order") return;
    if (actionLockRef.current) return;

    actionLockRef.current = true;
    setIsSaving(true);
    setActionError(null);

    try {
      const preparedOrders = applyFulfillmentModeToNewOrders(
        orders,
        settings.kitchenFulfillmentMode,
      );
      const isAppend = modal.mode === "append";
      const { data, error } = isAppend
        ? await appendOrdersToTable(
            modal.tableId,
            preparedOrders,
            staff?.id,
            staff?.name,
            selectedTable?.label,
          )
        : await occupyTable(
            modal.tableId,
            preparedOrders,
            staff?.id,
            staff?.name,
            selectedTable?.label,
          );

      if (error || !data) {
        setActionError(error?.message ?? "Failed to send order.");
        throw new Error(error?.message ?? "Failed to send order.");
      }

      logAction(isAppend ? "add items" : "new order", `Table ${selectedTable?.label}`);

      if (shouldPrintKitchenOnSend(settings) && selectedTable) {
        const printable = preparedOrders.filter((o) => (!isBillOnlyOrderLine(o) && !o.skipPrint) || (settings.kitchenPrintViaStation && isKitchenMessageOrder(o)));
        if (printable.length > 0) {
          const isBridgeHost = typeof window !== "undefined" && window.localStorage?.getItem("pos_is_print_bridge_host") === "true";
          if (settings.kitchenPrintViaStation) {
            if (isBridgeHost) {
              expectPrintStationAck({
                tableId: modal.tableId,
                tableLabel: selectedTable.label,
                offlineDetail: translate("printStationOfflineDetail"),
              });
            }
          } else {
            void printKitchenOrder({
              tableLabel: selectedTable.label,
              orders: preparedOrders,
              menuItems,
            }).catch((printError) => {
              console.warn("[KitchenPrint] Failed:", printError);
              reportPrintFailed({
                tableLabel: selectedTable.label,
                detail: printError instanceof Error ? printError.message : String(printError),
                source: "direct",
              });
            });
          }
        }
      }

      const updatedTable = mapTableRow(data);
      setTables((prev) => prev.map((t) => (t.id === modal.tableId ? updatedTable : t)));
      // Close the order menu after Send (Save no print keeps it open).
      setModal(null);
      refreshAfterAction();
    } finally {
      actionLockRef.current = false;
      setIsSaving(false);
    }
  };

  const handleAppendCartNoPrint = async (orders: OrderItem[]) => {
    if (!modal || modal.type !== "new-order") return;
    if (actionLockRef.current) return;

    actionLockRef.current = true;
    setIsSaving(true);
    setActionError(null);

    try {
      const silentOrders = orders.map((item) =>
        finalizeBillOnlyOrder({
          ...item,
          skipPrint: true,
          hideOnKds: true,
        }),
      );

      const isAppend = modal.mode === "append";
      const { data, error } = isAppend
        ? await appendOrdersToTable(
            modal.tableId,
            silentOrders,
            staff?.id,
            staff?.name,
            selectedTable?.label,
          )
        : await occupyTable(
            modal.tableId,
            silentOrders,
            staff?.id,
            staff?.name,
            selectedTable?.label,
          );

      if (error || !data) {
        setActionError(error?.message ?? "Failed to save order.");
        return;
      }

      logAction(
        isAppend ? "save no print" : "save no print (new table)",
        `Table ${selectedTable?.label}`,
      );

      const updatedTable = mapTableRow(data);
      setTables((prev) => prev.map((t) => (t.id === modal.tableId ? updatedTable : t)));
      setModal({ type: "new-order", tableId: modal.tableId, mode: "append" });
      refreshAfterAction();
    } finally {
      actionLockRef.current = false;
      setIsSaving(false);
    }
  };

  const handleSaveOrders = async (
    orders: OrderItem[],
    tableId?: string,
    options?: { silent?: boolean; printOrders?: OrderItem[] },
  ) => {
    const targetTableId =
      tableId ?? (modal?.type === "new-order" ? modal.tableId : undefined);
    if (!targetTableId) return;
    setIsSaving(true);
    setActionError(null);
    const { data, error } = await updateTableOrders(targetTableId, orders, {
      staffId: staff?.id,
      staffName: staff?.name,
      tableLabel: selectedTable?.label,
      silent: options?.silent,
      printOrders: options?.printOrders,
    });
    setIsSaving(false);
    if (error) {
      setActionError(error.message);
      throw new Error(error.message);
    }
    if (orders.length === 0) {
      logAction("clear table", `Table ${selectedTable?.label}`);
    } else {
      logAction(
        options?.silent ? "save table order (no print)" : "send table order changes",
        `Table ${selectedTable?.label}`,
      );
    }
    if (data) {
      const updatedTable = mapTableRow(data);
      setTables((prev) => prev.map((t) => (t.id === targetTableId ? updatedTable : t)));
    }
    if (
      !options?.silent &&
      options?.printOrders &&
      options.printOrders.length > 0 &&
      shouldPrintKitchenOnSend(settings) &&
      selectedTable
    ) {
      const printable = options.printOrders.filter((o) => !isBillOnlyOrderLine(o) && !o.skipPrint);
      if (printable.length > 0) {
        const isBridgeHost = typeof window !== "undefined" && window.localStorage?.getItem("pos_is_print_bridge_host") === "true";
        if (settings.kitchenPrintViaStation) {
          if (isBridgeHost) {
            expectPrintStationAck({
              tableId: targetTableId,
              tableLabel: selectedTable.label,
              offlineDetail: translate("printStationOfflineDetail"),
            });
          }
        } else {
          void printKitchenOrder({
            tableLabel: selectedTable.label,
            orders: options.printOrders,
            menuItems,
          }).catch((printError) => {
            console.warn("[KitchenPrint] Failed:", printError);
            reportPrintFailed({
              tableLabel: selectedTable.label,
              detail: printError instanceof Error ? printError.message : String(printError),
              source: "direct",
            });
          });
        }
      }
    }
    refreshAfterAction();
  };

  const handleProceedToCheckout = (orders: OrderItem[], explicitTableId?: string) => {
    const tableId = explicitTableId ?? modal?.tableId ?? selectedTable?.id;
    if (!tableId || orders.length === 0) return;

    const table = tables.find((t) => t.id === tableId);
    if (!table || table.paymentStatus === "paid") return;

    const billOrders = orders.filter((order) => !isKitchenMessageOrder(order));
    if (billOrders.length === 0) return;

    setActionError(null);
    setModal({ type: "checkout", tableId, orders: billOrders });

    void updateTableOrders(tableId, orders, {
      staffId: staff?.id,
      staffName: staff?.name,
      tableLabel: table.label,
    }).then(({ data, error }) => {
      if (error) {
        setActionError(error.message);
        return;
      }
      if (data) {
        const updatedTable = mapTableRow(data);
        setTables((prev) => prev.map((t) => (t.id === tableId ? updatedTable : t)));
        if (updatedTable.orders) setModal(previous => previous?.type === "checkout" && previous.tableId === tableId
          ? { ...previous, orders: updatedTable.orders!.filter(item => !isKitchenMessageOrder(item)) } : previous);
      }
      refreshAfterAction();
    });
  };

  const handleForceCloseTable = async () => {
    if (!modal || modal.type !== "new-order") return;
    setIsSaving(true);
    setActionError(null);
    const tableId = modal.tableId;
    // Release applied vouchers so they remain usable (close ≠ redeem).
    const appliedSnapshot = [...appliedVouchers];
    for (const voucher of appliedSnapshot) {
      await removeVoucher(voucher.code);
    }
    const { data, error } = await forceCloseTable(tableId);
    setIsSaving(false);
    if (error) {
      setActionError(error.message);
      return;
    }
    logAction("close table", `Table ${selectedTable?.label}`);
    if (data) {
      const updatedTable = mapTableRow(data);
      setTables((prev) => prev.map((t) => (t.id === tableId ? updatedTable : t)));
    }
    setModal(null);
    refreshAfterAction();
  };

  const handleCheckout = async (payload: CheckoutSubmitPayload) => {
    if (!modal || modal.type !== "checkout" || !selectedTable) return false;
    setIsSaving(true);
    setActionError(null);
    // Capture guest information while the reservation is still checked in.
    const shouldPrint = payload.printReceipt ?? settings.autoPrintOnPayment;
    const receiptGuest = shouldPrint ? await fetchReceiptGuest({ tableId: modal.tableId }) : undefined;
    const remainingOrders = payload.remainingLines
      ? ordersFromLines(payload.remainingLines)
      : undefined;

    const { data, error } = await checkoutTable(
      modal.tableId,
      selectedTable.label,
      payload.paidOrders,
      staff?.id,
      staff?.name ?? "Staff",
      payload.payment,
      { remainingOrders, closeTable: payload.closeTable },
    );
    setIsSaving(false);
    if (error) {
      setActionError(error.message);
      return false;
    }
    logAction(
      "checkout",
      `Table ${selectedTable.label} · ${payload.payment.paymentMethod} · ${payload.payment.amountDueNow.toFixed(2)} Kč`,
    );

    if (
      payload.closeTable ||
      (payload.payment.voucherDiscountAmount ?? 0) > 0 ||
      appliedVouchers.length > 0
    ) {
      void redeemAppliedVouchers(modal.tableId, selectedTable.label);
    }

    if (shouldPrint) {
      void printReceipt({
        guest: receiptGuest,
        tableLabel: selectedTable.label,
        staffName: staff?.name,
        orders: payload.paidOrders,
        payment: payload.payment,
        menuItems,
      });
    }

    void sendCfdEvent("PAYMENT_SUCCESS", { tableNumber: selectedTable.label });

    const continuingSplit =
      !payload.closeTable &&
      (payload.payment.splitMode === "equal" ||
        (payload.payment.splitMode === "items" &&
          remainingOrders !== undefined &&
          remainingOrders.length > 0));

    if (continuingSplit) {
      const nextOrders =
        payload.payment.splitMode === "items" && remainingOrders
          ? remainingOrders
          : modal.orders;

      if (data) {
        const updatedTable = mapTableRow(data);
        setTables((prev) => prev.map((t) => (t.id === modal.tableId ? updatedTable : t)));
      } else if (remainingOrders !== undefined) {
        setTables((prev) =>
          prev.map((t) =>
            t.id === modal.tableId ? { ...t, orders: remainingOrders } : t,
          ),
        );
      }

      setModal({ type: "checkout", tableId: modal.tableId, orders: nextOrders });

      // Equal-split CFD is driven by CheckoutPanel (per-person share).
      // Item-split keeps existing orders until picker updates CFD.
      if (payload.payment.splitMode === "items") {
        // CheckoutPanel will broadcast once items are selected.
      }
      refreshAfterAction();
      return;
    }

    if (data) {
      const updatedTable = mapTableRow(data);
      setTables((prev) => prev.map((t) => (t.id === modal.tableId ? updatedTable : t)));
      // Paid tables stay visible until kitchen idle / auto-serve clears.
      setModal(null);
    } else if (payload.closeTable) {
      setTables((prev) =>
        prev.map((t) =>
          t.id === modal.tableId
            ? {
                ...t,
                status: "empty",
                occupiedAt: undefined,
                orders: undefined,
                paymentStatus: "unpaid",
                fulfillmentStatus: "in_progress",
              }
            : t,
        ),
      );
      setModal(null);
    } else if (remainingOrders !== undefined) {
      setTables((prev) =>
        prev.map((t) =>
          t.id === modal.tableId
            ? {
                ...t,
                orders: remainingOrders,
                status: remainingOrders.length === 0 ? "empty" : t.status,
                occupiedAt: remainingOrders.length === 0 ? undefined : t.occupiedAt,
              }
            : t,
        ),
      );
      setModal(
        remainingOrders.length === 0
          ? null
          : { type: "new-order", tableId: modal.tableId, mode: "append" },
      );
    } else {
      setModal({ type: "new-order", tableId: modal.tableId, mode: "append" });
    }

    refreshAfterAction();
  };

  const finishChangeTable = (fromId: string, toId: string, action: "transfer" | "merge") => {
    const fromLabel = tables.find((t) => t.id === fromId)?.label ?? fromId;
    const toLabel = tables.find((t) => t.id === toId)?.label ?? toId;
    logAction(action === "merge" ? "merge table" : "transfer table", `${fromLabel} → ${toLabel}`);

    if (modal?.type === "change-table" && modal.returnTo === "new-order-append") {
      setModal({ type: "new-order", tableId: toId, mode: "append" });
    } else {
      setModal(null);
    }
    refreshAfterAction();
  };

  const handleTransferTable = async (toId: string) => {
    if (!modal || modal.type !== "change-table") return;
    setIsSaving(true);
    setActionError(null);
    const fromId = modal.tableId;
    const { error } = await transferTable(fromId, toId);
    setIsSaving(false);
    if (error) {
      setActionError(error.message);
      return;
    }
    finishChangeTable(fromId, toId, "transfer");
  };

  const handleMergeTable = async (toId: string) => {
    if (!modal || modal.type !== "change-table") return;
    setIsSaving(true);
    setActionError(null);
    const fromId = modal.tableId;
    const { error } = await mergeTables([fromId], toId);
    setIsSaving(false);
    if (error) {
      setActionError(error.message);
      return;
    }
    finishChangeTable(fromId, toId, "merge");
  };

  const transferVersions = useRef(new Map<string, number>());
  useEffect(() => {
    if (isSaving) return;
    for (const table of tables) {
      const version = table.itemTransferVersion;
      if (version === undefined || version === transferVersions.current.get(table.id)) continue;
      transferVersions.current.set(table.id, version);
      if (version === 0 || !table.orders || modal?.type !== "checkout" || modal.tableId !== table.id) continue;
      // The atomic transfer updates the existing table cache after both item lists.
      // Refresh an open checkout from that snapshot, including its customer display totals.
      const orders = filterItemsForBoard(table.orders, "floor").filter(item => !isKitchenMessageOrder(item));
      if (!orders.length) {
        void sendCfdEvent("CANCEL_CHECKOUT", {});
        setModal({ type: "new-order", tableId: table.id, mode: "append" });
      } else {
        setModal({ ...modal, orders });
      }

    }
  }, [tables, isSaving, modal]);

  const floorItemsForTable = (tableId: string) =>
    filterItemsForBoard(
      orderItems.filter((item) => item.tableId === tableId),
      "floor",
    );

  /** Floor map gesture: drag an occupied table to the right to open its bill. */
  const quickCheckout = (tableId: string) => {
    const table = tables.find((row) => row.id === tableId);
    if (!table || table.status === "empty" || table.paymentStatus === "paid") return false;
    const orders = floorItemsForTable(tableId).filter((item) => {
      if (isKitchenMessageOrder(item)) return false;
      const kitchen = resolveKitchenStatus(item);
      return kitchen !== "archived" && !item.isCancelled && kitchen !== "cancelled";
    });
    if (orders.length === 0) return false;
    handleProceedToCheckout(orders, tableId);
    return true;
  };

  const platformPickTable = platformPickTableId ? tables.find((table) => table.id === platformPickTableId) : undefined;
  const guestPromptTable = guestPromptTableId ? tables.find((table) => table.id === guestPromptTableId) : undefined;
  const modals = (
    <>
      {guestPromptTable && (
        <GuestCountPrompt
          tableLabel={guestPromptTable.label}
          busy={guestSaving}
          onConfirm={(count) => void confirmGuestCount(count)}
          onClose={() => setGuestPromptTableId(null)}
        />
      )}
      {platformPickTable && (
        <DeliveryPlatformPicker
          tableLabel={platformPickTable.label}
          busy={platformSaving}
          onPick={(platform) => void pickDeliveryPlatform(platform)}
          onClose={() => setPlatformPickTableId(null)}
        />
      )}
      {transferTableId && modal?.type === "new-order" && modal.tableId === transferTableId && tables.find(table => table.id === transferTableId) && (
        <ItemTransferModal table={tables.find(table => table.id === transferTableId)!} tables={tables}
          revision={JSON.stringify(orderItems.filter(item => item.tableId === transferTableId).map(item => [item.id,item.quantity,item.price,item.notes,item.modifiers]))}
          onClose={() => setTransferTableId(null)} onChanged={refreshAfterAction} />
      )}

      {selectedTable && modal?.type === "change-table" && (
        <ChangeTableModal
          open
          table={selectedTable}
          allTables={tables}
          onClose={() => {
            if (modal.returnTo === "new-order-append") {
              setModal({ type: "new-order", tableId: selectedTable.id, mode: "append" });
            } else {
              setModal(null);
            }
          }}
          onTransfer={handleTransferTable}
          onMerge={handleMergeTable}
          isSaving={isSaving}
          error={actionError}
        />
      )}

      {selectedTable && modal?.type === "checkout" && (
        <PaymentModal
          open
          table={selectedTable}
          orders={modal.orders}
          menuItems={menuItems}
          onClose={() => setModal(null)}
          onBack={() => setModal({ type: "new-order", tableId: modal.tableId, mode: "append" })}
          onConfirm={handleCheckout}
          isSaving={isSaving}
          error={actionError}
          appliedVouchers={appliedVouchers}
          onRemoveVoucher={(code) => {
            void removeVoucher(code);
          }}
          applyVoucherCode={applyVoucherCode}
          onVoucherApplied={handleVoucherApplied}
        />
      )}

      {selectedTable && modal?.type === "new-order" && (
        <NewOrderModal
          open
          table={selectedTable}
          tableLabel={selectedTable.label}
          menuItems={menuItems}
          categories={categories}
          mode={modal.mode}
          existingOrders={floorItemsForTable(selectedTable.id)}
          activeOrderItems={orderItems}
          onClose={() => setModal(null)}
          onSendToKitchen={handleSendToKitchen}
          onAppendCartNoPrint={handleAppendCartNoPrint}
          onCheckout={handleProceedToCheckout}
          onCloseTable={handleForceCloseTable}
          onChangeTable={() => openChangeTable(selectedTable.id, "new-order-append")}
          onTransferItems={() => setTransferTableId(selectedTable.id)}
          onSaveExistingOrders={(orders, options) =>
            handleSaveOrders(orders, selectedTable.id, options)
          }
          onRefreshExistingOrders={refreshAfterAction}
          isSaving={isSaving}
          appliedVouchers={appliedVouchers}
          onRemoveVoucher={(code) => {
            void removeVoucher(code);
          }}
          applyVoucherCode={applyVoucherCode}
          onVoucherApplied={handleVoucherApplied}
        />
      )}

      {voucherAppliedFlash ? (
        <PosVoucherAppliedOverlay
          content={{
            amountCzk: Number(voucherAppliedFlash.denominationCzk) || 0,
            code: voucherAppliedFlash.code,
          }}
          title={translate("voucherAppliedFlashTitle")}
          onDone={() => setVoucherAppliedFlash(null)}
        />
      ) : null}
    </>
  );

  return {
    modal,
    actionError,
    setActionError,
    openChangeTable,
    openNewOrder,
    handleTableClick,
    quickCheckout,
    tableOrderModals: modals,
    isSaving,
    activeTableIdForVoucher,
    appliedVouchers,
    refreshAppliedVouchers,
    applyVoucherCode,
    removeVoucher,
  };
}
