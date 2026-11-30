"use client";

import { useCallback, useEffect, useMemo, useRef, useState, Fragment } from "react";
import { AlertTriangle, Banknote, Calendar, CalendarCheck, ChevronLeft, ChevronRight, CreditCard, Eye, Filter, Pencil, Percent, Ticket, X } from "lucide-react";
import { HeaderClockWithStatus } from "@/components/connection-status-badge";
import { DateRangeInputs } from "@/components/date-range-inputs";
import { HistoryAnalyticsDashboard } from "@/components/history-analytics-dashboard";
import { historyDates, historyUtcRange, historyChangeMatches, publishHistoryFinancialChange, subscribeHistoryFinancialChanges, type HistoryAnalytics } from "@/lib/history-analytics";
import {
  activeHistoryFilterCount,
  countHistoryAttributeMatches,
  DEFAULT_HISTORY_ATTRIBUTE_FILTERS,
  filterHistorySalesByAttributes,
  type HistoryAttributeFilterKey,
  type HistoryAttributeFilters,
} from "@/lib/history-filters";
import { todayIsoDateInVenue, venueWallTimeToUtc, formatInVenueTz } from "@/lib/venue-timezone";
import { OrderHistoryModal } from "@/components/order-history-modal";
import { SaleDiscountCodeBadges } from "@/components/sale-discount-code-badges";
import { useApp } from "@/contexts/app-context";
import { formatCzk } from "@/lib/currency";
import { saleHasHistoryAlert } from "@/lib/order-activity";
import {
  collectCancelledItemsFromOpenLogs,
  collectCancelledItemsFromSales,
  filterCancelledItemsInRange,
  isCancelOnlyAuditSale,
  mergeCancelledItemSources,
  type CancelledItemRecord,
} from "@/lib/cancelled-items-history";
import { generateOrderNumber } from "@/lib/receipt-calculations";
import { shiftIsoDate } from "@/lib/reservation-analytics";
import {
  saleNetTotal,
  type HistoryPaymentFilter,
} from "@/lib/summary-analytics";
import { formatHistoryDateTime, resolveGuestSeatedAt } from "@/lib/sale-history";
import { filterButtonClass, paymentFilterClass } from "@/lib/theme-classes";
import type { MenuItem, SaleRecord } from "@/lib/types";
import {
  fetchOpenTableCancelLogs,
  fetchSales,
  fetchHistorySaleById,
  type SupabaseSaleRow,
  mapSalesResponse,
} from "@/src/lib/supabase-data";

interface HistoryViewProps {
  menuItems: MenuItem[];
  onSaleUpdated?: (sale: SaleRecord) => void;
}

const PERIOD_OPTIONS = ["day", "week", "month", "custom"] as const;
type HistoryPeriodOption = (typeof PERIOD_OPTIONS)[number];

const PERIOD_LABEL_KEYS: Record<
  HistoryPeriodOption,
  "resPeriodDay" | "summaryWeek" | "summaryMonth" | "summaryPickRange"
> = {
  day: "resPeriodDay",
  week: "summaryWeek",
  month: "summaryMonth",
  custom: "summaryPickRange",
};

const PAYMENT_OPTIONS: HistoryPaymentFilter[] = ["all", "cash", "card"];

const PAYMENT_LABEL_KEYS: Record<HistoryPaymentFilter, "allPayments" | "cash" | "card"> = {
  all: "allPayments",
  cash: "cash",
  card: "card",
};

const HISTORY_PAGE_SIZE = 50;

type HistoryListMode = "orders" | "cancelled";

function itemCount(sale: SaleRecord): number {
  return sale.items.reduce((sum, item) => sum + item.quantity, 0);
}

function itemPreview(sale: SaleRecord, max = 2): string {
  const names = sale.items.map((item) => `${item.quantity}× ${item.name}`);
  if (names.length <= max) return names.join(", ");
  return `${names.slice(0, max).join(", ")} +${names.length - max}`;
}


export function HistoryView({ menuItems, onSaleUpdated }: HistoryViewProps) {
  const { translate, language, currentStaffUser } = useApp();
  const [sales, setSales] = useState<SaleRecord[]>([]);
  const [openCancelLogs, setOpenCancelLogs] = useState<CancelledItemRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<HistoryPeriodOption>("day");
  const [anchorDate, setAnchorDate] = useState(() => todayIsoDateInVenue());
  const [customFrom, setCustomFrom] = useState(() => todayIsoDateInVenue());
  const [customTo, setCustomTo] = useState(() => todayIsoDateInVenue());
  const [paymentFilter, setPaymentFilter] = useState<HistoryPaymentFilter>("all");
  const [attributeFilters, setAttributeFilters] = useState<HistoryAttributeFilters>(DEFAULT_HISTORY_ATTRIBUTE_FILTERS);
  const [filterMenuOpen, setFilterMenuOpen] = useState(false);
  const [listMode, setListMode] = useState<HistoryListMode>("orders");
  const [page, setPage] = useState(1);
  const [selectedSale, setSelectedSale] = useState<SaleRecord | null>(null);
  const [openEditTip, setOpenEditTip] = useState(false);
  const [analytics, setAnalytics] = useState<HistoryAnalytics | null>(null);
  const [cancelSnapshots, setCancelSnapshots] = useState<SaleRecord[]>([]);
  const [cancelRefresh, setCancelRefresh] = useState(0);
  const requests = useRef(0);
  const cancelRequests = useRef(0);
  const datePickerInputRef = useRef<HTMLInputElement>(null);
  const filterMenuRef = useRef<HTMLDivElement>(null);
  const listCache = useRef(new Map<string, { dates: {from:string;to:string}; rows: SaleRecord[]; expires: number }>());


  const canEditTip = Boolean(currentStaffUser);

  const selectedDates = useMemo(() => historyDates(period, anchorDate, customFrom, customTo), [period, anchorDate, customFrom, customTo]);
  const activeRange = useMemo(() => historyUtcRange(selectedDates), [selectedDates]);
  const loadSales = useCallback(async (force=false) => {
    const request=++requests.current;
    const key=JSON.stringify(selectedDates);const cached=listCache.current.get(key);
    if(!force && cached && cached.expires>Date.now()){setSales(cached.rows);setLoading(false);setError(null);return;}
    setLoading(true);setError(null);
    try {
      const result=await fetchSales(activeRange.start,activeRange.end,{includeReferral:true});
      if(request!==requests.current)return;
      if(result.error)throw new Error(result.error.message);
      const rows=mapSalesResponse(result.data);
      listCache.current.set(key,{dates:selectedDates,rows,expires:Date.now()+30_000});
      if(listCache.current.size>3)listCache.current.delete(listCache.current.keys().next().value!);
      setSales(rows);
    }catch(cause){if(request===requests.current){setError(cause instanceof Error?cause.message:"History unavailable");setSales([]);}}
    finally{if(request===requests.current)setLoading(false);}
  },[selectedDates,activeRange]);
  useEffect(()=>{void loadSales();return()=>{requests.current++;};},[loadSales]);
  useEffect(()=>{
    let timer:ReturnType<typeof setTimeout>|undefined;
    const unsubscribe=subscribeHistoryFinancialChanges(event=>{
      for(const entry of listCache.current.values())if(historyChangeMatches(event,entry.dates))entry.expires=0;
      const relevant=historyChangeMatches(event,selectedDates);
      if(!relevant&&listMode!=="cancelled")return;
      if(relevant)setAnalytics(null);
      if(timer)clearTimeout(timer);timer=setTimeout(()=>{if(relevant)void loadSales(true);if(listMode==="cancelled")setCancelRefresh(value=>value+1);},350);
    });return()=>{unsubscribe();if(timer)clearTimeout(timer);};
  },[selectedDates,loadSales,listMode]);
  // Cancellation timestamps can precede the payment day. Fetch only lightweight log snapshots when this view is opened.
  useEffect(()=>{
    if(listMode!=="cancelled")return;
    setCancelSnapshots([]);setOpenCancelLogs([]);
    const request=++cancelRequests.current;
    void Promise.all([fetchOpenTableCancelLogs(activeRange.start,activeRange.end),fetchSales(activeRange.start,undefined,{activityOnly:true})]).then(([open,closed])=>{
      if(request!==cancelRequests.current)return;
      if(open.error||closed.error){setError(open.error?.message??closed.error?.message??"Cancellation logs unavailable");return;}
      setOpenCancelLogs(collectCancelledItemsFromOpenLogs(open.data));setCancelSnapshots(mapSalesResponse(closed.data));
    }).catch(cause=>{if(request===cancelRequests.current)setError(cause instanceof Error?cause.message:"Cancellation logs unavailable");});
    return()=>{cancelRequests.current++;};
  },[listMode,activeRange,cancelRefresh]);
  const basePeriodSales = useMemo(()=>sales.filter(sale=>
    sale.closedAt>=activeRange.start && sale.closedAt<=activeRange.end && !isCancelOnlyAuditSale(sale) && (paymentFilter==="all"||sale.paymentMethod===paymentFilter)
  ),[sales,paymentFilter,activeRange]);

  const attributeCounts = useMemo(
    () => countHistoryAttributeMatches(basePeriodSales),
    [basePeriodSales],
  );

  const filteredSales = useMemo(
    () => filterHistorySalesByAttributes(basePeriodSales, attributeFilters),
    [basePeriodSales, attributeFilters],
  );

  const activeFilterCount = activeHistoryFilterCount(attributeFilters);

  const toggleAttributeFilter = (key: HistoryAttributeFilterKey) => {
    setAttributeFilters((prev) => ({ ...prev, [key]: !prev[key] }));
    if (listMode !== "orders") setListMode("orders");
  };

  useEffect(() => {
    if (!filterMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (filterMenuRef.current && !filterMenuRef.current.contains(event.target as Node)) {
        setFilterMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setFilterMenuOpen(false);
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [filterMenuOpen]);

  const cancelledItems = useMemo(() => {
    const fromSales = collectCancelledItemsFromSales(cancelSnapshots.length ? cancelSnapshots : sales);
    const merged = mergeCancelledItemSources(fromSales, openCancelLogs);
    return filterCancelledItemsInRange(merged, activeRange);
  }, [sales, cancelSnapshots, openCancelLogs, activeRange]);

  useEffect(() => {
    setPage(1);
  }, [period, paymentFilter, attributeFilters, selectedDates, listMode]);

  const listLength = listMode === "cancelled" ? cancelledItems.length : filteredSales.length;
  const totalPages = Math.max(1, Math.ceil(listLength / HISTORY_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);

  const pagedSales = useMemo(() => {
    const start = (currentPage - 1) * HISTORY_PAGE_SIZE;
    return filteredSales.slice(start, start + HISTORY_PAGE_SIZE);
  }, [filteredSales, currentPage]);

  const pagedCancelled = useMemo(() => {
    const start = (currentPage - 1) * HISTORY_PAGE_SIZE;
    return cancelledItems.slice(start, start + HISTORY_PAGE_SIZE);
  }, [cancelledItems, currentPage]);

  const dateNavLocale = language === "cs" ? "cs-CZ" : language === "vi" ? "vi-VN" : "en-GB";

  const dayLabel = useMemo(() => {
    const date = venueWallTimeToUtc(selectedDates.from,"12:00");
    return date.toLocaleDateString(dateNavLocale, {
      timeZone: "Europe/Prague",
      weekday: "short",
      day: "numeric",
      month: "short",
      year: "numeric",
    });
  }, [selectedDates.from, dateNavLocale]);

  const showDayNav = period === "day";
  const isTodayAnchor = anchorDate === todayIsoDateInVenue();
  const showingCancelled = listMode === "cancelled";

  const jumpToToday = () => {
    setAnchorDate(todayIsoDateInVenue());
    setListMode("orders");
  };
  const shiftAnchor = (days: number) => {
    setAnchorDate((prev) => shiftIsoDate(prev, days));
  };

  const formatPeriodDate = (date: Date) => formatInVenueTz(date,dateNavLocale,{weekday:"short",day:"numeric",month:"short",year:"numeric"});
  const periodLabel =
    period === "custom" || period === "week" || period === "month"
      ? `${formatPeriodDate(activeRange.start)} – ${formatPeriodDate(activeRange.end)}`
      : formatPeriodDate(activeRange.start);

  const openSale = (sale: SaleRecord, editTip = false) => {
    setSelectedSale(sale);
    setOpenEditTip(editTip);
  };

  const closeModal = () => {
    setSelectedSale(null);
    setOpenEditTip(false);
  };

  const openSaleFromCancelled = async (row: CancelledItemRecord) => {
    if (!row.saleId) return;
    const sale=sales.find(s=>s.id===row.saleId);
    if(sale){openSale(sale);return;}
    const result=await fetchHistorySaleById(row.saleId);
    if(result.error){setError(result.error.message);return;}
    const record=mapSalesResponse(result.data?[result.data as unknown as SupabaseSaleRow]:[])[0];
    if(record)openSale(record);
  };
  const downloadHistory = async (excel:boolean) => {
    try{const {exportHistory}=await import("@/lib/history-export");await exportHistory(filteredSales,analytics,`history-${selectedDates.from}-${selectedDates.to}`,excel);}
    catch(cause){setError(cause instanceof Error?cause.message:"Export failed");}
  };

  return (
    <div className="flex h-full flex-col bg-background text-gray-900 dark:bg-gray-950 dark:text-gray-100">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-gray-200/80 bg-background px-2.5 py-1.5 sm:px-4 sm:py-2.5 lg:px-6 lg:py-4 dark:border-gray-800 dark:bg-gray-900">
        <div>
          <h1 className="text-sm font-semibold sm:text-base lg:text-lg text-gray-900 dark:text-gray-100">
            {translate("history")}
          </h1>
          <p className="mt-0.5 text-sm text-gray-500 dark:text-gray-400">{periodLabel}</p>
        </div>
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => publishHistoryFinancialChange({})}
            className="rounded-lg border border-gray-200 px-3 py-1.5 text-xs font-medium text-gray-700 dark:border-gray-700 dark:text-gray-300"
          >
            Refresh
          </button>
          <HeaderClockWithStatus />
        </div>
      </header>

      <div className="flex-1 overflow-auto p-2.5 sm:p-4 lg:p-6">
        <div className="mx-auto max-w-[1600px] space-y-4 sm:space-y-6">
          <section className="rounded-xl border border-gray-200 bg-white p-2.5 dark:border-gray-700 dark:bg-gray-800 sm:p-3">
            <div className="flex flex-wrap items-center gap-2">
              <p className="shrink-0 text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 sm:text-xs">
                {translate("date")}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                {PERIOD_OPTIONS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => {
                      setPeriod(option);
                      if (option === "day") {
                        setAnchorDate((prev) => prev || todayIsoDateInVenue());
                      }
                      if (option === "custom") {
                        setCustomFrom(anchorDate);
                        setCustomTo(anchorDate);
                      }
                    }}
                    className={filterButtonClass(period === option)}
                  >
                    {translate(PERIOD_LABEL_KEYS[option])}
                  </button>
                ))}
              </div>

              {showDayNav ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => shiftAnchor(-1)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
                    aria-label={translate("resPrevDay")}
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <div className="relative inline-flex items-center">
                    <button
                      type="button"
                      onClick={() => {
                        try {
                          datePickerInputRef.current?.showPicker();
                        } catch {
                          datePickerInputRef.current?.focus();
                        }
                      }}
                      className="inline-flex min-w-[9.5rem] cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-center text-xs font-semibold tabular-nums text-gray-900 shadow-2xs hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-800 sm:text-sm transition-colors"
                      title={translate("resPeriodDay")}
                    >
                      <Calendar className="h-3.5 w-3.5 shrink-0 text-gray-400 dark:text-gray-500" />
                      <span>{dayLabel}</span>
                    </button>
                    <input
                      ref={datePickerInputRef}
                      type="date"
                      value={anchorDate}
                      onChange={(event) => {
                        if (event.target.value) {
                          setAnchorDate(event.target.value);
                        }
                      }}
                      className="pointer-events-none absolute inset-0 h-full w-full opacity-0"
                      tabIndex={-1}
                      aria-label={translate("resPeriodDay")}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => shiftAnchor(1)}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
                    aria-label={translate("resNextDay")}
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={jumpToToday}
                    disabled={isTodayAnchor && !showingCancelled}
                    className={filterButtonClass(isTodayAnchor && !showingCancelled)}
                  >
                    {translate("resTodayJump")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setListMode(showingCancelled ? "orders" : "cancelled")}
                    className={filterButtonClass(showingCancelled)}
                  >
                    {translate("historyCancelledItems")}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setListMode(showingCancelled ? "orders" : "cancelled")}
                  className={filterButtonClass(showingCancelled)}
                >
                  {translate("historyCancelledItems")}
                </button>
              )}

              {period === "custom" ? (
                <div className="min-w-0 flex-1 sm:max-w-md">
                  <DateRangeInputs
                    from={customFrom}
                    to={customTo}
                    onFromChange={setCustomFrom}
                    onToChange={setCustomTo}
                  />
                </div>
              ) : null}
            </div>

            <div className="mt-2.5 flex flex-wrap items-center gap-2 pb-0.5">
              <p className="shrink-0 whitespace-nowrap text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                {translate("paymentMethod")}
              </p>
              <div className="flex shrink-0 flex-wrap gap-1.5">
                {PAYMENT_OPTIONS.map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setPaymentFilter(option)}
                    className={`${paymentFilterClass(paymentFilter === option, option)} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap`}
                  >
                    {option==="cash"&&<Banknote className="h-4 w-4" aria-hidden="true"/>}
                    {option==="card"&&<CreditCard className="h-4 w-4" aria-hidden="true"/>}
                    {translate(PAYMENT_LABEL_KEYS[option])}
                  </button>
                ))}
              </div>

              <div ref={filterMenuRef} className="relative flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  aria-expanded={filterMenuOpen}
                  aria-haspopup="menu"
                  onClick={() => setFilterMenuOpen((open) => !open)}
                  className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                    activeFilterCount > 0 || filterMenuOpen
                      ? "border-amber-500/60 bg-amber-500/15 text-amber-800 dark:border-[#C9A88B]/60 dark:bg-[#C9A88B]/15 dark:text-[#F5EDE4]"
                      : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 dark:hover:bg-gray-800"
                  }`}
                >
                  <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{translate("historyFiltersBtn")}</span>
                  {activeFilterCount > 0 && (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#C9A88B] px-1 text-[10px] font-bold text-[#0B0B0C]">
                      {activeFilterCount}
                    </span>
                  )}
                </button>

                {attributeFilters.discount && (
                  <button
                    type="button"
                    onClick={() => toggleAttributeFilter("discount")}
                    className="inline-flex items-center gap-1 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-700 dark:text-emerald-300"
                  >
                    <Percent className="h-3 w-3" aria-hidden="true" />
                    <span>{translate("historyFilterDiscount")}</span>
                    <X className="h-3 w-3 opacity-75" aria-hidden="true" />
                  </button>
                )}
                {attributeFilters.reservation && (
                  <button
                    type="button"
                    onClick={() => toggleAttributeFilter("reservation")}
                    className="inline-flex items-center gap-1 rounded-full border border-[#C9A88B]/40 bg-[#C9A88B]/15 px-2.5 py-1 text-xs font-medium text-[#8B6A4E] dark:text-[#E8D5C4]"
                  >
                    <CalendarCheck className="h-3 w-3" aria-hidden="true" />
                    <span>{translate("historyFilterReservation")}</span>
                    <X className="h-3 w-3 opacity-75" aria-hidden="true" />
                  </button>
                )}
                {attributeFilters.adjusted && (
                  <button
                    type="button"
                    onClick={() => toggleAttributeFilter("adjusted")}
                    className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-300"
                  >
                    <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                    <span>{translate("historyFilterAdjusted")}</span>
                    <X className="h-3 w-3 opacity-75" aria-hidden="true" />
                  </button>
                )}

                {filterMenuOpen && (
                  <div
                    role="menu"
                    aria-label={translate("historyFiltersBtn")}
                    className="absolute left-0 top-full z-40 mt-1.5 w-72 rounded-xl border border-gray-200 bg-white p-2 shadow-2xl dark:border-gray-700 dark:bg-gray-900"
                  >
                    <div className="mb-1.5 flex items-center justify-between px-2 py-1">
                      <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                        {translate("historyFiltersBtn")}
                      </span>
                      {activeFilterCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setAttributeFilters(DEFAULT_HISTORY_ATTRIBUTE_FILTERS)}
                          className="text-xs font-medium text-[#8B1E2D] hover:underline dark:text-[#C9A88B]"
                        >
                          {translate("historyFilterReset")}
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={attributeFilters.discount}
                      onClick={() => toggleAttributeFilter("discount")}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition ${
                        attributeFilters.discount
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : "text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-800"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Percent className="h-4 w-4 text-emerald-500" strokeWidth={2.5} aria-hidden="true" />
                        <span>{translate("historyFilterDiscount")}</span>
                      </span>
                      <span className="rounded-full bg-black/10 px-2 py-0.5 text-[11px] tabular-nums dark:bg-white/10">
                        {attributeCounts.discount}
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={attributeFilters.reservation}
                      onClick={() => toggleAttributeFilter("reservation")}
                      className={`mt-1 flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition ${
                        attributeFilters.reservation
                          ? "bg-[#C9A88B]/20 text-[#8B6A4E] dark:text-[#E8D5C4]"
                          : "text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-800"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <CalendarCheck className="h-4 w-4 text-[#C9A88B]" strokeWidth={2.2} aria-hidden="true" />
                        <span>{translate("historyFilterReservation")}</span>
                      </span>
                      <span className="rounded-full bg-black/10 px-2 py-0.5 text-[11px] tabular-nums dark:bg-white/10">
                        {attributeCounts.reservation}
                      </span>
                    </button>

                    <button
                      type="button"
                      role="menuitemcheckbox"
                      aria-checked={attributeFilters.adjusted}
                      onClick={() => toggleAttributeFilter("adjusted")}
                      className={`mt-1 flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-medium transition ${
                        attributeFilters.adjusted
                          ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                          : "text-gray-700 hover:bg-gray-100 dark:text-gray-200 dark:hover:bg-gray-800"
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <AlertTriangle className="h-4 w-4 text-amber-500" strokeWidth={2.5} aria-hidden="true" />
                        <span>{translate("historyFilterAdjusted")}</span>
                      </span>
                      <span className="rounded-full bg-black/10 px-2 py-0.5 text-[11px] tabular-nums dark:bg-white/10">
                        {attributeCounts.adjusted}
                      </span>
                    </button>
                  </div>
                )}
              </div>

              {!showingCancelled && <div className="ml-auto flex shrink-0 gap-2 pl-2">
                <button type="button" disabled={loading} className="min-h-10 rounded-lg border border-[#C9A88B]/30 px-3 text-sm text-[#DCC1A5] disabled:opacity-40" onClick={()=>void downloadHistory(false)}>CSV</button>
                <button type="button" disabled={loading} className="min-h-10 rounded-lg border border-[#C9A88B]/30 px-3 text-sm text-[#DCC1A5] disabled:opacity-40" onClick={()=>void downloadHistory(true)}>Excel</button>
              </div>}
            </div>
          </section>

          {!showingCancelled && <HistoryAnalyticsDashboard dates={selectedDates} payment={paymentFilter} monthComparison={period==="month"} sales={basePeriodSales} salesLoading={loading||!!error} menuItems={menuItems} onData={setAnalytics}/>}
          {showingCancelled && (
          <section className="rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-800">
            <p className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              {translate("historyCancelledItems")}
            </p>
            <p className="mt-2 text-3xl font-bold tabular-nums text-gray-900 dark:text-gray-100">
              {cancelledItems.length}
            </p>
          </section>
          )}


          {loading ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">{translate("loading")}</p>
          ) : error ? (
            <p className="text-sm text-red-600 dark:text-red-400">{error}</p>
          ) : showingCancelled ? (
            cancelledItems.length === 0 ? (
              <p className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-12 text-center text-sm text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400">
                {translate("historyCancelEmpty")}
              </p>
            ) : (
              <div className="space-y-3">
                {/* Mobile Cancelled Card View */}
                <div className="space-y-2 md:hidden">
                  {pagedCancelled.map((row) => (
                    <div
                      key={row.id}
                      className={`rounded-xl border border-gray-200 bg-white p-3 dark:border-gray-700 dark:bg-gray-800 ${
                        row.saleId ? "cursor-pointer active:scale-[0.99]" : ""
                      }`}
                      onClick={() => openSaleFromCancelled(row)}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-gray-900 px-2 py-0.5 text-xs font-bold leading-none text-white dark:bg-gray-100 dark:text-gray-900">
                            {row.tableLabel}
                          </span>
                          <span className="font-semibold text-gray-900 dark:text-gray-100 text-sm truncate">
                            {row.itemName}
                          </span>
                        </div>
                        <span className="text-sm font-bold tabular-nums text-rose-600 dark:text-rose-400 shrink-0">
                          {row.quantity}×
                        </span>
                      </div>
                      {row.reason && (
                        <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                          {translate("historyCancelledReason")}: {row.reason}
                        </p>
                      )}
                      <div className="mt-2 flex items-center justify-between border-t border-gray-100 pt-2 text-xs text-gray-500 dark:border-gray-700/60 dark:text-gray-400">
                        <span>{row.staffName} · {formatHistoryDateTime(row.cancelledAt, language)}</span>
                        <span
                          className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            row.source === "open"
                              ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                              : row.source === "voided"
                                ? "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200"
                                : "bg-gray-100 text-gray-700 dark:bg-gray-900 dark:text-gray-300"
                          }`}
                        >
                          {row.source === "open"
                            ? translate("historyCancelledSourceOpen")
                            : row.source === "voided"
                              ? translate("historyCancelledSourceVoided")
                              : translate("historyCancelledSourcePaid")}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Desktop/Tablet Table */}
                <div className="hidden md:block overflow-x-auto rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
                  <table className="w-full min-w-[880px] text-left text-sm">
                    <thead>
                      <tr className="border-b border-gray-200 text-xs uppercase tracking-wide text-gray-500 dark:border-gray-700 dark:text-gray-400">
                        <th className="px-4 py-3 font-semibold">{translate("historyCancelledAt")}</th>
                        <th className="px-4 py-3 font-semibold">{translate("table")}</th>
                        <th className="px-4 py-3 font-semibold">{translate("historyItems")}</th>
                        <th className="px-4 py-3 font-semibold text-right">{translate("historyCancelledQty")}</th>
                        <th className="px-4 py-3 font-semibold">{translate("staff")}</th>
                        <th className="px-4 py-3 font-semibold">{translate("historyCancelledReason")}</th>
                        <th className="px-4 py-3 font-semibold">{translate("historyCancelledBillStatus")}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pagedCancelled.map((row) => (
                        <tr
                          key={row.id}
                          className={`border-b border-gray-100 last:border-b-0 dark:border-gray-700/60 ${
                            row.saleId ? "cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-900/40" : ""
                          }`}
                          onClick={() => openSaleFromCancelled(row)}
                        >
                          <td className="px-4 py-3 tabular-nums text-gray-700 dark:text-gray-200">
                            {formatHistoryDateTime(row.cancelledAt, language)}
                          </td>
                          <td className="px-4 py-3">
                            <span className="inline-flex w-max shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-gray-900 px-2.5 py-1 text-sm font-bold leading-none text-white dark:bg-gray-100 dark:text-gray-900">
                              {row.tableLabel}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-medium text-gray-900 dark:text-gray-100">
                            {row.itemName}
                          </td>
                          <td className="px-4 py-3 text-right tabular-nums font-semibold text-gray-900 dark:text-gray-100">
                            {row.quantity}
                          </td>
                          <td className="px-4 py-3 text-gray-700 dark:text-gray-300">{row.staffName}</td>
                          <td className="px-4 py-3 text-gray-500 dark:text-gray-400">
                            {row.reason || "—"}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex rounded-full px-2 py-0.5 text-xs font-semibold ${
                                row.source === "open"
                                  ? "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                                  : row.source === "voided"
                                    ? "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200"
                                    : "bg-gray-100 text-gray-700 dark:bg-gray-900 dark:text-gray-300"
                              }`}
                            >
                              {row.source === "open"
                                ? translate("historyCancelledSourceOpen")
                                : row.source === "voided"
                                  ? translate("historyCancelledSourceVoided")
                                  : translate("historyCancelledSourcePaid")}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {totalPages > 1 ? (
                  <div className="flex items-center justify-between gap-3 text-sm text-gray-600 dark:text-gray-300">
                    <button
                      type="button"
                      disabled={currentPage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                      className="rounded-lg border border-gray-200 px-3 py-1.5 disabled:opacity-40 dark:border-gray-700"
                    >
                      {translate("resPrevDay")}
                    </button>
                    <span className="tabular-nums">
                      {currentPage} / {totalPages}
                    </span>
                    <button
                      type="button"
                      disabled={currentPage >= totalPages}
                      onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                      className="rounded-lg border border-gray-200 px-3 py-1.5 disabled:opacity-40 dark:border-gray-700"
                    >
                      {translate("resNextDay")}
                    </button>
                  </div>
                ) : null}
              </div>
            )
          ) : filteredSales.length === 0 ? (
            <p className="rounded-xl border border-dashed border-gray-300 bg-white px-6 py-12 text-center text-sm text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400">
              {sales.length === 0 ? translate("noHistory") : translate("historyNoResults")}
            </p>
          ) : (
            <div className="space-y-3">
              {/* Mobile Card View */}
              <div className="space-y-2.5 md:hidden">
                {pagedSales.map((sale) => {
                  const orderId = generateOrderNumber(sale.closedAt);
                  const isDeleted = Boolean(sale.deletedAt);
                  return (
                    <div
                      key={sale.id}
                      onClick={() => openSale(sale)}
                      className={`cursor-pointer rounded-xl border p-3 transition-colors active:scale-[0.99] ${
                        isDeleted
                          ? "border-red-300/60 bg-red-50/70 dark:border-red-900/60 dark:bg-red-950/20"
                          : "border-gray-200 bg-white hover:border-gray-300 dark:border-gray-700/80 dark:bg-gray-800/90 dark:hover:border-gray-600"
                      }`}
                    >
                      {isDeleted && (
                        <div className="mb-2 rounded bg-red-600 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-white">
                          − {translate("historyDeletedBanner")} · {translate("table")} {sale.tableLabel} · {orderId} · −{formatCzk(sale.grandTotal)}
                        </div>
                      )}

                      {/* Header: Table & Badges / Grand Total */}
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex min-w-0 items-center gap-1.5 flex-wrap">
                          <span className="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-gray-900 px-2 py-0.5 text-sm font-bold leading-none text-white dark:bg-gray-100 dark:text-gray-900">
                            {sale.tableLabel}
                          </span>
                          <SaleDiscountCodeBadges sale={sale} />
                          {saleHasHistoryAlert(sale) && (
                            <span title={translate("historyActivityAlert")} className="text-amber-500">
                              <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2.5} />
                            </span>
                          )}
                          {sale.discountAmount > 0 && (
                            <span title={translate("historyDiscountAlert")} className="text-emerald-600 dark:text-emerald-400">
                              <Percent className="h-4 w-4 shrink-0" strokeWidth={2.5} />
                            </span>
                          )}
                          {(sale.voucherDiscountAmount ?? 0) > 0 && (
                            <span title={translate("historyVoucherAlert")} className="text-amber-600 dark:text-amber-400">
                              <Ticket className="h-4 w-4 shrink-0" strokeWidth={2.5} />
                            </span>
                          )}
                          {sale.guestName && (
                            <span className="truncate text-xs text-gray-500 dark:text-gray-400">
                              · {sale.guestName}
                              {sale.visitSource === "phone_call" ? " (Phone)" : sale.visitSource ? " (Online)" : ""}
                            </span>
                          )}
                        </div>

                        <div className="shrink-0 text-right">
                          <span
                            className={`text-base font-bold tabular-nums ${
                              isDeleted
                                ? "text-red-600 line-through dark:text-red-400"
                                : "text-emerald-600 dark:text-emerald-400"
                            }`}
                          >
                            {isDeleted ? `−${formatCzk(sale.grandTotal)}` : formatCzk(sale.grandTotal)}
                          </span>
                        </div>
                      </div>

                      {/* Body: Items Preview */}
                      <div className="mt-2 text-sm">
                        <span className="font-semibold text-gray-900 dark:text-gray-100">
                          {itemCount(sale)} {translate("historyItems").toLowerCase()}
                        </span>
                        <span className="mx-1.5 text-gray-400">·</span>
                        <span className="text-xs text-gray-500 dark:text-gray-400">
                          {itemPreview(sale, 3)}
                        </span>
                      </div>

                      {/* Footer: Payment Method, Tip & Checkout Time */}
                      <div className="mt-2.5 flex items-center justify-between border-t border-gray-100 pt-2 text-xs text-gray-500 dark:border-gray-700/60 dark:text-gray-400">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`inline-flex whitespace-nowrap rounded-md px-2.5 py-0.5 text-xs font-semibold uppercase ${
                              sale.paymentMethod === "cash"
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                                : "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300"
                            }`}
                          >
                            {translate(sale.paymentMethod)}
                          </span>
                          {sale.tip > 0 && (
                            <span className="tabular-nums text-gray-600 dark:text-gray-300 text-xs font-medium">
                              Tip: {formatCzk(sale.tip)}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2">
                          <span className="tabular-nums text-xs text-gray-500 dark:text-gray-400">
                            {formatHistoryDateTime(sale.closedAt, language)}
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); openSale(sale); }}
                              className="inline-flex items-center justify-center rounded-lg border border-gray-200 p-1.5 text-gray-600 hover:bg-gray-50 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700"
                              title={translate("historyViewBill")}
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                            {canEditTip && !isDeleted && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); openSale(sale, true); }}
                                className="inline-flex items-center justify-center rounded-lg border border-blue-200 bg-blue-50 p-1.5 text-blue-700 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-300"
                                title={translate("editTipAndPayment")}
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Desktop/Tablet Table View */}
              <div className="hidden md:block overflow-x-auto rounded-xl border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800">
                <table className="w-full text-left text-sm table-fixed min-w-[920px]">
                  <colgroup>
                    <col className="w-[11%]" />
                    <col className="w-[20%]" />
                    <col className="w-[9%]" />
                    <col className="w-[12%]" />
                    <col className="w-[8%]" />
                    <col className="w-[12%]" />
                    <col className="w-[11%]" />
                    <col className="w-[11%]" />
                    <col className="w-[6%]" />
                  </colgroup>
                  <thead>
                    <tr className="border-b border-gray-200 text-xs uppercase tracking-wider text-gray-500 dark:border-gray-700 dark:text-gray-400">
                      <th className="px-3.5 py-3 font-semibold lg:px-4">{translate("table")}</th>
                      <th className="px-3.5 py-3 font-semibold lg:px-4">{translate("historyItems")}</th>
                      <th className="px-3.5 py-3 font-semibold lg:px-4">{translate("payment")}</th>
                      <th className="px-3.5 py-3 font-semibold text-right lg:px-4">{translate("totalExclTip")}</th>
                      <th className="px-3.5 py-3 font-semibold text-right lg:px-4">{translate("tips")}</th>
                      <th className="px-3.5 py-3 font-semibold text-right lg:px-4">{translate("grandTotal")}</th>
                      <th className="px-3.5 py-3 font-semibold lg:px-4">{translate("historyGuestArrived")}</th>
                      <th className="px-3.5 py-3 font-semibold lg:px-4">{translate("historyGuestCheckout")}</th>
                      <th className="px-3.5 py-3 font-semibold lg:px-4"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {pagedSales.map((sale) => {
                      const orderId = generateOrderNumber(sale.closedAt);
                      const isDeleted = Boolean(sale.deletedAt);
                      const colCount = 9;
                      return (
                        <Fragment key={sale.id}>
                          {isDeleted && (
                            <tr className="bg-red-600 text-white">
                              <td colSpan={colCount} className="px-4 py-2 text-xs font-bold uppercase tracking-wide">
                                − {translate("historyDeletedBanner")} · {translate("table")}{" "}
                                {sale.tableLabel} · {orderId} · −{formatCzk(sale.grandTotal)}
                              </td>
                            </tr>
                          )}
                          <tr
                            onClick={() => openSale(sale)}
                            className={`border-b border-gray-100 last:border-b-0 cursor-pointer hover:bg-gray-50/80 dark:border-gray-700/60 dark:hover:bg-gray-900/40 transition-colors ${
                              isDeleted
                                ? "bg-red-50/80 text-red-800 line-through decoration-red-400 dark:bg-red-950/30 dark:text-red-200"
                                : ""
                            }`}
                          >
                          <td className="px-3.5 py-3 lg:px-4">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-lg bg-gray-900 px-2.5 py-1 text-sm font-bold leading-none text-white dark:bg-gray-100 dark:text-gray-900">
                                {sale.tableLabel}
                              </span>
                              <SaleDiscountCodeBadges sale={sale} />
                              {saleHasHistoryAlert(sale) && (
                                <span
                                  title={translate("historyActivityAlert")}
                                  className="inline-flex shrink-0 text-amber-500"
                                  aria-label={translate("historyActivityAlert")}
                                >
                                  <AlertTriangle className="h-4 w-4" strokeWidth={2.5} />
                                </span>
                              )}
                              {sale.discountAmount > 0 && (
                                <span
                                  title={translate("historyDiscountAlert")}
                                  className="inline-flex shrink-0 text-emerald-600 dark:text-emerald-400"
                                  aria-label={translate("historyDiscountAlert")}
                                >
                                  <Percent className="h-4 w-4" strokeWidth={2.5} />
                                </span>
                              )}
                              {(sale.voucherDiscountAmount ?? 0) > 0 && (
                                <span
                                  title={translate("historyVoucherAlert")}
                                  className="inline-flex shrink-0 text-amber-600 dark:text-amber-400"
                                  aria-label={translate("historyVoucherAlert")}
                                >
                                  <Ticket className="h-4 w-4" strokeWidth={2.5} />
                                </span>
                              )}
                            </div>
                            {sale.guestName && (
                              <p className="mt-1 truncate text-xs text-gray-500 dark:text-gray-400">
                                {sale.guestName}
                                {sale.visitSource === "phone_call"
                                  ? " · Phone"
                                  : sale.visitSource
                                    ? " · Online"
                                    : ""}
                              </p>
                            )}
                          </td>
                          <td className="px-3.5 py-3 lg:px-4">
                            <p className="truncate text-sm font-semibold text-gray-900 dark:text-gray-100">
                              {itemCount(sale)} {translate("historyItems").toLowerCase()}
                            </p>
                            <p className="mt-0.5 truncate text-xs text-gray-500 dark:text-gray-400">
                              {itemPreview(sale)}
                            </p>
                          </td>
                          <td className="px-3.5 py-3 lg:px-4">
                            <span
                              className={`inline-flex whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-semibold uppercase ${
                                sale.paymentMethod === "cash"
                                ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300"
                                : "bg-blue-100 text-blue-800 dark:bg-blue-950 dark:text-blue-300"
                            }`}
                          >
                            {translate(sale.paymentMethod)}
                          </span>
                        </td>
                        <td className="px-3.5 py-3 text-right whitespace-nowrap tabular-nums text-sm font-medium text-gray-700 dark:text-gray-300 lg:px-4">
                          {formatCzk(saleNetTotal(sale))}
                        </td>
                        <td className="px-3.5 py-3 text-right whitespace-nowrap tabular-nums text-sm text-gray-600 dark:text-gray-400 lg:px-4">
                          {sale.tip > 0 ? formatCzk(sale.tip) : "—"}
                        </td>
                        <td className="px-3.5 py-3 text-right whitespace-nowrap tabular-nums lg:px-4">
                          <span className={`text-base font-bold ${isDeleted ? "text-red-600 dark:text-red-400 line-through" : "text-emerald-600 dark:text-emerald-400"}`}>
                            {isDeleted ? `−${formatCzk(sale.grandTotal)}` : formatCzk(sale.grandTotal)}
                          </span>
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap tabular-nums text-sm text-gray-600 dark:text-gray-300 lg:px-4">
                          {formatHistoryDateTime(resolveGuestSeatedAt(sale), language)}
                        </td>
                        <td className="px-3.5 py-3 whitespace-nowrap tabular-nums text-sm text-gray-600 dark:text-gray-300 lg:px-4">
                          {formatHistoryDateTime(sale.closedAt, language)}
                        </td>
                        <td className="px-3.5 py-3 lg:px-4">
                          <div className="flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={(e) => { e.stopPropagation(); openSale(sale); }}
                              className="inline-flex items-center justify-center rounded-lg border border-gray-200 p-1.5 text-gray-600 hover:bg-gray-100 hover:text-gray-900 dark:border-gray-600 dark:text-gray-300 dark:hover:bg-gray-700 dark:hover:text-white"
                              title={translate("historyViewBill")}
                            >
                              <Eye className="h-4 w-4" />
                            </button>
                            {canEditTip && !isDeleted && (
                              <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); openSale(sale, true); }}
                                className="inline-flex items-center justify-center rounded-lg border border-blue-200 bg-blue-50 p-1.5 text-blue-700 hover:bg-blue-100 dark:border-blue-900 dark:bg-blue-950 dark:text-blue-300 dark:hover:bg-blue-900"
                                title={translate("editTipAndPayment")}
                              >
                                <Pencil className="h-4 w-4" />
                              </button>
                            )}
                          </div>
                        </td>
                        </tr>
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {filteredSales.length > HISTORY_PAGE_SIZE ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white px-3 py-2.5 sm:px-4 sm:py-3 dark:border-gray-700 dark:bg-gray-800">
                <p className="text-xs sm:text-sm text-gray-600 dark:text-gray-300">
                  {translate("historyPageOf")
                    .replace("{page}", String(currentPage))
                    .replace("{total}", String(totalPages))}
                  <span className="ml-1 sm:ml-2 text-[11px] sm:text-xs text-gray-500 dark:text-gray-400">
                    ({translate("historyPageShowing")
                      .replace("{from}", String((currentPage - 1) * HISTORY_PAGE_SIZE + 1))
                      .replace(
                        "{to}",
                        String(Math.min(currentPage * HISTORY_PAGE_SIZE, filteredSales.length)),
                      )
                      .replace("{count}", String(filteredSales.length))}
                    )
                  </span>
                </p>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setPage((prev) => Math.max(1, Math.min(prev, totalPages) - 1))}
                    disabled={currentPage <= 1}
                    className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1 sm:px-3 sm:py-1.5 text-xs font-medium text-gray-700 enabled:hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:text-gray-200 dark:enabled:hover:bg-gray-700"
                  >
                    <ChevronLeft className="h-4 w-4" />
                    <span className="hidden sm:inline">{translate("historyPrevPage")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setPage((prev) => Math.min(totalPages, Math.min(prev, totalPages) + 1))}
                    disabled={currentPage >= totalPages}
                    className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1 sm:px-3 sm:py-1.5 text-xs font-medium text-gray-700 enabled:hover:bg-gray-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-gray-600 dark:text-gray-200 dark:enabled:hover:bg-gray-700"
                  >
                    <span className="hidden sm:inline">{translate("historyNextPage")}</span>
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ) : null}
            </div>
          )}
        </div>
      </div>

      {selectedSale && (
        <OrderHistoryModal
          sale={selectedSale}
          menuItems={menuItems}
          initialEditTip={openEditTip}
          onClose={closeModal}
          onUpdated={(updated) => {
            setSales((prev) => prev.map((row) => row.id===updated.id?{...updated,
              referralCodeId:updated.referralCodeId??row.referralCodeId,referralCode:updated.referralCode??row.referralCode,
              referralPartner:updated.referralPartner??row.referralPartner,referralDiscountPercent:updated.referralDiscountPercent??row.referralDiscountPercent,
              referralDiscountAmount:updated.referralDiscountAmount??row.referralDiscountAmount}:row));
            publishHistoryFinancialChange({closedAt:updated.closedAt.toISOString(),saleId:updated.id});
            onSaleUpdated?.(updated);
          }}
          onDeleted={(deletedId, deletedAt) => {
            setSales((prev) =>
              prev.map((row) =>
                row.id === deletedId ? { ...row, deletedAt: deletedAt ?? new Date() } : row,
              ),
            );
            publishHistoryFinancialChange({closedAt:selectedSale.closedAt.toISOString(),saleId:deletedId});
            closeModal();
          }}
        />
      )}
    </div>
  );
}
