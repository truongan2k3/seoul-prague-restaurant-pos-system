"use client";

import { useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { Pencil } from "lucide-react";
import { FloorTableIndicator } from "@/components/floor-table-indicator";
import { useSettings } from "@/contexts/settings-context";
import type { MenuItem, OrderItem, RestaurantTable } from "@/lib/types";
import { orderItemDisplayName } from "@/lib/menu-display";
import { resolveTableOccupiedSince } from "@/lib/order-item-timers";
import { isTablePaidInProgress } from "@/lib/table-payment";
import { useApp } from "@/contexts/app-context";
import { TABLE_CARD_WIDTH } from "@/lib/table-layout";

const statusStyles = {
  empty:
    "border-[var(--border)] bg-[var(--card)]/90 hover:border-[var(--pos-champagne)]/50",
  waiting:
    "border-amber-400/80 bg-amber-50/90 hover:border-amber-400 table-glow-waiting dark:border-amber-500/70 dark:bg-amber-950/45",
  ready:
    "border-emerald-400/80 bg-emerald-50/90 hover:border-emerald-400 table-glow-ready dark:border-emerald-500/70 dark:bg-emerald-950/40",
} as const;

interface TableCardProps {
  table: RestaurantTable;
  menuItems?: MenuItem[];
  orderItems?: OrderItem[];
  slaAlert?: boolean;
  editMode?: boolean;
  compact?: boolean;
  /** Chronological queue of bookings waiting to be seated at this table. */
  plannedReservation?: {
    displayLabel: string;
    entries?: { id: string; displayLabel: string; timeLabel: string; guestName: string; partySize: number }[];
  } | null;
  style?: CSSProperties;
  onClick?: () => void;
  onEdit?: () => void;
  onPointerDown?: (event: ReactPointerEvent<HTMLElement>) => void;
}

/** Order lines visible on a floor card at once; longer orders page through. */
const ORDER_LINES_SHOWN = 3;
const ORDER_PAGE_MS = 5000;

// One shared ticker for every card (cards flip together, one timer in total).
let pageTick = 0;
let pageTimer: ReturnType<typeof setInterval> | null = null;
const pageListeners = new Set<() => void>();
function subscribePageTick(listener: () => void) {
  pageListeners.add(listener);
  if (!pageTimer) {
    pageTimer = setInterval(() => { pageTick += 1; pageListeners.forEach((fn) => fn()); }, ORDER_PAGE_MS);
  }
  return () => {
    pageListeners.delete(listener);
    if (!pageListeners.size && pageTimer) { clearInterval(pageTimer); pageTimer = null; }
  };
}
const getPageTick = () => pageTick;
const getServerPageTick = () => 0;

export function TableCard({
  table,
  menuItems = [],
  orderItems,
  slaAlert = false,
  editMode = false,
  compact = false,
  plannedReservation = null,
  style,
  onClick,
  onEdit,
  onPointerDown,
}: TableCardProps) {
  const { translate, language } = useApp();
  const { settings } = useSettings();
  const isRound = table.shape === "round";
  const isPaidInProgress = isTablePaidInProgress(table);
  const displayOrders =
    orderItems ?? table.orders ?? [];
  const occupiedSince = resolveTableOccupiedSince(table, displayOrders);
  const showPlannedReservation = table.status === "empty" && plannedReservation != null;

  const pageTickValue = useSyncExternalStore(subscribePageTick, getPageTick, getServerPageTick);
  const pageCount = Math.max(1, Math.ceil(displayOrders.length / ORDER_LINES_SHOWN));
  const page = pageTickValue % pageCount;
  const pagedOrders = displayOrders
    .map((item, index) => ({ item, index }))
    .slice(page * ORDER_LINES_SHOWN, page * ORDER_LINES_SHOWN + ORDER_LINES_SHOWN);
  const cardClassName = `flex h-full w-full flex-col border p-2.5 text-left shadow-sm transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--pos-champagne)]/50 sm:p-3 ${
    compact ? "min-h-[100px] max-h-none rounded-xl" : "min-h-[120px] max-h-[176px] rounded-xl"
  } ${isRound && !compact ? "aspect-square max-h-[140px] items-center justify-center text-center rounded-full" : ""} ${statusStyles[table.status]} ${
    showPlannedReservation ? "ring-1 ring-inset ring-[var(--pos-champagne)]/50" : ""
  } ${
    isPaidInProgress ? "ring-2 ring-emerald-500/70" : ""
  } ${slaAlert ? "sla-alert-pulse" : ""} ${
    editMode ? "cursor-grab ring-2 ring-[var(--pos-champagne)]/60 ring-offset-2 ring-offset-[var(--background)] active:cursor-grabbing" : "hover:shadow-md"
  } ${table.type === "special" ? "ring-1 ring-inset ring-[var(--pos-champagne)]/40" : ""}`;

  const content = (
    <>
      <div className={`relative flex w-full shrink-0 items-start justify-between gap-2 ${isRound ? "flex-col items-center" : ""}`}>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <span
              className={`pos-serif min-w-0 truncate font-medium tracking-tight text-[var(--foreground)] ${
                compact ? "text-lg sm:text-xl" : "text-xl sm:text-2xl"
              }`}
              title={table.label}
            >
              {table.label}
            </span>
            {table.type === "special" && (
              <span className="shrink-0 rounded-full bg-[var(--pos-champagne)]/20 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-[var(--pos-champagne)] sm:px-2 sm:text-[10px]">
                VIP
              </span>
            )}
            {isPaidInProgress ? (
              <span className="inline-flex shrink-0 rounded-md bg-emerald-600 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-white sm:text-[10px]">
                {translate("paidBadge")}
              </span>
            ) : null}
          </div>
        </div>
        {occupiedSince && <FloorTableIndicator table={table} start={occupiedSince} items={displayOrders} enablePriceRounding={settings.enablePriceRounding} />}
      </div>

      {table.status !== "empty" && displayOrders.length > 0 && (
        // No inner scrolling: a scroll area inside the card swallowed the
        // drag-to-pay swipe. Show the first lines and a "+N" counter instead.
        <ul
          className={`mt-2 min-h-0 flex-1 space-y-0.5 overflow-hidden border-t border-black/5 pt-2 dark:border-white/10 ${
            isRound ? "text-center" : ""
          }`}
        >
          {pagedOrders.map(({ item, index }) => (
            <li
              key={`${page}-${item.id ?? `${table.id}-${index}-${item.menuItemId ?? "x"}-${item.name}-${item.notes ?? ""}`}`}
              className="flex items-center justify-between gap-1 truncate text-xs text-[var(--foreground)]/85 motion-safe:animate-[table-card-page_400ms_ease-out]"
            >
              <span className="min-w-0 truncate">
                {orderItemDisplayName(item, menuItems, language)}{" "}
                <span className="font-semibold">{item.quantity}x</span>
              </span>
            </li>
          ))}
          {pageCount > 1 ? (
            <li aria-hidden className="flex items-center gap-1 pt-0.5">
              {Array.from({ length: pageCount }, (_, dot) => (
                <span key={dot} className={`h-1 rounded-full transition-all ${dot === page ? "w-3 bg-[var(--foreground)]/60" : "w-1 bg-[var(--foreground)]/25"}`} />
              ))}
            </li>
          ) : null}
        </ul>
      )}

      {plannedReservation ? (
        <div
          className={`${table.status === "empty" ? "mt-auto pt-2 text-[11px]" : "mt-1 border-t border-[var(--border)] pt-1 text-[10px]"} w-full shrink-0 font-semibold leading-snug tabular-nums text-[var(--pos-champagne)]`}
          title={plannedReservation.entries?.map((entry) => entry.displayLabel).join("\n") ?? plannedReservation.displayLabel}
        >
          {plannedReservation.entries?.length ? (
            <div className="space-y-1 overflow-hidden">
              {plannedReservation.entries.slice(0, plannedReservation.entries.length > 3 ? 2 : 3).map((entry) => (
                <div key={entry.id} className="flex items-center gap-1 border-l-2 border-[var(--pos-champagne)]/40 pl-1.5" title={entry.displayLabel}>
                  <span className="shrink-0">{entry.timeLabel}</span>
                  <span className="min-w-0 flex-1 truncate text-[var(--foreground)]/80">{entry.guestName}</span>
                  <span className="shrink-0 text-[9px]">{entry.partySize}p</span>
                </div>
              ))}
              {plannedReservation.entries.length > 3 ? <div className="pl-1.5 text-[9px] text-[var(--muted)]">+{plannedReservation.entries.length - 2}</div> : null}
            </div>
          ) : <p className="truncate">{table.status !== "empty" ? "↳ " : ""}{plannedReservation.displayLabel}</p>}
        </div>
      ) : null}

      {table.status === "empty" && !showPlannedReservation && (
        <p className="mt-auto shrink-0 pt-2 text-xs font-medium text-[var(--muted)]">
          {translate("available")}
        </p>
      )}
      {table.status === "waiting" && !isPaidInProgress && (
        <p className="mt-auto shrink-0 pt-1 text-xs font-semibold text-amber-600 dark:text-amber-300">
          {translate("preparing")}
        </p>
      )}
      {table.status === "ready" && !isPaidInProgress && (
        <p className="mt-auto shrink-0 pt-1 text-xs font-semibold text-emerald-600 dark:text-emerald-300">
          {translate("ready")}
        </p>
      )}
      {table.status !== "empty" && isPaidInProgress && (
        <p className="mt-auto shrink-0 pt-1 text-xs font-semibold text-emerald-600 dark:text-emerald-300">
          {table.status === "ready" ? translate("ready") : translate("preparing")}
        </p>
      )}
    </>
  );

  if (editMode) {
    return (
      <div
        style={compact ? undefined : { width: TABLE_CARD_WIDTH, ...style }}
        onPointerDown={compact ? undefined : onPointerDown}
        className={`relative ${compact ? "" : "touch-none select-none"}`}
      >
        {onEdit && (
          <button
            type="button"
            aria-label={translate("editTableSettings")}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.stopPropagation();
              onEdit();
            }}
            className="absolute -right-2 -top-2 z-30 flex h-8 w-8 items-center justify-center rounded-full border border-[var(--pos-champagne)]/40 bg-[var(--card)] text-[var(--pos-champagne)] shadow-md hover:bg-[var(--accent)]"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
        )}
        <div className={cardClassName}>{content}</div>
      </div>
    );
  }

  if (compact && onClick) {
    return (
      <button type="button" onClick={onClick} className={cardClassName}>
        {content}
      </button>
    );
  }

  return (
    <button
      type="button"
      style={compact ? undefined : { width: TABLE_CARD_WIDTH, ...style }}
      onClick={onClick}
      className={cardClassName}
    >
      {content}
    </button>
  );
}
