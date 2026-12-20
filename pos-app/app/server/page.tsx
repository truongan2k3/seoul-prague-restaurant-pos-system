"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { QrCode } from "lucide-react";
import { subscribePosSoftRefresh } from "@/lib/pos-refresh";
import { useSessionHealth } from "@/hooks/use-session-health";
import { useApp } from "@/contexts/app-context";
import { useReceiptPrint } from "@/contexts/receipt-print-context";
import { useSettings } from "@/contexts/settings-context";
import { NewOrderModal } from "@/components/new-order-modal";
import { GuestCountPrompt } from "@/components/guest-count-prompt";
import { DeliveryPlatformPicker } from "@/components/delivery-platform-picker";
import { isDeliveryPlatformTable, labelForDeliveryPlatform, type DeliveryPlatform } from "@/lib/delivery-platform";
import { inferServiceChannel } from "@/lib/tax-summary";
import { PrintFailedListener } from "@/components/print-failed-listener";
import { LanguageSelector } from "@/components/language-selector";
import { GeneralKitchenMessageButton } from "@/components/general-kitchen-message-button";
import { POS_EGRESS } from "@/lib/egress-config";
import { filterItemsForBoard } from "@/lib/order-board";
import { applyOrderItemRealtimeEvent, applyTableRealtimeEvent } from "@/lib/realtime-pos-sync";
import { subscribeToPostgresRowChanges } from "@/lib/realtime-subscribe";
import type { MenuCategoryRecord, MenuItem, OrderItem, RestaurantTable } from "@/lib/types";
import {
  fetchActiveOrderItems,
  fetchCategories,
  fetchTableSummaries,
  loadMenuItemsResolved,
  mapCategoriesResponse,
  mapOrderItemRow,
  mapTablesResponse,
  subscribeToCategoryChanges,
  subscribeToMenuChanges,
  type SupabaseOrderItemRow,
  updateTableMetadata,
} from "@/src/lib/supabase-data";
import { shouldPrintKitchenOnSend, applyFulfillmentModeToNewOrders } from "@/lib/kitchen-fulfillment-mode";
import { reportPrintFailed } from "@/lib/print-failed-alert";
import { isKitchenMessageOrder } from "@/lib/kitchen-message-order";
import { isBillOnlyOrderLine } from "@/lib/menu-item-dispatch";
import { appendOrdersToTable, occupyTable, writeTableGuestCount } from "@/src/lib/table-actions";

type OrderModalState = {
  table: RestaurantTable;
  mode: "new" | "append";
} | null;

function ServerApp() {
  const { translate, staff, logAction, language, setLanguage } = useApp();
  const { settings } = useSettings();
  const { printKitchenOrder } = useReceiptPrint();
  const [tables, setTables] = useState<RestaurantTable[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [categories, setCategories] = useState<MenuCategoryRecord[]>([]);
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [orderModal, setOrderModal] = useState<OrderModalState>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [guestPromptTable, setGuestPromptTable] = useState<RestaurantTable | null>(null);
  const [guestSaving, setGuestSaving] = useState(false);
  const [platformPickTable, setPlatformPickTable] = useState<RestaurantTable | null>(null);
  const [platformSaving, setPlatformSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const actionLockRef = useRef(false);
  const realtimeOpts = { debounceMs: POS_EGRESS.REALTIME_DEBOUNCE_MS };

  const reloadTables = useCallback(async () => {
    const { data, error } = await fetchTableSummaries();
    if (!error) setTables(mapTablesResponse(data));
  }, []);

  const reloadMenu = useCallback(async () => {
    const { data, error } = await loadMenuItemsResolved();
    if (!error && data) setMenuItems(data);
  }, []);

  const reloadCategories = useCallback(async () => {
    const { data, error } = await fetchCategories();
    if (!error) setCategories(mapCategoriesResponse(data));
  }, []);

  const reloadOrderItems = useCallback(async () => {
    const { data, error } = await fetchActiveOrderItems();
    if (!error) {
      setOrderItems((data as SupabaseOrderItemRow[] | null)?.map(mapOrderItemRow) ?? []);
    }
  }, []);

  const reloadAll = useCallback(async () => {
    await Promise.all([reloadTables(), reloadMenu(), reloadCategories(), reloadOrderItems()]);
  }, [reloadTables, reloadMenu, reloadCategories, reloadOrderItems]);

  useEffect(() => {
    void reloadAll();
    const unsubs = [
      subscribeToPostgresRowChanges(
        "server-tables-row-sync",
        { event: "*", schema: "public", table: "tables" },
        (payload) => setTables((prev) => applyTableRealtimeEvent(prev, payload)),
      ),
      subscribeToPostgresRowChanges(
        "server-order-items-row-sync",
        { event: "*", schema: "public", table: "order_items" },
        (payload) => setOrderItems((prev) => applyOrderItemRealtimeEvent(prev, payload)),
      ),
      subscribeToMenuChanges(() => void reloadMenu(), realtimeOpts),
      subscribeToCategoryChanges(() => {
        void reloadCategories();
        void reloadMenu();
      }, realtimeOpts),
    ];
    return () => unsubs.forEach((u) => u());
  }, [reloadAll, reloadMenu, reloadCategories]);

  useSessionHealth({
    onRefresh: () => void reloadAll(),
    isBusy: () => orderModal != null || guestPromptTable != null || platformPickTable != null || isSaving,
  });

  useEffect(() => {
    return subscribePosSoftRefresh(() => void reloadAll());
  }, [reloadAll]);

  const floorItemsForTable = (tableId: string) =>
    filterItemsForBoard(
      orderItems.filter((item) => item.tableId === tableId),
      "floor",
    );

  const handleTableClick = (table: RestaurantTable) => {
    setActionError(null);
    if (table.status === "empty" && isDeliveryPlatformTable(table.label)) {
      setPlatformPickTable(table);
      return;
    }
    if (table.status === "empty" && inferServiceChannel(table.label) === "dine_in") {
      setGuestPromptTable(table);
      return;
    }
    setOrderModal({
      table,
      mode: table.status === "empty" ? "new" : "append",
    });
  };

  const confirmGuestCount = async (count: number) => {
    const table = guestPromptTable;
    if (!table) return;
    setGuestSaving(true);
    const { error } = await writeTableGuestCount(table.id, count);
    setGuestSaving(false);
    if (error) { setActionError(error.message); return; }
    const next = { ...table, guestCount: count };
    setTables((prev) => prev.map((row) => (row.id === table.id ? { ...row, guestCount: count } : row)));
    setGuestPromptTable(null);
    setOrderModal({ table: next, mode: "new" });
  };

  const pickDeliveryPlatform = async (platform: DeliveryPlatform) => {
    const table = platformPickTable;
    if (!table) return;
    const nextLabel = labelForDeliveryPlatform(table.label, platform);
    if (nextLabel !== table.label) {
      setPlatformSaving(true);
      const { error } = await updateTableMetadata(table.id, { label: nextLabel });
      setPlatformSaving(false);
      if (error) { setActionError(error.message); return; }
      setTables((prev) => prev.map((row) => (row.id === table.id ? { ...row, label: nextLabel } : row)));
      logAction("delivery platform", `${table.label} → ${nextLabel}`);
    }
    setPlatformPickTable(null);
    setOrderModal({ table: { ...table, label: nextLabel }, mode: "new" });
  };

  const handleSend = async (orders: OrderItem[]) => {
    if (!orderModal) return;
    if (actionLockRef.current) return;

    actionLockRef.current = true;
    setIsSaving(true);
    try {
      const prepared = applyFulfillmentModeToNewOrders(orders, settings.kitchenFulfillmentMode);
      const isAppend = orderModal.mode === "append";
      const { error } = isAppend
        ? await appendOrdersToTable(
            orderModal.table.id,
            prepared,
            staff?.id,
            staff?.name,
            orderModal.table.label,
          )
        : await occupyTable(
            orderModal.table.id,
            prepared,
            staff?.id,
            staff?.name,
            orderModal.table.label,
          );

      if (error) {
        console.error(error.message);
        throw new Error(error.message);
      }

      logAction(isAppend ? "server add items" : "server order", `Table ${orderModal.table.label}`);

      if (shouldPrintKitchenOnSend(settings)) {
        const printable = prepared.filter((o) => (!isBillOnlyOrderLine(o) && !o.skipPrint) || (settings.kitchenPrintViaStation && isKitchenMessageOrder(o)));
        if (printable.length > 0) {
          if (!settings.kitchenPrintViaStation) {
            void printKitchenOrder({
              tableLabel: orderModal.table.label,
              orders: prepared,
              menuItems,
            }).catch((printError) => {
              console.warn("[KitchenPrint] Failed:", printError);
              reportPrintFailed({
                tableLabel: orderModal.table.label,
                detail: printError instanceof Error ? printError.message : String(printError),
                source: "direct",
              });
            });
          }
        }
      }

      setOrderModal(null);
      void reloadTables();
      void reloadOrderItems();
    } finally {
      actionLockRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <div className="min-h-screen bg-zinc-100 dark:bg-zinc-950">
      <PrintFailedListener />
      <header className="flex items-start justify-between gap-3 border-b border-zinc-200 bg-white px-4 py-4 dark:border-zinc-800 dark:bg-zinc-900">
        <div className="min-w-0">
          <p className="text-xs uppercase tracking-widest text-zinc-500 dark:text-zinc-400">
            {translate("tabletServer")}
          </p>
          <p className="truncate font-semibold text-zinc-900 dark:text-zinc-100">{staff?.name}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <GeneralKitchenMessageButton />
          <Link href="/server/voucher" title={translate("voucherScanFab")} aria-label={translate("voucherScanFab")}
            className="inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-[#C9A88B]/45 bg-[#C9A88B]/10 px-3 text-sm font-semibold text-zinc-800 transition hover:bg-[#C9A88B]/20 dark:text-[#E8D5C4]">
            <QrCode className="h-5 w-5" aria-hidden /><span className="hidden sm:inline">{translate("voucherScanFab")}</span>
          </Link>
          <LanguageSelector
            variant="flag-menu"
            language={language}
            onLanguageChange={setLanguage}
          />
        </div>
      </header>
      {actionError && (
        <p className="mx-3 mt-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          {actionError}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3 p-3 sm:grid-cols-3 sm:gap-3 md:grid-cols-4 md:gap-4 lg:grid-cols-6">
        {tables.map((table) => (
          <button
            key={table.id}
            type="button"
            onClick={() => handleTableClick(table)}
            className={`rounded-xl border p-4 text-center transition-colors hover:shadow-md ${
              table.status === "empty"
                ? "border-zinc-200 bg-white dark:border-zinc-700 dark:bg-zinc-900"
                : table.status === "ready"
                  ? "border-emerald-300 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950/30"
                  : "border-orange-200 bg-orange-50 dark:border-orange-900 dark:bg-orange-950/30"
            }`}
          >
            <span className="text-2xl font-bold text-zinc-900 dark:text-zinc-100">{table.label}</span>
            <p className="mt-1 text-xs capitalize text-zinc-600 dark:text-zinc-400">
              {translate(table.status === "empty" ? "empty" : table.status)}
              {table.status !== "empty" && table.guestCount != null && table.guestCount > 0 && (
                <span className="normal-case"> · {table.guestCount} {translate("guestCountUnit")}</span>
              )}
            </p>
            {table.status !== "empty" && floorItemsForTable(table.id).length > 0 && (
              <p className="mt-1 text-[10px] text-zinc-500 dark:text-zinc-400">
                {floorItemsForTable(table.id).length} item(s)
              </p>
            )}
          </button>
        ))}
      </div>
      {guestPromptTable && (
        <GuestCountPrompt
          tableLabel={guestPromptTable.label}
          busy={guestSaving}
          onConfirm={(count) => void confirmGuestCount(count)}
          onClose={() => setGuestPromptTable(null)}
        />
      )}
      {platformPickTable && (
        <DeliveryPlatformPicker
          tableLabel={platformPickTable.label}
          busy={platformSaving}
          onPick={(platform) => void pickDeliveryPlatform(platform)}
          onClose={() => setPlatformPickTable(null)}
        />
      )}
      {orderModal && (
        <NewOrderModal
          open
          tableId={orderModal.table.id}
          tableLabel={orderModal.table.label}
          menuItems={menuItems.filter((m) => m.isAvailable)}
          categories={categories}
          mode={orderModal.mode}
          existingOrders={floorItemsForTable(orderModal.table.id)}
          activeOrderItems={orderItems}
          onClose={() => setOrderModal(null)}
          onSendToKitchen={handleSend}
          isSaving={isSaving}
        />
      )}
    </div>
  );
}

export default function ServerPage() {
  return <ServerApp />;
}
