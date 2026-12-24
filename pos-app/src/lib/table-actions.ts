import { commitReferralSaleAction } from "@/src/lib/referral-actions";
import { commitEetCheckoutAction } from "@/src/lib/eet/payment-actions";
import {
  buildEqualSplitShareAmounts,
  mergeCheckoutLines,
  type CheckoutPaymentRecord,
} from "@/lib/checkout-calculations";
import {
  isReadyForAutoServe,
  resolveKitchenStatus,
} from "@/lib/auto-serve";
import type { CancelActivityAction } from "@/lib/order-activity";
import { normalizeOrderItemStatus } from "@/lib/order-status";
import { derivePaymentStatusFromItems } from "@/lib/table-payment";
import type { OrderItem, OrderLogEntry, Station } from "@/lib/types";
import { resolveStaffActorLocal } from "@/lib/staff-actor-client";
import {
  normalizeReservationTableIds,
  reservationTableIdColumns,
} from "@/lib/reservation-tables";
import { completeReservationForTable, findActiveReservationForTable, mapReservationRow } from "@/src/lib/reservation-actions";
import {
  mapOrderItemRow,
  ORDER_ITEM_COLUMNS,
  TABLE_WITH_ORDERS_COLUMNS,
  type SupabaseOrderItemRow,
} from "@/src/lib/supabase-data";
import { supabase } from "@/src/lib/supabase";
import { inferServiceChannel } from "@/lib/tax-summary";
import { withoutStationTicketNumber } from "@/lib/station-ticket-number";

type ActivityItemRow = {
  id: string;
  name: string | null;
  kitchen_status: string | null;
  status: string | null;
  quantity: number | null;
  price: number | null;
  modifiers?: OrderItem["modifiers"] | null;
  is_printed_note?: boolean | null;
};

async function logCancelledOrderItems(input: {
  tableId: string;
  tableLabel?: string;
  staffId?: string;
  staffName: string;
  reason: string;
  action: CancelActivityAction;
  rows: ActivityItemRow[];
}) {
  // Table messages and printed notes are not billed: cancelling one is not an adjustment.
  const rows = input.rows.filter((row) => !row.modifiers?.kitchenMessage && !row.is_printed_note);
  if (rows.length === 0) return;

  const grouped = new Map<
    string,
    { itemName: string; quantity: number; previousStatus: string; orderItemId?: string }
  >();

  for (const row of rows) {
    const previousStatus = resolveKitchenStatus({
      status: row.status as OrderItem["status"] | undefined,
      kitchenStatus: row.kitchen_status as OrderItem["kitchenStatus"] | undefined,
    });
    const itemName = (row.name ?? "Item").trim() || "Item";
    const key = `${itemName}\0${previousStatus}\0${input.reason}`;
    const existing = grouped.get(key);
    const qty = Math.max(1, Number(row.quantity) || 1);
    if (existing) {
      existing.quantity += qty;
    } else {
      grouped.set(key, {
        itemName,
        quantity: qty,
        previousStatus,
        orderItemId: row.id,
      });
    }
  }

  const payload = [...grouped.values()].map((entry) => ({
    table_id: input.tableId,
    table_label: input.tableLabel ?? null,
    order_item_id: entry.orderItemId ?? null,
    item_name: entry.itemName,
    action: input.action,
    staff_id: input.staffId ?? null,
    staff_name: input.staffName,
    meta: {
      quantity: entry.quantity,
      reason: input.reason,
      previousStatus: entry.previousStatus,
    },
  }));

  const { error } = await supabase.from("table_activity_logs").insert(payload);
  if (error) {
    console.warn("[ActivityLog] Failed to insert cancel logs:", error.message);
  }
}

async function fetchTableCancelActivityLog(
  tableId: string,
  since?: string | null,
  includeTransfers = false,
): Promise<OrderLogEntry[]> {
  let query = supabase
    .from("table_activity_logs")
    .select("id, order_item_id, item_name, action, staff_name, meta, created_at")
    .eq("table_id", tableId)
    .in("action", ["cancel_item", "qty_reduced", "removed_from_order", ...(includeTransfers ? ["TRANSFER_ORDER_ITEM", "UNDO_ITEM_TRANSFER"] : [])])
    .order("created_at", { ascending: true });

  if (since) {
    query = query.gte("created_at", since);
  }

  const { data, error } = await query;
  if (error || !data) {
    if (error) console.warn("[ActivityLog] Failed to fetch:", error.message);
    return [];
  }

  return data.map((row) => ({
    id: row.id,
    orderId: row.order_item_id ?? "",
    itemName: row.item_name ?? undefined,
    action: row.action,
    staffName: row.staff_name ?? "Staff",
    meta: (row.meta as Record<string, unknown> | null) ?? undefined,
    createdAt: new Date(row.created_at),
  }));
}

async function clearTableActivityLogs(tableId: string) {
  const { error } = await supabase.from("table_activity_logs").delete().eq("table_id", tableId);
  if (error) {
    console.warn("[ActivityLog] Failed to clear:", error.message);
  }
}

/**
 * When an empty bill auto-clears the table, cancel logs would be wiped with
 * `clearTable`. Snapshot them into a $0 voided sale so History → Cancelled
 * Items still has a durable record (checkout already snapshots before clear).
 */
async function persistOpenCancelActivityToSale(tableId: string): Promise<void> {
  const { data: table } = await supabase
    .from("tables")
    .select("label, occupied_at")
    .eq("id", tableId)
    .maybeSingle();

  const seatedAt = (table?.occupied_at as string | null) ?? null;
  const activityLog = await fetchTableCancelActivityLog(tableId, seatedAt, true);
  if (activityLog.length === 0) return;

  const tableLabel = (table?.label as string | null) ?? "";
  const lastStaff = activityLog[activityLog.length - 1]?.staffName?.trim() || "Staff";
  const now = new Date().toISOString();

  const { error } = await supabase.from("sales").insert({
    table_id: tableId,
    table_label: tableLabel,
    staff_id: null,
    staff_name: lastStaff,
    subtotal: 0,
    discount_amount: 0,
    tip: 0,
    grand_total: 0,
    payment_method: "cash",
    items: [],
    activity_log: activityLog.map((entry) => ({
      id: entry.id,
      orderId: entry.orderId,
      itemName: entry.itemName,
      action: entry.action,
      staffName: entry.staffName,
      meta: entry.meta ?? {},
      createdAt: entry.createdAt.toISOString(),
    })),
    seated_at: seatedAt,
    closed_at: now,
    deleted_at: now,
    service_channel: inferServiceChannel(tableLabel),
  });

  if (error) {
    console.warn("[ActivityLog] Failed to persist cancel audit sale:", error.message);
  }
}

/** Clear table after optionally saving cancel history for empty-bill sessions. */
async function clearTablePreservingCancelHistory(tableId: string) {
  await persistOpenCancelActivityToSale(tableId);
  return clearTable(tableId);
}

function aggregateOrderItems(items: OrderItem[]): OrderItem[] {
  const merged: OrderItem[] = [];

  for (const item of items) {
    const match = merged.find(
      (entry) =>
        entry.name === item.name &&
        entry.notes === item.notes &&
        entry.notesTranslated === item.notesTranslated &&
        entry.isPrintedNote === item.isPrintedNote &&
        entry.skipPrint === item.skipPrint &&
        entry.hideOnKds === item.hideOnKds &&
        normalizeOrderItemStatus(entry.status) === normalizeOrderItemStatus(item.status) &&
        entry.price === item.price &&
        entry.station === item.station &&
        entry.menuItemId === item.menuItemId &&
        entry.kitchenStatus === item.kitchenStatus &&
        entry.taxGroup === item.taxGroup && entry.itemType === item.itemType &&
        JSON.stringify(withoutStationTicketNumber(entry.modifiers) ?? {}) === JSON.stringify(withoutStationTicketNumber(item.modifiers) ?? {}) &&
        JSON.stringify(entry.selectedAddons ?? []) === JSON.stringify(item.selectedAddons ?? []),
    );

    if (match) {
      match.quantity += item.quantity;
      if (item.id) {
        match.unitIds = [...(match.unitIds ?? (match.id ? [match.id] : [])), item.id];
      }
      if (
        item.createdAt &&
        (!match.createdAt || item.createdAt < match.createdAt)
      ) {
        match.createdAt = item.createdAt;
      }
    } else {
      merged.push({
        ...item,
        unitIds: item.unitIds?.length
          ? [...item.unitIds]
          : item.id
            ? [item.id]
            : undefined,
      });
    }
  }

  return merged;
}

/**
 * Expand an aggregated line into unit rows. Prefer `unitIds` so qty>1 lines
 * never look "removed" to updateTableOrders (which cancels missing ids).
 */
function expandOrderToUnits(order: OrderItem): OrderItem[] {
  const qty = Math.max(0, order.quantity || 0);
  if (qty === 0) return [];

  const normalized = normalizeOrderItemStatus(order.status);
  const extraUnitStatus: OrderItem["status"] =
    normalized === "served" || normalized === "ready" ? "preparing" : normalized;

  const ids =
    order.unitIds && order.unitIds.length > 0
      ? order.unitIds
      : order.id
        ? [order.id]
        : [];

  if (ids.length >= qty) {
    return ids.slice(0, qty).map((id) => ({
      ...order,
      quantity: 1,
      id,
      unitIds: undefined,
    }));
  }

  if (ids.length > 0) {
    const units: OrderItem[] = ids.map((id) => ({
      ...order,
      quantity: 1,
      id,
      unitIds: undefined,
    }));
    for (let index = ids.length; index < qty; index += 1) {
      units.push({
        ...order,
        quantity: 1,
        id: undefined,
        unitIds: undefined,
        createdAt: undefined,
        modifiers: order.modifiers ? { ...order.modifiers, itemTransfer: undefined, itemTransferRevision: undefined } : undefined,
        skipPrint: order.modifiers?.itemTransfer ? false : order.skipPrint,
        status: extraUnitStatus,
        kitchenStatus: kitchenStatusFromOrderStatus(extraUnitStatus),
        readyAt: undefined,
      });
    }
    return units;
  }

  // No existing ids — every unit is an insert. Never keep served/ready on these.
  return Array.from({ length: qty }, () => ({
    ...order,
    quantity: 1,
    id: undefined,
    unitIds: undefined,
    createdAt: undefined,
    status: extraUnitStatus,
    kitchenStatus: kitchenStatusFromOrderStatus(extraUnitStatus),
    readyAt: undefined,
  }));
}

function kitchenStatusFromOrderStatus(status: OrderItem["status"]): "pending" | "ready" | "served" {
  const normalized = normalizeOrderItemStatus(status);
  if (normalized === "ready") return "ready";
  if (normalized === "served") return "served";
  return "pending";
}

function orderItemRowUpdate(unit: OrderItem) {
  const status = normalizeOrderItemStatus(unit.status ?? "preparing");
  const kitchenStatus = unit.kitchenStatus ?? kitchenStatusFromOrderStatus(status);
  return {
    name: unit.name,
    price: unit.price,
    quantity: unit.quantity,
    notes: unit.notes ?? null,
    notes_translated: unit.notesTranslated ?? null,
    is_printed_note: unit.isPrintedNote ?? false,
    skip_print: unit.skipPrint ?? false,
    hide_on_kds: unit.hideOnKds ?? false,
    station: unit.station ?? "kitchen",
    status,
    kitchen_status: kitchenStatus,
    ready_at: unit.readyAt ?? null,
    selected_addons: unit.selectedAddons ?? [],
    menu_item_id: unit.menuItemId ?? null,
    modifiers: {...unit.modifiers,originalUnitPrice:unit.modifiers?.originalUnitPrice??unit.originalPrice??unit.price},
  };
}

function isBillableOrderItem(
  item: Pick<OrderItem, "kitchenStatus" | "status" | "isCancelled" | "modifiers">,
): boolean {
  if (item.modifiers?.paid || item.modifiers?.billSettled) return false;
  const kitchenStatus = resolveKitchenStatus(item);
  return kitchenStatus !== "cancelled" && kitchenStatus !== "archived" && !item.isCancelled;
}

/**
 * Paid status is tracked per item (modifiers.paid / billSettled). Flag every
 * still-billable unit on a table as paid, e.g. after a full checkout while the
 * kitchen is still cooking, so a later move or added item never re-bills them.
 */
async function markOpenRowsPaid(tableId: string): Promise<{ error: Error | null }> {
  const { data: rows, error } = await supabase
    .from("order_items")
    .select("id, status, kitchen_status, is_cancelled, modifiers")
    .eq("table_id", tableId);
  if (error) return { error };
  const now = new Date().toISOString();
  const open = (rows ?? []).filter((row) => isBillableOrderItem({
    status: row.status,
    kitchenStatus: row.kitchen_status ?? undefined,
    isCancelled: Boolean(row.is_cancelled),
    modifiers: row.modifiers ?? undefined,
  }));
  const results = await Promise.all(open.map((row) => supabase
    .from("order_items")
    .update({ modifiers: { ...(row.modifiers ?? {}), paid: true, billSettled: true }, updated_at: now })
    .eq("id", row.id)));
  return { error: results.find((result) => result.error)?.error ?? null };
}

/** Still cooking — cancelled / hide_on_kds must NOT block floor close. Ready = served. */
function isKitchenStillOpen(
  item: Pick<OrderItem, "kitchenStatus" | "status" | "isCancelled" | "hideOnKds">,
): boolean {
  if (item.isCancelled || item.hideOnKds) return false;
  const kitchenStatus = resolveKitchenStatus(item);
  return kitchenStatus === "pending";
}

/**
 * Floor map Preparing vs Ready should follow KDS/Bar-visible work only.
 * Silent / hide_on_kds lines (free banchan, paper-only, etc.) must not keep
 * the amber frame after staff mark the real tickets done.
 */
function affectsFloorPrepStatus(
  item: Pick<OrderItem, "kitchenStatus" | "status" | "isCancelled" | "hideOnKds">,
): boolean {
  if (item.hideOnKds) return false;
  if (item.isCancelled) return false;
  const kitchenStatus = resolveKitchenStatus(item);
  return kitchenStatus !== "cancelled" && kitchenStatus !== "archived";
}

function computeTableFloorStatus(
  items: Array<Pick<OrderItem, "kitchenStatus" | "status" | "isCancelled" | "hideOnKds">>,
): "waiting" | "ready" {
  const tracked = items.filter(affectsFloorPrepStatus);
  if (tracked.length === 0) return "ready";

  const hasOpenPrep = tracked.some((item) => {
    const status = normalizeOrderItemStatus(item.status);
    const kitchenStatus = resolveKitchenStatus(item);
    return status === "preparing" || status === "pending" || status === "held" || kitchenStatus === "pending";
  });
  if (hasOpenPrep) return "waiting";

  const allReadyOrServed = tracked.every((item) => {
    const status = normalizeOrderItemStatus(item.status);
    const kitchenStatus = resolveKitchenStatus(item);
    return (
      status === "ready" ||
      status === "served" ||
      kitchenStatus === "ready" ||
      kitchenStatus === "served"
    );
  });
  return allReadyOrServed ? "ready" : "waiting";
}

async function preserveEmptyTransferredVisit(tableId: string): Promise<boolean> {
  const { data: table, error } = await supabase.from("tables").select("*").eq("id", tableId).single();
  if (error) return true; // A failed read must never release a live table.
  if (Number(table.item_transfer_version ?? 0) <= 0 || table.status === "empty" || table.payment_status === "paid") return false;
  await supabase.from("tables").update({ orders: [] }).eq("id", tableId);
  return true;
}

async function syncTableOrdersFromDb(tableId: string) {
  const { data: rows, error } = await supabase
    .from("order_items")
    .select(ORDER_ITEM_COLUMNS)
    .eq("table_id", tableId)
    .order("created_at", { ascending: true });

  // Never treat a failed select as "empty table" — that would delete live
  // preparing tickets (incl. right after appendOrdersToTable).
  if (error) {
    console.warn("[syncTableOrdersFromDb] select failed:", error.message);
    return;
  }

  if (!rows?.length) {
    if (await preserveEmptyTransferredVisit(tableId)) return;
    const { data: table } = await supabase.from("tables").select("status").eq("id", tableId).single();
    if (table?.status === "empty") return;
    await clearTablePreservingCancelHistory(tableId);
    return;
  }

  const mapped = (rows as SupabaseOrderItemRow[]).map(mapOrderItemRow);
  const billable = mapped.filter(isBillableOrderItem);
  const kitchenOpen = mapped.some(isKitchenStillOpen);

  // All lines archived/served and nothing left for KDS — free the table.
  if (billable.length === 0 && !kitchenOpen) {
    if (await preserveEmptyTransferredVisit(tableId)) return;
    await clearTablePreservingCancelHistory(tableId);
    return;
  }

  const orders = aggregateOrderItems(billable);
  const paymentStatus = derivePaymentStatusFromItems(mapped);

  await supabase
    .from("tables")
    .update({
      orders,
      status: computeTableFloorStatus(mapped),
      ...(paymentStatus ? { payment_status: paymentStatus } : {}),
      ...(paymentStatus === "unpaid" ? { fulfillment_status: "in_progress" } : {}),
    })
    .eq("id", tableId);
}

async function insertOrderRows(
  tableId: string,
  orders: OrderItem[],
  staffId?: string,
  staffName?: string,
) {
  const actor = resolveStaffActorLocal({ staffId, staffName });
  const orderRows = buildOrderRows(tableId, orders, actor.staffId);
  if (orderRows.length === 0) return { error: null as Error | null };

  const { error } = await supabase.from("order_items").insert(orderRows);
  return { error };
}

function fetchTableWithOrders(tableId: string) {
  return supabase.from("tables").select(TABLE_WITH_ORDERS_COLUMNS).eq("id", tableId).single();
}

async function updateOrderItemsStatusBatch(itemIds: string[], status: OrderItem["status"], onlyPreparing = false) {
  if (itemIds.length === 0) return { error: null as Error | null };

  const normalized = normalizeOrderItemStatus(status);
  const kitchenStatus = kitchenStatusFromOrderStatus(normalized);
  const patch: Record<string, string | null> = {
    status: normalized,
    kitchen_status: kitchenStatus,
    updated_at: new Date().toISOString(),
  };

  if (kitchenStatus === "ready" || kitchenStatus === "served") {
    patch.ready_at = new Date().toISOString();
  } else if (kitchenStatus === "pending") {
    patch.ready_at = null;
  }

  const query = supabase.from("order_items").update(patch).in("id", itemIds);
  if (onlyPreparing) {
    const {data,error} = await query.not("is_cancelled","is",true)
      .or("kitchen_status.in.(pending,preparing),and(kitchen_status.is.null,status.in.(pending,preparing,held))")
      .select("id,ready_at");
    return {error,completedItems:(data??[]) as Array<{id:string;ready_at:string}>};
  }
  const {error} = await query;
  return {error};
}

function buildOrderRows(tableId: string, orders: OrderItem[], staffId?: string) {
  return orders.flatMap((item) => {
    const status = item.status ?? "preparing";
    return Array.from({ length: item.quantity }, () => ({
      table_id: tableId,
      menu_item_id: item.menuItemId ?? null,
      staff_id: staffId ?? null,
      name: item.name,
      price: item.price,
      quantity: 1,
      notes: item.notes ?? null,
      notes_translated: item.notesTranslated ?? null,
      is_printed_note: item.isPrintedNote ?? false,
      skip_print: item.skipPrint ?? false,
      hide_on_kds: item.hideOnKds ?? false,
      station: item.station ?? "kitchen",
      status,
      kitchen_status: item.kitchenStatus ?? "pending",
      ready_at: item.readyAt ?? null,
      selected_addons: item.selectedAddons ?? [],
      modifiers: {...item.modifiers,originalUnitPrice:item.modifiers?.originalUnitPrice??item.originalPrice??item.price},
    }));
  });
}

export async function occupyTable(
  tableId: string,
  orders: OrderItem[],
  staffId?: string,
  staffName?: string,
  tableLabel?: string,
) {
  const { error: tableError } = await supabase
    .from("tables")
    .update({
      status: "waiting",
      occupied_at: null, // Database trigger records the actual seating time.
      orders,
      payment_status: "unpaid",
      fulfillment_status: "in_progress",
    })
    .eq("id", tableId);

  if (tableError) return { data: null, error: tableError };

  const { error: itemsError } = await insertOrderRows(
    tableId,
    orders,
    staffId,
    staffName,
  );
  if (itemsError) return { data: null, error: itemsError };

  await syncTableOrdersFromDb(tableId);

  return fetchTableWithOrders(tableId);
}

export async function appendOrdersToTable(
  tableId: string,
  newOrders: OrderItem[],
  staffId?: string,
  staffName?: string,
  tableLabel?: string,
) {
  const { data: table, error: fetchError } = await supabase
    .from("tables")
    .select("id, label, payment_status")
    .eq("id", tableId)
    .single();

  if (fetchError) return { data: null, error: fetchError };
  if (!table) return { data: null, error: new Error("Table not found") };

  // Items already paid stay paid; only the new items go on the bill.
  if (table.payment_status === "paid") {
    const { error: paidError } = await markOpenRowsPaid(tableId);
    if (paidError) return { data: null, error: paidError };
  }

  const { error: itemsError } = await insertOrderRows(
    tableId,
    newOrders,
    staffId,
    staffName,
  );
  if (itemsError) return { data: null, error: itemsError };

  // Payment status is derived from the items in syncTableOrdersFromDb.
  await supabase
    .from("tables")
    .update({ fulfillment_status: "in_progress" })
    .eq("id", tableId);

  await syncTableOrdersFromDb(tableId);

  return fetchTableWithOrders(tableId);
}

export async function updateTableOrders(
  tableId: string,
  orders: OrderItem[],
  options?: {
    staffId?: string;
    staffName?: string;
    tableLabel?: string;
    silent?: boolean;
    printOrders?: OrderItem[];
    /**
     * When false, removed lines are archived for payment settle / system moves
     * and do NOT write cancel activity logs (History warning badge).
     * Default true for real staff cart edits.
     */
    logCancels?: boolean;
  },
) {
  const activeOrders = orders.filter((item) => item.quantity > 0);
  const logCancels = options?.logCancels !== false;

  const { data: existingRows, error: fetchItemsError } = await supabase
    .from("order_items")
    .select(ORDER_ITEM_COLUMNS)
    .eq("table_id", tableId)
    .order("created_at", { ascending: true });

  if (fetchItemsError) return { data: null, error: fetchItemsError };

  const availableRows = new Map((existingRows ?? []).map(row => [row.id, row]));
  if (activeOrders.some(item => (item.unitIds?.length ? item.unitIds : item.id ? [item.id] : []).some(id => {
    const row = availableRows.get(id);
    return !row || row.modifiers?.itemTransferRevision !== item.modifiers?.itemTransferRevision
      || row.modifiers?.itemTransfer?.transferId !== item.modifiers?.itemTransfer?.transferId;
  }))) {
    return { data: null, error: new Error("Items moved or changed. Reopen the table before saving or checking out.") };
  }

  if (activeOrders.length === 0) {
    const openIds = (existingRows ?? [])
      .filter((row) => {
        if (row.modifiers?.paid || row.modifiers?.billSettled) return false;
        const status = resolveKitchenStatus({
          status: row.status,
          kitchenStatus: row.kitchen_status ?? undefined,
          isCancelled: Boolean(row.is_cancelled),
        });
        return status !== "archived" && status !== "cancelled" && !row.is_cancelled;
      })
      .map((row) => row.id);

    if (openIds.length > 0) {
      const cancelRows = (existingRows ?? []).filter((row) => openIds.includes(row.id));
      const cancelledAt = new Date().toISOString();
      if (logCancels) {
        const { error: cancelError } = await supabase
          .from("order_items")
          .update({
            is_cancelled: true,
            cancel_reason: "Removed from order",
            cancelled_at: cancelledAt,
            kitchen_status: "cancelled",
            updated_at: cancelledAt,
          })
          .in("id", openIds).eq("table_id", tableId);
        if (cancelError) return { data: null, error: cancelError };

        const staff = resolveStaffActorLocal({
          staffId: options?.staffId,
          staffName: options?.staffName,
        });
        await logCancelledOrderItems({
          tableId,
          tableLabel: options?.tableLabel,
          staffId: staff.staffId,
          staffName: staff.staffName,
          reason: "Removed from order",
          action: "removed_from_order",
          rows: cancelRows.map((row) => ({
            id: row.id,
            name: row.name,
            kitchen_status: row.kitchen_status,
            status: row.status,
            quantity: row.quantity,
            price: row.price,
            modifiers: row.modifiers,
            is_printed_note: row.is_printed_note,
          })),
        });
      } else {
        // Payment settle / system clear — keep cooking tickets on KDS, archive only non-cooking items.
        const rows = cancelRows ?? [];
        const rowsToKeepInKitchen = rows.filter((row) => {
          if (row.hide_on_kds) return false;
          const kitchenStatus = resolveKitchenStatus({
            status: row.status,
            kitchenStatus: row.kitchen_status ?? undefined,
          });
          return kitchenStatus === "pending";
        });
        const keepIds = new Set(rowsToKeepInKitchen.map((r) => r.id));
        const archiveIds = openIds.filter((id) => !keepIds.has(id));

        if (archiveIds.length > 0) {
          const { error: archiveError } = await supabase
            .from("order_items")
            .update({
              kitchen_status: "archived",
              updated_at: cancelledAt,
            })
            .in("id", archiveIds).eq("table_id", tableId);
          if (archiveError) return { data: null, error: archiveError };
        }

        if (rowsToKeepInKitchen.length > 0) {
          for (const row of rowsToKeepInKitchen) {
            const { error: keepError } = await supabase
              .from("order_items")
              .update({
                modifiers: { ...(row.modifiers ?? {}), paid: true, billSettled: true },
                updated_at: cancelledAt,
              })
              .eq("id", row.id);
            if (keepError) return { data: null, error: keepError };
          }
        }
      }
    }

    await syncTableOrdersFromDb(tableId);
    return fetchTableWithOrders(tableId);
  }

  const desiredUnits = activeOrders.flatMap((order) => {
    const ids = order.unitIds?.length ? order.unitIds : order.id ? [order.id] : [];
    if (!ids.some(id => Number(availableRows.get(id)?.quantity ?? 0) > 1)) return expandOrderToUnits(order);
    // Legacy multi-quantity rows and transfer fragments retain their physical identity.
    // Merely opening checkout must not split them into fresh, printable kitchen rows.
    let remaining = order.quantity;
    const retained: OrderItem[] = [];
    for (const id of ids) {
      const row = availableRows.get(id);
      if (!row || remaining <= 0) continue;
      const quantity = Math.min(remaining, Number(row.quantity));
      retained.push({ ...order, id, unitIds: undefined, quantity,
        status: normalizeOrderItemStatus(row.status), kitchenStatus: row.kitchen_status as OrderItem["kitchenStatus"],
        readyAt: row.ready_at ?? undefined, createdAt: row.created_at,
      });
      remaining -= quantity;
    }
    if (remaining > 0) retained.push(...expandOrderToUnits({ ...order, id: undefined, unitIds: undefined, quantity: remaining,
      modifiers: order.modifiers ? { ...order.modifiers, itemTransfer: undefined, itemTransferRevision: undefined } : undefined,
      skipPrint: order.modifiers?.itemTransfer ? false : order.skipPrint,
    }));
    return retained;
  });
  // Only compare against open (non-archived / non-cancelled) rows. Archived
  // history rows must never enter the cancel set.
  const existingOpenIds = new Set(
    (existingRows ?? [])
      .filter((row) => {
        if (row.modifiers?.paid || row.modifiers?.billSettled) return false;
        const status = resolveKitchenStatus({
          status: row.status,
          kitchenStatus: row.kitchen_status ?? undefined,
          isCancelled: Boolean(row.is_cancelled),
        });
        return status !== "archived" && status !== "cancelled" && !row.is_cancelled;
      })
      .map((row) => row.id),
  );
  const desiredIds = new Set(
    desiredUnits.map((unit) => unit.id).filter((id): id is string => Boolean(id)),
  );

  // Soft-delete / archive lines removed from the cart.
  const idsToCancel = [...existingOpenIds].filter((id) => !desiredIds.has(id));
  if (idsToCancel.length > 0) {
    const { data: cancelRows } = await supabase
      .from("order_items")
      .select("id, name, kitchen_status, status, quantity, price, hide_on_kds, modifiers, is_printed_note")
      .in("id", idsToCancel)
      .eq("is_cancelled", false)
      .neq("kitchen_status", "archived");

    const cancelledAt = new Date().toISOString();
    if (logCancels) {
      const { error: cancelError } = await supabase
        .from("order_items")
        .update({
          is_cancelled: true,
          cancel_reason: "Removed from order",
          cancelled_at: cancelledAt,
          kitchen_status: "cancelled",
          updated_at: cancelledAt,
        })
        .in("id", idsToCancel)
        .eq("is_cancelled", false)
        .neq("kitchen_status", "archived");
      if (cancelError) return { data: null, error: cancelError };

      const staff = resolveStaffActorLocal({
        staffId: options?.staffId,
        staffName: options?.staffName,
      });
      await logCancelledOrderItems({
        tableId,
        tableLabel: options?.tableLabel,
        staffId: staff.staffId,
        staffName: staff.staffName,
        reason: "Removed from order",
        action: "qty_reduced",
        rows: (cancelRows ?? []) as ActivityItemRow[],
      });
    } else {
      // Payment settle / partial split bill settlement:
      // Keep items still cooking on KDS; archive items already served or not on KDS.
      const rows = cancelRows ?? [];
      const rowsToKeepInKitchen = rows.filter((row) => {
        if (row.hide_on_kds) return false;
        const kitchenStatus = resolveKitchenStatus({
          status: row.status,
          kitchenStatus: row.kitchen_status ?? undefined,
        });
        return kitchenStatus === "pending";
      });
      const keepIds = new Set(rowsToKeepInKitchen.map((r) => r.id));
      const archiveIds = idsToCancel.filter((id) => !keepIds.has(id));

      if (archiveIds.length > 0) {
        const { error: archiveError } = await supabase
          .from("order_items")
          .update({
            kitchen_status: "archived",
            updated_at: cancelledAt,
          })
          .in("id", archiveIds)
          .eq("is_cancelled", false)
          .neq("kitchen_status", "archived");
        if (archiveError) return { data: null, error: archiveError };
      }

      if (rowsToKeepInKitchen.length > 0) {
        for (const row of rowsToKeepInKitchen) {
          const { error: keepError } = await supabase
            .from("order_items")
            .update({
              modifiers: { ...(row.modifiers ?? {}), paid: true, billSettled: true },
              updated_at: cancelledAt,
            })
            .eq("id", row.id);
          if (keepError) return { data: null, error: keepError };
        }
      }
    }
  }

  // Checkout expands legacy quantity rows into individual portions. Recombine
  // portions sharing a DB row before writing, or parallel updates overwrite
  // that row with quantity 1 and silently drop the other unpaid portions.
  const unitsToUpdate = mergeCheckoutLines(desiredUnits.filter((unit) => unit.id));
  if (unitsToUpdate.length > 0) {
    const updateResults = await Promise.all(
      unitsToUpdate.map((unit) =>
        supabase.from("order_items").update(orderItemRowUpdate(unit)).eq("id", unit.id!).eq("table_id", tableId),
      ),
    );
    const updateError = updateResults.find((result) => result.error)?.error;
    if (updateError) return { data: null, error: updateError };
  }

  const newUnits = desiredUnits.filter((unit) => !unit.id);
  if (newUnits.length > 0) {
    const { error: itemsError } = await insertOrderRows(
      tableId,
      newUnits,
      options?.staffId,
      options?.staffName,
    );
    if (itemsError) return { data: null, error: itemsError };
  }

  await syncTableOrdersFromDb(tableId);

  return fetchTableWithOrders(tableId);
}

export async function clearTable(tableId: string) {
  // Soft-archive cancel alerts first so KDS can drop them; then wipe the table.
  await supabase
    .from("order_items")
    .update({ kitchen_status: "archived", updated_at: new Date().toISOString() })
    .eq("table_id", tableId)
    .eq("kitchen_status", "cancelled");

  await supabase.from("order_items").delete().eq("table_id", tableId);
  await clearTableActivityLogs(tableId);
  await writeTableGuestCount(tableId, null);

  return supabase
    .from("tables")
    .update({
      status: "empty",
      occupied_at: null,
      orders: null,
      payment_status: "unpaid",
      fulfillment_status: "in_progress",
    })
    .eq("id", tableId)
    .select("*")
    .single();
}

/** Staff force-close when bill is empty/paid and kitchen is idle (or stuck). */
export async function forceCloseTable(tableId: string) {
  return clearTablePreservingCancelHistory(tableId);
}

/**
 * After full payment: keep kitchen tickets on KDS/Bar while still cooking.
 * Once kitchen marks everything done (ready = served), clear the floor card.
 */
async function settlePaidTable(tableId: string) {
  const { data: items } = await supabase
    .from("order_items")
    .select("status, kitchen_status, hide_on_kds")
    .eq("table_id", tableId);

  const hasOpenKitchen = (items ?? []).some((item) => {
    if (item.hide_on_kds || item.kitchen_status === "cancelled") return false;
    const kitchenStatus = resolveKitchenStatus({
      status: item.status,
      kitchenStatus: item.kitchen_status ?? undefined,
    });
    return kitchenStatus === "pending";
  });

  if (hasOpenKitchen) {
    // Flag each item as paid so moving the table or adding items keeps them paid.
    await markOpenRowsPaid(tableId);
    return supabase
      .from("tables")
      .update({
        payment_status: "paid",
        fulfillment_status: "in_progress",
      })
      .eq("id", tableId)
      .select(TABLE_WITH_ORDERS_COLUMNS)
      .single();
  }

  await supabase
    .from("tables")
    .update({
      payment_status: "paid",
      fulfillment_status: "completed",
    })
    .eq("id", tableId);

  return clearTable(tableId);
}

/** Guests at a table opened without a check-in. Tolerates a missing column
 * (SQL patch not run yet) so floor actions never fail because of it. */
export async function writeTableGuestCount(tableId: string, count: number | null) {
  const value = count && count > 0 ? Math.min(99, Math.round(count)) : null;
  const { error } = await supabase.from("tables").update({ guest_count: value }).eq("id", tableId);
  return { error: error && !/guest_count/i.test(error.message) ? error : null, saved: !error };
}

async function readTableGuestCount(tableId: string): Promise<number | null> {
  const { data, error } = await supabase.from("tables").select("guest_count").eq("id", tableId).maybeSingle();
  if (error) return null;
  const value = Number((data as { guest_count?: number | null } | null)?.guest_count);
  return Number.isFinite(value) && value > 0 ? value : null;
}

async function fetchCheckoutVisit(tableId: string) {
  const result = await supabase.from("tables").select("occupied_at,item_transfer_version").eq("id", tableId).maybeSingle();
  if (result.error && /item_transfer_version/i.test(result.error.message) && /column|schema cache/i.test(result.error.message)) {
    const legacy = await supabase.from("tables").select("occupied_at").eq("id", tableId).maybeSingle();
    return { data: legacy.data ? { ...legacy.data, item_transfer_version: undefined } : null, error: legacy.error };
  }
  return { data: result.data as { occupied_at: string | null; item_transfer_version?: number } | null, error: result.error };
}

export async function checkoutTable(
  tableId: string,
  tableLabel: string,
  orders: OrderItem[],
  staffId: string | undefined,
  staffName: string,
  payment: CheckoutPaymentRecord,
  options?: {
    remainingOrders?: OrderItem[];
    closeTable?: boolean;
  },
) {
  const staff = resolveStaffActorLocal({ staffId, staffName });
  const shareAmounts =
    payment.splitMode === "equal" && payment.splitCount > 1
      ? buildEqualSplitShareAmounts({
          subtotal: payment.subtotal,
          discountAmount: payment.discountAmount,
          tip: payment.tip,
          amountDueNow: payment.amountDueNow,
          grandTotal: payment.grandTotal,
          splitCount: payment.splitCount,
        })
      : {
          subtotal: Number(payment.subtotal.toFixed(2)),
          discountAmount: Number(payment.discountAmount.toFixed(2)),
          tip: Number(payment.tip.toFixed(2)),
          amountDueNow: Number(payment.amountDueNow.toFixed(2)),
          grandTotal: Number(payment.grandTotal.toFixed(2)),
        };

  const [{ data: activeReservationRow, error: reservationError }, { data: tableRow, error: tableError }, tableGuestCount] = await Promise.all([
    findActiveReservationForTable(tableId),
    fetchCheckoutVisit(tableId),
    readTableGuestCount(tableId),
  ]);
  if (reservationError || tableError) return { data: null, error: reservationError ?? tableError };
  const activeReservation = activeReservationRow ? mapReservationRow(activeReservationRow) : null;

  let seatedAt = tableRow?.occupied_at ?? null;
  if (!seatedAt) {
    const { data: earliestItem } = await supabase
      .from("order_items")
      .select("created_at")
      .eq("table_id", tableId)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    seatedAt = earliestItem?.created_at ?? activeReservation?.checkedInAt?.toISOString() ?? null;
  }

  const activityLog = await fetchTableCancelActivityLog(tableId, seatedAt);

  const salePayload = {
    ...(tableRow?.item_transfer_version !== undefined ? { item_transfer_closes_bill: options?.closeTable !== false } : {}),
    table_id: tableId,
    table_label: tableLabel,
    staff_id: staff.staffId ?? null,
    staff_name: staff.staffName,
    subtotal: shareAmounts.subtotal,
    discount_amount: shareAmounts.discountAmount,
    discount_type: payment.discountValue > 0 ? payment.discountType : null,
    discount_value: payment.discountValue,
    tip: shareAmounts.tip,
    tip_payment_method: payment.tipPaymentMethod ?? payment.paymentMethod,
    grand_total: shareAmounts.grandTotal,
    payment_method: payment.paymentMethod,
    amount_given: payment.amountGiven ?? null,
    change_due: payment.changeDue ?? null,
    card_auth_code: payment.cardAuthCode ?? null,
    card_last4: payment.cardLast4 ?? null,
    card_brand: payment.cardBrand ?? null,
    split_mode: payment.splitMode,
    split_count: payment.splitCount,
    voucher_discount_amount: Number(payment.voucherDiscountAmount ?? 0),
    voucher_codes: payment.voucherCodes?.length ? payment.voucherCodes : [],
    items: orders,
    activity_log: activityLog.map((entry) => ({
      id: entry.id,
      orderId: entry.orderId,
      itemName: entry.itemName,
      action: entry.action,
      staffName: entry.staffName,
      meta: entry.meta ?? {},
      createdAt: entry.createdAt.toISOString(),
    })),
    reservation_id: activeReservation?.id ?? null,
    guest_name: activeReservation?.guestName ?? null,
    guest_phone: activeReservation?.guestPhone ?? null,
    party_size: activeReservation?.actualPartySize ?? activeReservation?.partySize ?? tableGuestCount ?? null,
    visit_source: activeReservation?.source ?? null,
    service_channel: inferServiceChannel(tableLabel),
    seated_at: seatedAt,
  };
  const referred = Boolean(payment.referral || activeReservation?.referralCodeId);
  const eetResult = await commitEetCheckoutAction(
    {...salePayload, ...(referred ? {referral_equal_scope:payment.referralEqualScope} : {})},
    payment.referral, payment.eetIntent, options ?? {},
  );
  if (eetResult.handled) {
    return { data: eetResult.data, error: eetResult.error ? new Error(eetResult.error) : null };
  }
  const saleResult = referred
    ? await commitReferralSaleAction({...salePayload,referral_equal_scope:payment.referralEqualScope},payment.referral)
    : await supabase.from("sales").insert(salePayload);
  const saleError = typeof saleResult.error === "string" ? new Error(saleResult.error) : saleResult.error;

  if (saleError) return { data: null, error: saleError };
  if ("skipSettlement" in saleResult && saleResult.skipSettlement) return {data:null,error:null};

  return settleConfirmedCheckout(tableId, activeReservation?.id, options);
}

/** Shared existing settlement only: called after a confirmed sale, including durable recovery. */
export async function settleConfirmedCheckout(
  tableId: string,
  reservationId?: string,
  options?: { remainingOrders?: OrderItem[]; closeTable?: boolean },
) {

  if (options?.closeTable !== false) {
    await completeReservationForTable(tableId, reservationId);
  }

  // Partial item-split: unpaid lines remain on the bill (no cancel-log / KDS alert).
  if (options?.remainingOrders !== undefined) {
    if (options.remainingOrders.length === 0) {
      return settlePaidTable(tableId);
    }
    return updateTableOrders(tableId, options.remainingOrders, { logCancels: false });
  }

  // Equal-split installment — leave table open without marking fully paid.
  if (options?.closeTable === false) {
    return { data: null, error: null };
  }

  // Full checkout — keep KDS tickets if kitchen still in progress.
  return settlePaidTable(tableId);
}

/**
 * When staff moves/merges a floor table, keep checked-in guest data with the party:
 * reservation primary/secondary/tertiary table links, applied vouchers, and activity logs.
 */
async function reassignCheckedInGuestData(fromTableId: string, toTableId: string) {
  if (!fromTableId || !toTableId || fromTableId === toTableId) return;

  const now = new Date().toISOString();

  const { data: linked, error: linksError } = await supabase
    .from("reservations")
    .select("id, table_id, secondary_table_id, tertiary_table_id")
    .eq("status", "checked_in")
    .or(
      `table_id.eq.${fromTableId},secondary_table_id.eq.${fromTableId},tertiary_table_id.eq.${fromTableId}`,
    );
  if (linksError) return { error: linksError };

  for (const row of linked ?? []) {
    const cols = reservationTableIdColumns(
      normalizeReservationTableIds([
        row.table_id === fromTableId ? toTableId : row.table_id,
        row.secondary_table_id === fromTableId ? toTableId : row.secondary_table_id,
        row.tertiary_table_id === fromTableId ? toTableId : row.tertiary_table_id,
      ]),
    );

    const { error: reservationError } = await supabase
      .from("reservations")
      .update({
        table_id: cols.tableId,
        secondary_table_id: cols.secondaryTableId,
        tertiary_table_id: cols.tertiaryTableId,
        updated_at: now,
      })
      .eq("id", row.id);
    if (reservationError) return { error: reservationError };
  }

  await supabase
    .from("voucher_codes")
    .update({ applied_table_id: toTableId, updated_at: now })
    .eq("applied_table_id", fromTableId)
    .eq("status", "applied");

  await supabase
    .from("table_activity_logs")
    .update({ table_id: toTableId })
    .eq("table_id", fromTableId);
  return { error: null };
}

export async function transferTable(fromId: string, toId: string) {
  const { data: fromTable, error: fetchError } = await supabase
    .from("tables")
    .select("*")
    .eq("id", fromId)
    .single();
  if (fetchError) return { error: fetchError };
  if (!fromTable) return { error: new Error("Source table not found") };

  if (fromTable.payment_status === "paid") {
    const { error: paidError } = await markOpenRowsPaid(fromId);
    if (paidError) return { error: paidError };
  }

  const guestMove = await reassignCheckedInGuestData(fromId, toId);
  if (guestMove?.error) return { error: guestMove.error };
  await supabase.from("order_items").update({ table_id: toId }).eq("table_id", fromId);

  const { error: updateError } = await supabase
    .from("tables")
    .update({
      status: fromTable.status,
      occupied_at: fromTable.occupied_at,
      orders: fromTable.orders,
      // Paid / kitchen progress moves with the party.
      payment_status: fromTable.payment_status ?? "unpaid",
      fulfillment_status: fromTable.fulfillment_status ?? "in_progress",
    })
    .eq("id", toId);

  if (updateError) return { error: updateError };
  const movedGuests = Number((fromTable as { guest_count?: number | null }).guest_count) || null;
  if (movedGuests) await writeTableGuestCount(toId, movedGuests);

  const cleared = await clearTable(fromId);
  await syncTableOrdersFromDb(toId);
  return cleared;
}

export async function mergeTables(sourceIds: string[], targetId: string) {
  const { data: mergeTarget } = await supabase.from("tables").select("payment_status").eq("id", targetId).single();
  if (mergeTarget?.payment_status === "paid") await markOpenRowsPaid(targetId);
  for (const sourceId of sourceIds) {
    if (sourceId === targetId) continue;
    const { data: source } = await supabase.from("tables").select("*").eq("id", sourceId).single();
    if (!source) continue;

    const sourceOrders = Array.isArray(source.orders) ? source.orders : [];
    const hasOrders = sourceOrders.length > 0;
    const sourceOccupied = source.status !== "empty";

    // Always move linked reservation / voucher / activity onto the surviving table,
    // even when the source has no items yet (common for dual-table large parties).
    const guestMove = await reassignCheckedInGuestData(sourceId, targetId);
    if (guestMove?.error) return { error: guestMove.error };

    if (!hasOrders && !sourceOccupied) continue;
    if (source.payment_status === "paid") await markOpenRowsPaid(sourceId);

    if (hasOrders || sourceOccupied) {
      const { data: target } = await supabase.from("tables").select("*").eq("id", targetId).single();
      const mergedOrders = [...(target?.orders ?? []), ...sourceOrders];

      if (hasOrders) await supabase.from("order_items").update({ table_id: targetId }).eq("table_id", sourceId);
      await supabase
        .from("tables")
        .update({
          status: "waiting",
          orders: mergedOrders,
          occupied_at: target?.occupied_at ?? source.occupied_at,
        })
        .eq("id", targetId);
      const guests = (Number((target as { guest_count?: number | null } | null)?.guest_count) || 0)
        + (Number((source as { guest_count?: number | null }).guest_count) || 0);
      if (guests > 0) await writeTableGuestCount(targetId, guests);
    }

    await clearTable(sourceId);
  }
  // Rebuild JSON from live unit rows so IDs stay consistent (avoids false cancel logs later).
  await syncTableOrdersFromDb(targetId);
  return { error: null as Error | null };
}

export async function updateOrderItemStatus(
  itemId: string,
  status: OrderItem["status"],
  staffName: string,
) {
  const normalized = normalizeOrderItemStatus(status);
  const kitchenStatus = kitchenStatusFromOrderStatus(normalized);
  const patch: Record<string, string | null> = {
    status: normalized,
    kitchen_status: kitchenStatus,
    updated_at: new Date().toISOString(),
  };

  if (kitchenStatus === "ready" || kitchenStatus === "served") {
    patch.ready_at = new Date().toISOString();
  } else if (kitchenStatus === "pending") {
    patch.ready_at = null;
  }

  const { error } = await supabase.from("order_items").update(patch).eq("id", itemId);

  if (error) return { error };

  return { error: null };
}

export async function markTableReadyIfAllDone(tableId: string) {
  const { data: items } = await supabase
    .from("order_items")
    .select("status, kitchen_status, hide_on_kds, is_cancelled")
    .eq("table_id", tableId);

  if (!items?.length) return;

  const mapped = items.map((item) => ({
    status: item.status,
    kitchenStatus: item.kitchen_status ?? undefined,
    hideOnKds: item.hide_on_kds ?? false,
    isCancelled: Boolean(item.is_cancelled) || item.kitchen_status === "cancelled",
  }));

  await supabase
    .from("tables")
    .update({ status: computeTableFloorStatus(mapped) })
    .eq("id", tableId);
}

/** Auto-fire any legacy pending rows to preparing (KDS workflow). */
export async function autoFirePendingItems(staffName: string, station?: OrderItem["station"]) {
  let query = supabase.from("order_items").select("id").eq("status", "pending");
  if (station) query = query.eq("station", station);

  const { data } = await query;
  if (!data?.length) return;

  for (const row of data) {
    await updateOrderItemStatus(row.id, "preparing", staffName);
  }
}

/** Kitchen/Bar "done" — mark served immediately (ready = auto-serve). */
export async function markItemsReady(
  itemIds: string[],
  staffName: string,
  tableId?: string,
  options?: {onlyPreparing?:boolean;tableIds?:string[]},
) {
  return markItemsServed(itemIds, staffName, tableId, options);
}

export async function markItemsPreparing(
  itemIds: string[],
  staffName: string,
  tableId?: string,
) {
  const { error } = await updateOrderItemsStatusBatch(itemIds, "preparing");
  if (error) return { error };

  if (tableId) {
    await syncTableOrdersFromDb(tableId);
    await markTableReadyIfAllDone(tableId);
  }

  return { error: null };
}

export async function markTableFulfillmentIfAllServed(tableId: string) {
  const { data: items } = await supabase
    .from("order_items")
    .select("status, kitchen_status")
    .eq("table_id", tableId);

  if (!items?.length) return;

  const allServed = items.every((item) => {
    const kitchenStatus =
      item.kitchen_status === "pending" ||
      item.kitchen_status === "ready" ||
      item.kitchen_status === "served" ||
      item.kitchen_status === "cancelled" ||
      item.kitchen_status === "archived"
        ? item.kitchen_status
        : resolveKitchenStatus({
            status: item.status,
            kitchenStatus: item.kitchen_status ?? undefined,
          });
    return (
      kitchenStatus === "served" ||
      kitchenStatus === "cancelled" ||
      kitchenStatus === "archived"
    );
  });

  if (!allServed) return;

  const { data: table } = await supabase
    .from("tables")
    .select("payment_status")
    .eq("id", tableId)
    .single();

  await supabase
    .from("tables")
    .update({ fulfillment_status: "completed" })
    .eq("id", tableId);

  // Pre-paid: archive once kitchen marks everything done.
  if (table?.payment_status === "paid") {
    await clearTable(tableId);
  }
}

export async function markItemsServed(
  itemIds: string[],
  staffName: string,
  tableId?: string,
  options?: {onlyPreparing?:boolean;tableIds?:string[]},
) {
  const result = await updateOrderItemsStatusBatch(itemIds, "served", options?.onlyPreparing);
  if (result.error) return result;

  // A KDS selection can update items across tables in one status write.
  for (const affectedTableId of new Set([...(tableId?[tableId]:[]),...(options?.tableIds??[])])) {
    await syncTableOrdersFromDb(affectedTableId);
    await markTableFulfillmentIfAllServed(affectedTableId);
  }

  return result;
}

/** Promote any leftover ready rows to served (ready = auto-serve; no delay). */
export async function autoServeExpiredReadyItems(station?: Station) {
  let query = supabase
    .from("order_items")
    .select("id, table_id, status, kitchen_status, ready_at")
    .eq("kitchen_status", "ready")
    .not("ready_at", "is", null);

  if (station) query = query.eq("station", station);

  const { data, error } = await query;
  if (error || !data?.length) return { servedIds: [] as string[], error: error ?? null };

  const now = Date.now();
  const expired = data.filter((row) =>
    isReadyForAutoServe(
      {
        status: row.status,
        kitchenStatus: row.kitchen_status ?? undefined,
        readyAt: row.ready_at ?? undefined,
      },
      now,
    ),
  );

  if (expired.length === 0) return { servedIds: [] as string[], error: null };

  const servedIds = expired.map((row) => row.id);
  const servedAt = new Date().toISOString();
  const { error: serveError } = await supabase
    .from("order_items")
    .update({
      status: "served",
      kitchen_status: "served",
      updated_at: servedAt,
    })
    .in("id", servedIds);

  if (serveError) return { servedIds: [], error: serveError };

  const tableIds = new Set<string>();
  for (const row of expired) {
    if (row.table_id) tableIds.add(row.table_id);
  }

  for (const tableId of tableIds) {
    await syncTableOrdersFromDb(tableId);
    await markTableFulfillmentIfAllServed(tableId);
  }

  return { servedIds, error: null };
}

export async function markItemsLate(_itemIds: string[], _staffName: string) {
  return { error: null };
}

export async function cancelOrderItems(
  itemIds: string[],
  tableId: string,
  reason: string,
  staffName: string,
  options?: { tableLabel?: string; staffId?: string },
) {
  if (itemIds.length === 0) return { error: null };

  const { data: cancelRows } = await supabase
    .from("order_items")
    .select("id, name, kitchen_status, status, quantity, price, modifiers, is_printed_note")
    .in("id", itemIds);

  const cancelledAt = new Date().toISOString();
  const { error } = await supabase
    .from("order_items")
    .update({
      is_cancelled: true,
      cancel_reason: reason,
      cancelled_at: cancelledAt,
      kitchen_status: "cancelled",
      updated_at: cancelledAt,
    })
    .in("id", itemIds);

  if (error) return { error };

  await logCancelledOrderItems({
    tableId,
    tableLabel: options?.tableLabel,
    staffId: options?.staffId,
    staffName,
    reason,
    action: "cancel_item",
    rows: (cancelRows ?? []) as ActivityItemRow[],
  });

  await syncTableOrdersFromDb(tableId);
  return { error: null };
}

/** Kitchen acknowledges a cancelled line — hide permanently from KDS/Bar. */
export async function acknowledgeCancelledItems(itemIds: string[], staffName: string) {
  const updatedAt = new Date().toISOString();
  const { data, error } = await supabase
    .from("order_items")
    .update({
      kitchen_status: "archived",
      updated_at: updatedAt,
    })
    .in("id", itemIds)
    .select("table_id");

  if (error) return { error };

  const tableIds = new Set((data ?? []).map((row) => row.table_id).filter(Boolean) as string[]);
  for (const tableId of tableIds) {
    await syncTableOrdersFromDb(tableId);
    await markTableFulfillmentIfAllServed(tableId);
  }

  return { error: null };
}

export async function toggleMenuAvailability(menuItemId: string, isAvailable: boolean) {
  return supabase
    .from("menu_items")
    .update({ is_available: isAvailable, sold_out: !isAvailable })
    .eq("id", menuItemId);
}

export async function toggleInventorySoldOut(itemId: string, soldOut: boolean) {
  return supabase.from("inventory_items").update({ sold_out: soldOut }).eq("id", itemId);
}
