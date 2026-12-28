"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { motion } from "framer-motion";
import { CalendarDays, ChevronLeft, ChevronRight, ChevronsRight, Hand, Hourglass, Users, X } from "lucide-react";
import { useKdsDaySummary } from "@/hooks/use-kds-floor-summary";
import { HeaderClockWithStatus } from "@/components/connection-status-badge";
import { MapFloorChristmasEdges } from "@/components/christmas-theme-overlay";
import { MapReservationSidebar, MapReservationTicker } from "@/components/map-reservation-ticker";
import { SwipeToCheckout } from "@/components/swipe-to-checkout";
import { NotificationBell } from "@/components/notification-bell";
import { GeneralKitchenMessageButton } from "@/components/general-kitchen-message-button";
import { EmbeddedPrintStationButton } from "@/components/embedded-print-station";
import { FloorTableIndicatorProvider } from "@/components/floor-table-indicator";
import { TableCard } from "@/components/table-card";
import { TableSlotAvailabilityButton } from "@/components/table-slot-availability";
import { TableEditModal } from "@/components/table-edit-modal";
import { useApp } from "@/contexts/app-context";
import { useSettings } from "@/contexts/settings-context";
import { UNASSIGN_DROP_TARGET, useReservationMapAssignment } from "@/hooks/use-reservation-map-assignment";
import {
  formatFloorTableAssignmentLabel,
  reservationOnVenueDateIso,
} from "@/lib/reservation-floor-display";
import { formatInVenueTz, todayIsoDateInVenue, venueDayRangeUtc } from "@/lib/venue-timezone";
import { TABLE_CARD_WIDTH, resolveFloorCardOverlaps } from "@/lib/table-layout";
import { reconcileFloorBillReservations } from "@/lib/floor-bill-preview";
import { tableIdsWithSlaBreach } from "@/lib/order-sla";
import type { MenuItem, OrderItem, ReservationRecord, ReservationStatus, RestaurantTable } from "@/lib/types";
import {
  fetchReservations,
  mapReservationsResponse,
  subscribeToReservationChanges,
} from "@/src/lib/reservation-actions";
import { updateTablePosition } from "@/src/lib/supabase-data";

interface MapViewProps {
  tables: RestaurantTable[];
  setTables: React.Dispatch<React.SetStateAction<RestaurantTable[]>>;
  menuItems: MenuItem[];
  orderItems: OrderItem[];
  onRefresh: () => void;
  onTableClick: (table: RestaurantTable) => void;
  actionError?: string | null;
  /** Plan another day's reservations on the floor (YYYY-MM-DD); null = live floor. */
  planDate?: string | null;
  onPlanDateChange?: (dateIso: string | null) => void;
  /** Open the bill of an occupied table (drag the card to the right). */
  onQuickCheckout?: (tableId: string) => void;
}

const SWIPE_HINT_KEY = "pos-swipe-checkout-hint-dismissed";
const SWIPE_HINT_EVENT = "pos-swipe-hint-change";

function useSwipeHintDismissed(): [boolean, () => void] {
  const dismissed = useSyncExternalStore(
    (notify) => { window.addEventListener(SWIPE_HINT_EVENT, notify); return () => window.removeEventListener(SWIPE_HINT_EVENT, notify); },
    () => { try { return window.localStorage.getItem(SWIPE_HINT_KEY) === "1"; } catch { return true; } },
    () => true,
  );
  const dismiss = useCallback(() => {
    try { window.localStorage.setItem(SWIPE_HINT_KEY, "1"); } catch { /* private mode */ }
    window.dispatchEvent(new Event(SWIPE_HINT_EVENT));
  }, []);
  return [dismissed, dismiss];
}

const EMPTY_ORDER_ITEMS: OrderItem[] = [];

function shiftIsoDate(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

type DragState = {
  tableId: string;
  offsetX: number;
  offsetY: number;
};

type PlannedFloorReservation = {
  id: string;
  displayLabel: string;
  timeLabel: string;
  guestName: string;
  partySize: number;
};

/** Upcoming assigned bookings still waiting to be seated. */
const PLANNED_FLOOR_STATUSES: ReservationStatus[] = ["pending", "confirmed", "late"];

function buildPlannedByTableId(
  reservations: ReservationRecord[],
  language: string,
  venueDateIso: string,
): Record<string, PlannedFloorReservation[]> {
  const byTable: Record<string, PlannedFloorReservation[]> = {};

  const candidates = reservations
    .filter(
      (row) =>
        reservationOnVenueDateIso(row.reservedAt, venueDateIso) &&
        PLANNED_FLOOR_STATUSES.includes(row.status) &&
        Boolean(row.tableId || row.secondaryTableId || row.tertiaryTableId),
    )
    .sort((a, b) => a.reservedAt.getTime() - b.reservedAt.getTime());

  for (const row of candidates) {
    const planned: PlannedFloorReservation = {
      id: row.id,
      displayLabel: formatFloorTableAssignmentLabel({
        reservedAt: row.reservedAt,
        guestName: row.guestName,
        partySize: row.partySize,
        language,
      }),
      timeLabel: formatInVenueTz(row.reservedAt, language === "cs" ? "cs-CZ" : "en-GB", {
        hour: "2-digit", minute: "2-digit", hour12: false,
      }),
      guestName: row.guestName,
      partySize: row.partySize,
    };
    for (const tableId of new Set([row.tableId, row.secondaryTableId, row.tertiaryTableId])) {
      if (!tableId) continue;
      const queue = byTable[tableId] ?? (byTable[tableId] = []);
      if (!queue.some((entry) => entry.id === row.id)) queue.push(planned);
    }
  }

  return byTable;
}

export function MapView({
  tables,
  setTables,
  menuItems,
  orderItems,
  onRefresh,
  onTableClick,
  actionError,
  planDate = null,
  onPlanDateChange,
  onQuickCheckout,
}: MapViewProps) {
  const { translate, language } = useApp();
  const { settings } = useSettings();
  const mapRef = useRef<HTMLDivElement>(null);
  const [editMode, setEditMode] = useState(false);
  const [editingTable, setEditingTable] = useState<RestaurantTable | null>(null);
  const [positions, setPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [slaClock, setSlaClock] = useState(() => Date.now());
  const [plannedReservations, setPlannedReservations] = useState<ReservationRecord[]>([]);
  const onReservationAssigned = useCallback((updated: ReservationRecord) => {
    setPlannedReservations((current) => current.map((row) => row.id === updated.id ? updated : row));
  }, []);
  const venueTodayIso = todayIsoDateInVenue();
  // Planning mode: another day's bookings on an empty floor (live seating ignored).
  const planning = Boolean(planDate && planDate > venueTodayIso);
  const viewDateIso = planning && planDate ? planDate : venueTodayIso;
  const floorTables = useMemo(() => planning
    ? tables.map((table) => ({ ...table, status: "empty" as const, occupiedAt: undefined, paymentStatus: undefined,
      fulfillmentStatus: undefined, orders: [] }))
    : tables, [planning, tables]);
  const floorOrderItems = planning ? EMPTY_ORDER_ITEMS : orderItems;
  const floorVersion = useMemo(() => tables.map((table) => `${table.id}:${table.status}:${table.guestCount ?? ""}`).join("|"), [tables]);
  const daySummary = useKdsDaySummary(true, floorVersion);
  const assignment = useReservationMapAssignment({ tables: floorTables, reservations: plannedReservations,
    disabled: editMode, durationMinutes: settings.reservationDurationMinutes, bufferMinutes: settings.reservationBufferMinutes,
    now: slaClock, onAssigned: onReservationAssigned, unavailableMessage: translate("mapResAssignUnavailable") });

  const loadPlannedReservations = useCallback(async () => {
    const { startIso } = venueDayRangeUtc(viewDateIso);
    const { data, error } = await fetchReservations(new Date(startIso));
    if (error || !data) return;
    const reservations = mapReservationsResponse(data);
    reconcileFloorBillReservations(reservations);
    setPlannedReservations(reservations);
  }, [viewDateIso]);

  useEffect(() => {
    void loadPlannedReservations();
    return subscribeToReservationChanges(() => {
      void loadPlannedReservations();
    });
  }, [loadPlannedReservations]);

  const plannedByTableId = useMemo(
    () => buildPlannedByTableId(plannedReservations, language, viewDateIso),
    [plannedReservations, language, viewDateIso],
  );

  useEffect(() => {
    const interval = setInterval(() => setSlaClock(Date.now()), 30_000);
    return () => clearInterval(interval);
  }, []);

  const slaAlertTableIds = useMemo(
    () => tableIdsWithSlaBreach(floorOrderItems, slaClock),
    [floorOrderItems, slaClock],
  );

  useEffect(() => {
    const raw = tables.map((table) => ({
      id: table.id,
      x: table.posX,
      y: table.posY,
    }));
    setPositions(resolveFloorCardOverlaps(raw));
  }, [tables]);

  const displayPositions = useMemo(() => {
    if (editMode || dragState) return positions;
    return resolveFloorCardOverlaps(
      Object.entries(positions).map(([id, pos]) => ({ id, x: pos.x, y: pos.y })),
    );
  }, [positions, editMode, dragState]);

  const mapHeight = useMemo(() => {
    const source = editMode || dragState ? positions : displayPositions;
    const bottom = tables.reduce((max, table) => {
      const pos = source[table.id] ?? { x: table.posX, y: table.posY };
      return Math.max(max, pos.y + 200);
    }, 520);
    return bottom;
  }, [tables, positions, displayPositions, editMode, dragState]);

  const finishDrag = useCallback(async () => {
    if (!dragState) return;
    const pos = positions[dragState.tableId];
    if (pos) {
      await updateTablePosition(dragState.tableId, pos.x, pos.y);
      setTables((prev) =>
        prev.map((table) =>
          table.id === dragState.tableId ? { ...table, posX: pos.x, posY: pos.y } : table,
        ),
      );
    }
    setDragState(null);
  }, [dragState, positions, setTables]);

  useEffect(() => {
    if (!dragState) return;

    const handlePointerMove = (event: PointerEvent) => {
      const mapEl = mapRef.current;
      if (!mapEl) return;
      const rect = mapEl.getBoundingClientRect();
      const x = Math.max(0, event.clientX - rect.left - dragState.offsetX);
      const y = Math.max(0, event.clientY - rect.top - dragState.offsetY);
      setPositions((prev) => ({
        ...prev,
        [dragState.tableId]: { x, y },
      }));
    };

    const handlePointerUp = () => {
      void finishDrag();
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerUp);
    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerUp);
    };
  }, [dragState, finishDrag]);

  const handlePointerDown = (tableId: string, event: React.PointerEvent<HTMLElement>) => {
    if (!editMode || !mapRef.current) return;
    event.preventDefault();
    const pos = positions[tableId] ?? { x: 0, y: 0 };
    setDragState({
      tableId,
      offsetX: event.clientX - mapRef.current.getBoundingClientRect().left - pos.x,
      offsetY: event.clientY - mapRef.current.getBoundingClientRect().top - pos.y,
    });
  };

  const plannedFor = (tableId: string) => {
    const entries = plannedByTableId[tableId];
    if (!entries?.length) return null;
    return { displayLabel: entries[0].displayLabel, entries };
  };
  const activateTable = (table: RestaurantTable) => {
    if (!editMode && !assignment.activateTable(table) && !planning) onTableClick(table);
  };
  const [swipeHintDismissed, dismissSwipeHint] = useSwipeHintDismissed();
  const swipeEnabled = (table: RestaurantTable) => Boolean(onQuickCheckout) && !editMode && !planning
    && !assignment.selected && table.status !== "empty" && table.paymentStatus !== "paid";
  const withSwipe = (table: RestaurantTable, card: React.ReactNode, touchAction: "pan-y" | "none" = "pan-y") => (
    <SwipeToCheckout enabled={swipeEnabled(table)} touchAction={touchAction} label={translate("mapSwipePay")} onCheckout={() => onQuickCheckout?.(table.id)}>
      {card}
    </SwipeToCheckout>
  );
  const showSwipeHint = !swipeHintDismissed && Boolean(onQuickCheckout) && !editMode && !planning
    && tables.some((table) => table.status !== "empty");
  const dropClass = (tableId: string) => {
    if (!assignment.selected) return "";
    // Any table can take a reservation; warnings are only shown at check-in.
    return assignment.targetId === tableId
      ? "rounded-2xl ring-2 ring-emerald-300 shadow-[0_0_24px_rgba(110,231,183,0.25)]"
      : "rounded-2xl ring-1 ring-emerald-300/40";
  };


  return (
    <FloorTableIndicatorProvider active={tables.some(table => table.status !== "empty")}>
    <div className="flex h-full flex-col bg-background text-[var(--foreground)]">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--pos-raised)] px-2.5 py-1.5 sm:gap-3 sm:px-4 sm:py-2.5 lg:px-6 lg:py-3">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto [scrollbar-width:none] sm:gap-2.5 [&::-webkit-scrollbar]:hidden">
          <h1 className="pos-header-title shrink-0">
            {translate("map")}
          </h1>
          {daySummary && !planning && (
            <div className="flex shrink-0 items-center gap-1 text-[11px] font-semibold tabular-nums sm:gap-1.5 sm:text-xs">
              <span title={translate("mapServedGuests")}
                className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-1 text-emerald-700 dark:text-emerald-200 sm:px-2">
                <Users className="h-3.5 w-3.5" aria-hidden /><span className="hidden lg:inline">{translate("mapServedGuests")}:</span>{daySummary.servedGuests}
              </span>
              <span title={translate("mapUpcomingGuests")}
                className="inline-flex items-center gap-1 rounded-md border border-[#C9A88B]/35 bg-[#C9A88B]/10 px-1.5 py-1 text-[#8a6a4f] dark:text-[#E8D5C4] sm:px-2">
                <Hourglass className="h-3.5 w-3.5" aria-hidden /><span className="hidden lg:inline">{translate("mapUpcomingGuests")}:</span>{daySummary.upcomingGuests}
              </span>
            </div>
          )}
          {!editMode && !planning && <TableSlotAvailabilityButton language={language} />}
          {!planning && <button
            type="button"
            onClick={() => setEditMode((value) => !value)}
            className={`hidden shrink-0 rounded-md border md:inline-block px-2 py-1 text-[11px] font-medium transition-colors sm:rounded-lg sm:px-3 sm:py-1.5 sm:text-sm ${
              editMode
                ? "border-[var(--pos-champagne)]/50 bg-[var(--pos-champagne)]/15 text-[var(--pos-champagne)]"
                : "border-[var(--border)] bg-[var(--card)] text-[var(--foreground)]"
            }`}
          >
            {editMode ? translate("saveLayout") : translate("editMode")}
          </button>}
          {editMode && (
            <span className="hidden text-xs text-[var(--muted)] sm:inline">
              {translate("editLayoutHint")}
            </span>
          )}
        </div>
        <div className="flex shrink-0 flex-nowrap items-center gap-1 sm:gap-2">
          <EmbeddedPrintStationButton />
          <GeneralKitchenMessageButton compact />
          <NotificationBell />
          <HeaderClockWithStatus />
        </div>
      </header>

      {planning && planDate && (
        <div role="status" className="flex flex-wrap items-center gap-2 border-b border-[#C9A88B]/30 bg-[#C9A88B]/12 px-3 py-2 text-sm text-[var(--foreground)] sm:px-4">
          <CalendarDays className="h-4 w-4 shrink-0 text-[#C9A88B]" aria-hidden />
          <span className="font-semibold">{translate("mapPlanTitle")}</span>
          <button type="button" aria-label={translate("resPrevDay")}
            disabled={shiftIsoDate(planDate, -1) <= venueTodayIso}
            onClick={() => onPlanDateChange?.(shiftIsoDate(planDate, -1))}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] disabled:opacity-30">
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="min-w-[8.5rem] text-center font-semibold tabular-nums text-[#C9A88B]">
            {formatInVenueTz(venueDayRangeUtc(planDate).startIso, language === "cs" ? "cs-CZ" : language === "vi" ? "vi-VN" : "en-GB",
              { weekday: "short", day: "numeric", month: "short", year: "numeric" })}
          </span>
          <button type="button" aria-label={translate("resNextDay")}
            onClick={() => onPlanDateChange?.(shiftIsoDate(planDate, 1))}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)]">
            <ChevronRight className="h-4 w-4" />
          </button>
          <span className="hidden text-xs text-[var(--muted)] lg:inline">{translate("mapPlanHint")}</span>
          <button type="button" onClick={() => { assignment.cancel(); onPlanDateChange?.(null); }}
            className="ml-auto inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--card)] px-3 text-xs font-semibold">
            <X className="h-3.5 w-3.5" />{translate("mapPlanExit")}
          </button>
        </div>
      )}
      {actionError && (
        <div className="border-b border-red-200 bg-red-50 px-6 py-3 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
          {actionError}
        </div>
      )}
      {assignment.error && <div role="alert" className="border-b border-rose-400/30 bg-rose-500/10 px-4 py-2 text-sm text-rose-600 dark:text-rose-200">{assignment.error}</div>}
      {assignment.overrideTarget && <div className="flex flex-wrap items-center gap-3 border-b border-amber-400/25 bg-amber-400/10 px-4 py-3">
        <p className="min-w-0 flex-1 text-xs text-[var(--foreground)]">{tables.find((table) => table.id === assignment.overrideTarget?.tableId)?.label} · {translate("assignOverrideHint")}</p>
        <button type="button" disabled={assignment.busyId !== null} onClick={assignment.confirmOverride} className="min-h-10 rounded-lg bg-amber-300 px-4 py-2 text-xs font-semibold text-zinc-950 disabled:opacity-40">{translate("assignOverrideContinue")}</button>
        <button type="button" disabled={assignment.busyId !== null} onClick={assignment.cancel} className="min-h-10 rounded-lg border border-[var(--border)] px-3 py-2 text-xs text-[var(--foreground)]">{translate("close")}</button>
      </div>}
      {assignment.selected && <div className="flex items-center gap-2 border-b border-[#C9A88B]/25 bg-[#C9A88B]/10 px-4 py-2 text-xs text-[var(--foreground)]" role="status">
        <span className="min-w-0 flex-1 truncate">{translate("mapResAssignTarget").replace("{name}", assignment.selected.guestName)} · {assignment.selected.partySize}</span>
        <button type="button" onClick={assignment.cancel} disabled={assignment.busyId !== null} aria-label={translate("close")} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg hover:bg-[#C9A88B]/15 disabled:opacity-40"><X className="h-4 w-4" /></button>
      </div>}

      {showSwipeHint && <div role="note" className="flex items-center gap-2 border-b border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-100 sm:px-4 sm:text-sm">
        <span className="relative inline-flex h-6 w-10 shrink-0 items-center" aria-hidden>
          <Hand className="h-4 w-4 animate-[swipe-hint_1.6s_ease-in-out_infinite] motion-reduce:animate-none" />
          <ChevronsRight className="absolute right-0 h-4 w-4 opacity-60" />
        </span>
        <span className="min-w-0 flex-1">{translate("mapSwipeHint")}</span>
        <button type="button" onClick={dismissSwipeHint} className="shrink-0 rounded-lg border border-emerald-500/40 px-2.5 py-1 text-xs font-semibold">{translate("mapSwipeHintDismiss")}</button>
      </div>}

      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        <div className="relative min-h-0 flex-1 overflow-hidden">
          {settings.christmasThemeEnabled && <MapFloorChristmasEdges />}
          <div className="h-full overflow-auto p-2 sm:p-3 md:p-4">
        {/* Responsive grid — mobile, tablet, smaller desktops */}
        <div className="xl:hidden">
          {editMode && (
            <p className="mb-3 rounded-lg border border-[var(--pos-champagne)]/30 bg-[var(--pos-champagne)]/10 px-3 py-2 text-xs text-[var(--pos-champagne)]">
              {translate("editLayoutHint")} (drag layout: desktop XL+)
            </p>
          )}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 md:gap-4 lg:grid-cols-6">
            {[...floorTables]
              .sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true }))
              .map((table) => {
                const tableOrderItems = floorOrderItems.filter((item) => item.tableId === table.id);
                return (
                  <div key={table.id} data-reservation-drop-table={table.id} className={`min-w-0 transition-[box-shadow,opacity] motion-reduce:transition-none ${dropClass(table.id)}`}>
                  {withSwipe(table, <TableCard
                    table={table}
                    menuItems={menuItems}
                    orderItems={tableOrderItems}
                    slaAlert={slaAlertTableIds.has(table.id)}
                    plannedReservation={plannedFor(table.id)}
                    compact
                    editMode={editMode}
                    onEdit={() => setEditingTable(table)}
                    onClick={() => activateTable(table)}
                  />)}
                  </div>
                );
              })}
          </div>
        </div>

        {/* Free-position floor plan — large desktop */}
        <div
          ref={mapRef}
          className="relative mx-auto hidden h-full min-h-[520px] w-full bg-background xl:block"
          style={{ height: mapHeight, width: "100%" }}
        >
          {floorTables.map((table) => {
            const pos =
              (editMode || dragState ? positions[table.id] : displayPositions[table.id]) ??
              positions[table.id] ?? { x: table.posX, y: table.posY };
            const isDragging = dragState?.tableId === table.id;
            const tableOrderItems = floorOrderItems.filter((item) => item.tableId === table.id);

            return (
              <div
                key={table.id}
                data-reservation-drop-table={table.id}
                className={`absolute transition-[box-shadow,opacity] motion-reduce:transition-none ${isDragging ? "z-20" : "z-10"} ${dropClass(table.id)}`}
                style={{
                  left: pos.x,
                  top: pos.y,
                  width: TABLE_CARD_WIDTH,
                }}
              >
                {editMode ? (
                  <TableCard
                    table={table}
                    menuItems={menuItems}
                    orderItems={tableOrderItems}
                    slaAlert={slaAlertTableIds.has(table.id)}
                    plannedReservation={plannedFor(table.id)}
                    editMode
                    onEdit={() => setEditingTable(table)}
                    onPointerDown={(event) => handlePointerDown(table.id, event)}
                  />
                ) : withSwipe(table,
                  <TableCard
                    table={table}
                    menuItems={menuItems}
                    orderItems={tableOrderItems}
                    slaAlert={slaAlertTableIds.has(table.id)}
                    plannedReservation={plannedFor(table.id)}
                    onClick={() => activateTable(table)}
                  />,
                  "none",
                )}
              </div>
            );
          })}
        </div>
          </div>
        </div>

        {/* Phones / small tablets: bookings strip under the floor. */}
        <div className="lg:hidden">
          <MapReservationTicker key={viewDateIso} dateIso={viewDateIso} defaultExpanded={planning}
            reservations={plannedReservations} selectedId={assignment.selectedId} busyId={assignment.busyId}
            disabled={editMode} onSelect={assignment.select} onPointerDown={assignment.start} onCollapse={assignment.cancel}
            onUnassign={assignment.unassign} unassignTargeted={assignment.targetId === UNASSIGN_DROP_TARGET} />
        </div>
        {/* Larger screens: vertical panel on the right, cards ready to drag onto tables. */}
        <div className="hidden min-h-0 lg:flex">
          <MapReservationSidebar key={viewDateIso} dateIso={viewDateIso} defaultExpanded={planning}
            onUnassignReservation={assignment.unassignReservation}
            reservations={plannedReservations} selectedId={assignment.selectedId} busyId={assignment.busyId}
            disabled={editMode} onSelect={assignment.select} onPointerDown={assignment.start} onCollapse={assignment.cancel}
            onUnassign={assignment.unassign} unassignTargeted={assignment.targetId === UNASSIGN_DROP_TARGET} />
        </div>
      </div>
      {assignment.dragging && <motion.div aria-hidden className="pointer-events-none fixed left-0 top-0 z-[100] w-52 rounded-xl border border-[#C9A88B]/60 bg-[#19191D]/95 px-4 py-3 text-white shadow-2xl backdrop-blur-md"
        style={{ x: assignment.dragX, y: assignment.dragY }}>
        <p className="truncate text-sm font-semibold">{assignment.dragging.guestName}</p>
        <p className="mt-1 text-xs text-white/60">{assignment.dragging.partySize} · {assignment.targetId === UNASSIGN_DROP_TARGET ? translate("unassignTable") : assignment.targetId ? tables.find((table) => table.id === assignment.targetId)?.label : translate("mapResDragHandle")}</p>
      </motion.div>}

      <TableEditModal
        open={editingTable != null}
        table={editingTable}
        onClose={() => setEditingTable(null)}
        onSaved={onRefresh}
      />
    </div>
    </FloorTableIndicatorProvider>
  );
}
