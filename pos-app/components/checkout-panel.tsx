"use client";

import { useEetCheckout } from "@/hooks/use-eet-checkout";

import { useEffect, useLayoutEffect, useMemo, useRef, useState, useCallback } from "react";
import { ArrowLeft, ArrowRight, Banknote, Calculator, Coins, CreditCard, Printer, SlidersHorizontal } from "lucide-react";
import { FloatingCalculator } from "@/components/floating-calculator";
import {
  NumericInputField,
  type NumericInputFieldHandle,
} from "@/components/numeric-input-field";
import {
  CHECKOUT_PERCENT_PRESETS,
  PercentPresetButtons,
} from "@/components/percent-preset-buttons";
import { VoucherScanFab } from "@/components/voucher-scan-fab";
import { useApp } from "@/contexts/app-context";
import { useReceiptPrint } from "@/contexts/receipt-print-context";
import { useSettings } from "@/contexts/settings-context";
import {
  calcTipFromPercent,
  lineTotal,
  mergeCheckoutLines,
  remainingLines,
  scaleOrdersForEqualSplit,
  ordersFromLines,
  type CheckoutLine,
  type CheckoutSubmitPayload,
  type DiscountType,
  type EqualAdjustScope,
  type SplitMode,
} from "@/lib/checkout-calculations";
import { formatEurFromCzk } from "@/lib/currency";
import { formatPosPrice, priceDisplayOptionsFromSettings } from "@/lib/price-display";
import { buildReceiptLines } from "@/lib/receipt-calculations";
import { buildCfdCheckoutPayload, type CfdCheckoutPayload } from "@/lib/cfd-display";
import { buildCfdTipChoices, canApplyCfdTip, cfdTipAmount, newCfdTipId, type CfdTipOffer, type CfdTipRequest } from "@/lib/cfd-tip";
import { acknowledgeCfdTip, subscribeCfdTipRequests } from "@/lib/cfd-tip-channel";
import { buildReferralCheckoutTotals, referralAvailable, referralBillSubtotal, type ReferralQuote } from "@/lib/referrals";
import { getReferralQuoteAction, removeCheckoutReferralAction } from "@/src/lib/referral-actions";
import { playPaymentSuccessSound } from "@/lib/notification-sound";
import {
  clearEqualSplitSession,
  loadEqualSplitSession,
  persistEqualSplitSession,
} from "@/lib/equal-split-session";
import {
  clearItemSplitSession,
  loadItemSplitSession,
  persistItemSplitSession,
} from "@/lib/item-split-session";
import type { MenuItem, OrderItem, PaymentMethod } from "@/lib/types";
import type { VoucherCode } from "@/lib/voucher";
import { cacheFloorBillPricing, floorBillItemKey, releaseFloorBillPricing } from "@/lib/floor-bill-preview";
import { filterButtonClass } from "@/lib/theme-classes";

type CheckoutPanelView = "main" | "split";
type AdjustmentMode = "tip" | "discount" | null;
type SplitTipCarry = {
  /** Whole-bill tip in CZK. */
  amount: number;
  /** Bill after discount the tip was taken from. */
  base: number;
  /** Set when the tip was chosen as a percentage. */
  percent: number | null;
};
type SplitPhase = "pick-items" | "checkout";

export type AppliedCheckoutVoucher = { code: string; denominationCzk: number };

interface CheckoutPanelProps {
  lines: CheckoutLine[];
  orderSummary: OrderItem[];
  menuItems: MenuItem[];
  tableLabel?: string;
  tableId?: string;
  billVisitKey?: string | null;
  isSaving?: boolean;
  customerTippingEnabled?: boolean;
  /** Return false on a failed payment; keep the draft and split position unchanged. */
  onCheckout: (payload: CheckoutSubmitPayload) => void | false | Promise<void | false>;
  onCfdUpdate?: (payload: CfdCheckoutPayload) => void;
  confirmLabel?: string;
  className?: string;
  sessionResetKey?: number;
  /** Restore in-progress equal-split after reopening payment. */
  initialEqualPaymentsMade?: number;
  initialEqualSplitCount?: number;
  /** Gift vouchers applied to this table (redeemed after payment succeeds). */
  appliedVouchers?: AppliedCheckoutVoucher[];
  onRemoveVoucher?: (code: string) => void;
  applyVoucherCode?: (
    code: string,
    tableId?: string,
    tableLabel?: string,
  ) => Promise<{ error: string | null; code?: VoucherCode }>;
  onVoucherApplied?: (code: VoucherCode) => void;
  onOpenVouchersTab?: () => void;
}

function groupSplitBillLines(lines: CheckoutLine[]) {
  const groups = new Map<string, { key: string; first: CheckoutLine; quantity: number; total: number }>();
  for (const line of lines) {
    const key = JSON.stringify([line.menuItemId, line.name, line.price, line.originalPrice,
      line.notes, line.notesTranslated, line.station, line.itemType, line.taxGroup,
      line.modifiers, line.selectedAddons]);
    const group = groups.get(key);
    if (group) {
      group.quantity += line.quantity;
      group.total += lineTotal(line);
    } else {
      groups.set(key, { key, first: line, quantity: line.quantity, total: lineTotal(line) });
    }
  }
  return [...groups.values()];
}

function SummaryRow({
  label,
  value,
  emphasize,
  highlight,
  large,
}: {
  label: string;
  value: string;
  emphasize?: boolean;
  highlight?: boolean;
  large?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-3 ${
        large ? "text-base" : emphasize ? "text-sm font-bold" : "text-sm"
      } ${highlight ? "text-emerald-700 dark:text-emerald-400" : ""}`}
    >
      <span className={emphasize || large ? "text-gray-900 dark:text-gray-100" : "text-gray-500 dark:text-gray-400"}>
        {label}
      </span>
      <span
        className={`shrink-0 tabular-nums ${
          large ? "text-xl font-bold" : emphasize ? "text-lg text-gray-900 dark:text-gray-100" : "font-medium text-gray-800 dark:text-gray-200"
        }`}
      >
        {value}
      </span>
    </div>
  );
}

export function CheckoutPanel({
  lines,
  orderSummary,
  menuItems,
  tableLabel,
  tableId,
  billVisitKey = null,
  isSaving = false,
  customerTippingEnabled = true,
  onCheckout,
  onCfdUpdate,
  confirmLabel,
  className = "",
  sessionResetKey = 0,
  initialEqualPaymentsMade = 0,
  initialEqualSplitCount = 0,
  appliedVouchers = [],
  onRemoveVoucher,
  applyVoucherCode,
  onVoucherApplied,
  onOpenVouchersTab,
}: CheckoutPanelProps) {
  const { translate, staff, currentStaffUser } = useApp();
  const { printProvisionalBill } = useReceiptPrint();
  const { settings } = useSettings();
  const eet = useEetCheckout(tableId, sessionResetKey);
  const priceOptions = useMemo(
    () => priceDisplayOptionsFromSettings(settings),
    [settings],
  );
  const displayPrice = useCallback(
    (amount: number) => formatPosPrice(amount, priceOptions),
    [priceOptions],
  );
  const displayCzkOnly = useCallback(
    (amount: number) => formatPosPrice(amount, { enableRounding: priceOptions.enableRounding }),
    [priceOptions],
  );
  const eurSecondary = useCallback(
    (amount: number) =>
      priceOptions.showEur
        ? formatEurFromCzk(amount, priceOptions.eurRate)
        : null,
    [priceOptions],
  );

  const customAmountRef = useRef<NumericInputFieldHandle>(null);
  const cashGivenRef = useRef<NumericInputFieldHandle>(null);

  const referralContext = `${tableId ?? ""}:${sessionResetKey}`;
  const [referralState, setReferralState] = useState<{context:string;data:ReferralQuote|null;error:string|null;scopeNotice?:string}>({context:"",data:null,error:null});
  const [referralRetry, setReferralRetry] = useState(0);
  const referralRequest = useRef(0);
  const currentReferralContext = useRef(referralContext);
  currentReferralContext.current = referralContext;
  const [referralRemoving, setReferralRemoving] = useState(false);
  const [removeReferralDraft, setRemoveReferralDraft] = useState<{ context: string; reason: string } | null>(null);
  const [referralOverride, setReferralOverride] = useState<{context:string;percent:number;reason:string}|null>(null);
  const [overridePercent, setOverridePercent] = useState("");
  const [overrideReason, setOverrideReason] = useState("");
  const [successfulReferralPayments,setSuccessfulReferralPayments]=useState(0);
  const [referralPaymentKey, setReferralPaymentKey] = useState(newCfdTipId);
  const referralQuote = referralState.context === referralContext ? referralState.data : null;
  const referralLoading = referralRemoving || Boolean(tableId && referralState.context !== referralContext);
  const referralError = referralState.context === referralContext ? referralState.error : null;
  const referralIsAvailable = referralQuote ? referralAvailable(referralQuote, referralBillSubtotal(lines)) : false;
  const effectiveOverride = referralOverride?.context === referralContext && referralQuote?.discountAllowed !== false ? referralOverride : null;
  const referralPercent = effectiveOverride?.percent ?? (referralIsAvailable ? referralQuote?.discountPercent ?? 0 : 0);
  const canOverrideReferral = currentStaffUser?.role === "admin" || currentStaffUser?.role === "manager";
  const canRemoveReferral = ["admin", "manager", "cashier", "server"].includes(currentStaffUser?.role ?? "");
  useEffect(() => {
    if (!tableId) return;
    let cancelled = false;
    const request = ++referralRequest.current;
    void getReferralQuoteAction(tableId).then(result => {
      if(!cancelled && request === referralRequest.current) setReferralState({context:referralContext,...result});
    }).catch(() => {
      if(!cancelled && request === referralRequest.current) setReferralState({context:referralContext,data:null,error:"Unable to load referral. Please retry."});
    });
    return () => { cancelled=true; };
  }, [tableId,referralContext,referralRetry]);

  const [guestTip, setGuestTip] = useState<CfdTipRequest | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const paymentInFlight = useRef(false);
  const acceptedTipRequest = useRef<string | null>(null);
  const [tipSelectionVersion, setTipSelectionVersion] = useState(0);
  const acknowledgedTipRequest = useRef<string | null>(null);
  const [panelView, setPanelView] = useState<CheckoutPanelView>("main");
  const [splitPhase, setSplitPhase] = useState<SplitPhase>("checkout");
  const [adjustmentMode, setAdjustmentMode] = useState<AdjustmentMode>(null);
  const [discountType, setDiscountType] = useState<DiscountType>("percent");
  const [discountValue, setDiscountValue] = useState(0);
  const [discountPreset, setDiscountPreset] = useState<number | null>(null);
  const [tipMode, setTipMode] = useState<"preset" | "custom">("custom");
  const [tipPreset, setTipPreset] = useState<number | null>(null);
  const [customTip, setCustomTip] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>("card");
  const [cashGiven, setCashGiven] = useState("");
  const [roundUpTotal, setRoundUpTotal] = useState("");
  const [splitMode, setSplitMode] = useState<SplitMode>("total");
  const [equalAdjustScope, setEqualAdjustScope] = useState<EqualAdjustScope>("person");
  const [splitCountInput, setSplitCountInput] = useState("2");
  const [calculatorOpen, setCalculatorOpen] = useState(false);
  const splitCount = useMemo(() => {
    const trimmed = splitCountInput.trim();
    if (!trimmed) return 2;
    const parsed = Number(trimmed);
    if (Number.isNaN(parsed)) return 2;
    return Math.min(20, Math.max(2, Math.floor(parsed)));
  }, [splitCountInput]);
  const [selectedLineIds, setSelectedLineIds] = useState<string[]>([]);
  const [localError, setLocalError] = useState<string | null>(null);
  const [printReceipt, setPrintReceipt] = useState(settings.autoPrintOnPayment);
  const [explicitTipMethod, setExplicitTipMethod] = useState<PaymentMethod | null>(null);
  const [isAdjustingTipMethod, setIsAdjustingTipMethod] = useState(false);
  const splitSessionRef = useRef<{ active: boolean; mode: SplitMode; count: number }>({
    active: false,
    mode: "items",
    count: 2,
  });
  const [equalPaymentsMade, setEqualPaymentsMade] = useState(0);
  /**
   * Tip agreed on the full bill before staff pressed Split Bill (guest % on the
   * client screen, a staff tip, or change kept from Amount Given). Re-applied to
   * every split payment so the tip is not lost when the bill is divided.
   */
  const [splitTipCarry, setSplitTipCarry] = useState<SplitTipCarry | null>(null);
  const linesRef = useRef(lines);
  linesRef.current = lines;

  useEffect(() => {
    setPrintReceipt(settings.autoPrintOnPayment);
  }, [settings.autoPrintOnPayment]);

  const resetPaymentAdjustments = useCallback(() => {
    setGuestTip(null);
    setDiscountValue(0);
    setDiscountPreset(null);
    setCustomTip(0);
    setExplicitTipMethod(null);
    setIsAdjustingTipMethod(false);
    setTipPreset(null);
    setTipMode("custom");
    setAdjustmentMode(null);
    setRoundUpTotal("");
    setExplicitTipMethod(null);
  }, []);

  const clearCashOnly = useCallback(() => {
    setGuestTip(null);
    setCashGiven("");
    setRoundUpTotal("");
    setAdjustmentMode(null);
  }, []);

  const applySplitTipCarry = useCallback((carry: SplitTipCarry | null, mode: "equal" | "items") => {
    if (!carry) return;
    setTipSelectionVersion((version) => version + 1);
    setGuestTip(null);
    setCashGiven("");
    setRoundUpTotal("");
    if (mode === "equal") {
      // Whole-bill tip, divided equally between guests.
      setEqualAdjustScope("bill");
      if (carry.percent !== null) {
        setTipMode("preset");
        setTipPreset(carry.percent);
        setCustomTip(0);
      } else {
        setTipMode("custom");
        setTipPreset(null);
        setCustomTip(carry.amount);
      }
      return;
    }
    // Pay by item: each share tips the same rate as the whole bill.
    const percent = carry.percent ?? (carry.base > 0 ? (carry.amount / carry.base) * 100 : 0);
    setTipMode(percent > 0 ? "preset" : "custom");
    setTipPreset(percent > 0 ? percent : null);
    setCustomTip(0);
  }, []);

  const resetCheckoutForm = useCallback(() => {
    setReferralPaymentKey(newCfdTipId());
    setSuccessfulReferralPayments(0);
    setReferralOverride(null);
    const currentLines = linesRef.current;
    setSelectedLineIds(currentLines.map((line) => line.lineId));
    resetPaymentAdjustments();
    setPaymentMethod("card");
    setCashGiven("");
    setLocalError(null);
    setEqualAdjustScope("person");
    setSplitTipCarry(null);

    const storedEqual = loadEqualSplitSession(tableId);
    const resumeEqual =
      (initialEqualPaymentsMade > 0 &&
        initialEqualSplitCount > initialEqualPaymentsMade) ||
      (storedEqual != null &&
        storedEqual.paymentsMade > 0 &&
        storedEqual.splitCount > storedEqual.paymentsMade);

    if (resumeEqual) {
      const paymentsMade = Math.max(initialEqualPaymentsMade, storedEqual?.paymentsMade ?? 0);
      const count = Math.max(initialEqualSplitCount, storedEqual?.splitCount ?? 0);
      setSplitCountInput(String(count));
      setSplitMode("equal");
      setSplitPhase("checkout");
      setPanelView("split");
      setEqualPaymentsMade(paymentsMade);
      splitSessionRef.current = { active: true, mode: "equal", count };
      clearItemSplitSession(tableId);

      if (storedEqual && storedEqual.splitCount === count) {
        setEqualAdjustScope(storedEqual.equalAdjustScope);
        if (storedEqual.equalAdjustScope === "bill") {
          setDiscountType(storedEqual.discountType);
          setDiscountValue(storedEqual.discountValue);
          setDiscountPreset(storedEqual.discountPreset);
          setTipMode(storedEqual.tipMode);
          setTipPreset(storedEqual.tipPreset);
          setCustomTip(storedEqual.customTip);
        }
      }
      return;
    }

    const storedItems = loadItemSplitSession(tableId);
    if (storedItems?.active) {
      clearEqualSplitSession(tableId);
      setSplitCountInput("2");
      setSplitMode("items");
      setSplitPhase("pick-items");
      setPanelView("split");
      setEqualPaymentsMade(0);
      setSelectedLineIds([]);
      splitSessionRef.current = { active: true, mode: "items", count: 2 };
      return;
    }

    clearEqualSplitSession(tableId);
    clearItemSplitSession(tableId);
    setSplitCountInput("2");
    setSplitMode("total");
    setSplitPhase("checkout");
    setPanelView("main");
    setEqualPaymentsMade(0);
    splitSessionRef.current = { active: false, mode: "total", count: 2 };
  }, [
    resetPaymentAdjustments,
    initialEqualPaymentsMade,
    initialEqualSplitCount,
    tableId,
  ]);

  useEffect(() => {
    resetCheckoutForm();
  }, [sessionResetKey, resetCheckoutForm]);

  useEffect(() => {
    if (splitMode !== "total") {
      splitSessionRef.current = { active: true, mode: splitMode, count: splitCount };
    }
  }, [splitMode, splitCount]);

  useEffect(() => {
    const session = splitSessionRef.current;
    const lineIds = lines.map((line) => line.lineId);

    if (!session.active || session.mode === "total") {
      setSelectedLineIds(lineIds);
      return;
    }

    setSplitMode(session.mode);
    setSplitCountInput(String(session.count));
    setPanelView("split");
    setSplitPhase(session.mode === "items" ? "pick-items" : "checkout");
    if (session.mode === "items") {
      // Keep current picks that still exist; drop paid/removed lines only.
      setSelectedLineIds((prev) => prev.filter((id) => lineIds.includes(id)));
    } else {
      setSelectedLineIds(lineIds);
    }
    setCashGiven("");
    setRoundUpTotal("");
    setLocalError(null);
  }, [lines]);

  const menuById = useMemo(() => new Map(menuItems.map((item) => [item.id, item])), [menuItems]);

  const summaryRows = useMemo(
    () => buildReceiptLines(orderSummary, menuById),
    [orderSummary, menuById],
  );

  const handleSplitModeChange = (mode: "equal" | "items") => {
    if (equalPaymentsMade > 0) return;
    setSplitMode(mode);
    applySplitTipCarry(splitTipCarry, mode);
    if (mode === "equal") {
      clearItemSplitSession(tableId);
      setSelectedLineIds(lines.map((line) => line.lineId));
      setSplitPhase("checkout");
      return;
    }
    persistItemSplitSession(tableId);
    clearEqualSplitSession(tableId);
    setSelectedLineIds([]);
    setSplitPhase("pick-items");
  };

  const exitSplitToMain = () => {
    // Don't abandon an in-progress equal split back to full-bill pay.
    if (equalPaymentsMade > 0 && splitMode === "equal") return;
    clearItemSplitSession(tableId);
    if (splitTipCarry) {
      // Back to one payment: restore the whole-bill tip.
      setTipSelectionVersion((version) => version + 1);
      setGuestTip(null);
      setCashGiven("");
      setRoundUpTotal("");
      setEqualAdjustScope("person");
      if (splitTipCarry.percent !== null) {
        setTipMode("preset");
        setTipPreset(splitTipCarry.percent);
        setCustomTip(0);
      } else {
        setTipMode("custom");
        setTipPreset(null);
        setCustomTip(splitTipCarry.amount);
      }
      setSplitTipCarry(null);
    }
    setPanelView("main");
    setSplitMode("total");
    setSplitPhase("checkout");
    setSelectedLineIds(lines.map((line) => line.lineId));
    splitSessionRef.current = { active: false, mode: "total", count: splitCount };
  };

  useEffect(() => {
    if (splitMode === "items") {
      setSelectedLineIds([]);
    } else {
      setSelectedLineIds(linesRef.current.map((line) => line.lineId));
    }
    // Only react to mode changes — refreshing remaining lines must not wipe a mid-pick selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [splitMode]);

  const floorBillOwner = useRef(Symbol("checkout-pricing"));
  const floorBillItemsKey = useMemo(() => floorBillItemKey(orderSummary), [orderSummary]);
  useEffect(() => {
    if (!tableId || referralLoading || referralError) return;
    cacheFloorBillPricing(tableId, {
      owner: floorBillOwner.current, visitKey: billVisitKey, itemKey: floorBillItemsKey,
      quote: referralQuote,
      overridePercent: splitMode === "total" || (splitMode === "equal" && equalAdjustScope === "bill") ? effectiveOverride?.percent : undefined,
      discountType, discountValue: splitMode === "total" || (splitMode === "equal" && equalAdjustScope === "bill") ? discountValue : 0,
    });
  }, [tableId, billVisitKey, floorBillItemsKey, referralLoading, referralError, referralQuote, effectiveOverride, discountType, discountValue, splitMode, equalAdjustScope]);
  useEffect(() => {
    const owner = floorBillOwner.current;
    return () => { if (tableId) releaseFloorBillPricing(tableId, owner); };
  }, [tableId, billVisitKey]);

  const baseTotals = useMemo(
    () =>
      buildReferralCheckoutTotals({
        referralPercent,
        lines,
        discountType,
        discountValue,
        tip: 0,
        splitMode,
        splitCount,
        selectedLineIds,
        allLines: lines,
        enablePriceRounding: settings.enablePriceRounding,
        equalAdjustScope,
      }),
    [
      lines,
      discountType,
      discountValue,
      referralPercent,
      splitMode,
      splitCount,
      selectedLineIds,
      settings.enablePriceRounding,
      equalAdjustScope,
    ],
  );

  // Only a draft belonging to this exact bill/guest can affect checkout totals.
  // Vouchers are tender: the tip base stays after discount, before voucher credit.
  const tipContext = JSON.stringify([
    tableId, sessionResetKey, splitMode, splitCount, splitPhase, panelView,
    equalPaymentsMade, equalAdjustScope, discountType, discountValue,
    settings.enablePriceRounding, referralPercent,
    lines.map((line) => [line.lineId, line.price, line.quantity]),
    selectedLineIds, appliedVouchers,
  ]);
  const tipSession = useMemo(() => ({ key: tipContext, id: newCfdTipId() }), [tipContext]);
  const customerSelection = guestTip?.sessionId === tipSession.id ? guestTip : null;
  const customerTipBase = baseTotals.tipBase /
    (splitMode === "equal" && equalAdjustScope === "bill" ? splitCount : 1);
  const selectedGuestTip = customerSelection
    ? cfdTipAmount(customerTipBase, customerSelection.percent) : null;
  const tipOffer: CfdTipOffer = {
    sessionId: tipSession.id,
    revision: tipSession.id,
    base: customerTipBase,
    choices: buildCfdTipChoices({
      lines, discountType, discountValue, referralPercent, splitMode, splitCount,
      selectedLineIds, allLines: lines, enablePriceRounding: settings.enablePriceRounding,
      equalAdjustScope,
    }, appliedVouchers.reduce((sum, voucher) => sum + Math.max(0, voucher.denominationCzk), 0)).choices,
    percent: customerSelection?.percent ?? null,
    enabled: Boolean(!referralLoading && !referralError && customerTippingEnabled && onCfdUpdate && tableLabel && !isSaving && !submitting &&
      !(panelView === "split" && splitMode === "items" && splitPhase === "pick-items") &&
      baseTotals.payableLines.length > 0),
    requestId: customerSelection?.requestId,
    selectionVersion: tipSelectionVersion,
  };
  const tipOfferRef = useRef(tipOffer);
  useLayoutEffect(() => { tipOfferRef.current = tipOffer; });

  useEffect(() => {
    if (!onCfdUpdate) return;
    return subscribeCfdTipRequests((request) => {
      if (paymentInFlight.current || !canApplyCfdTip(tipOfferRef.current, request)) return;
      if (acceptedTipRequest.current === request.requestId) return;
      acceptedTipRequest.current = request.requestId;
      setTipSelectionVersion((version) => version + 1);
      setRoundUpTotal("");
      setTipMode("custom");
      setTipPreset(null);
      setCustomTip(0);
      setGuestTip(request);
    });
  }, [onCfdUpdate]);

  const parseAmountField = (raw: string) =>
    raw.trim() === "" ? null : Math.max(0, Number(raw) || 0);

  const cashGivenNum = parseAmountField(cashGiven);
  const roundUpNum = parseAmountField(roundUpTotal);
  const usingCashGiven = cashGivenNum !== null;
  const usingRoundUp = roundUpNum !== null;

  const isEqualSplit = splitMode === "equal" && splitCount > 1;
  const tipPercentBase = baseTotals.tipBase;

  const manualTip =
    tipMode === "preset" && tipPreset !== null
      ? calcTipFromPercent(tipPercentBase, tipPreset)
      : customTip;

  const billAmount = baseTotals.amountDueNow;
  const roundUpTip = usingRoundUp ? Math.max(0, roundUpNum - billAmount) : 0;
  // Bill scope: tip amount is on the full bill (buildCheckoutTotals will divide).
  // Person scope: tip is already for one person.
  const tipAmount = selectedGuestTip !== null
    ? selectedGuestTip * (isEqualSplit && equalAdjustScope === "bill" ? splitCount : 1)
    : usingRoundUp ? roundUpTip : Math.max(0, manualTip);

  const totals = useMemo(() => {
    if (usingRoundUp) {
      const perPersonTotal = roundUpNum!;
      return {
        ...baseTotals,
        grandTotal: perPersonTotal,
        amountDueNow: perPersonTotal,
      };
    }

    return buildReferralCheckoutTotals({
        referralPercent,
      lines,
      discountType,
      discountValue,
      tip: tipAmount,
      splitMode,
      splitCount,
      selectedLineIds,
      allLines: lines,
      enablePriceRounding: settings.enablePriceRounding,
      equalAdjustScope,
    });
  }, [
    usingRoundUp,
    roundUpNum,
    baseTotals,
    lines,
    discountType,
    discountValue,
    referralPercent,
    tipAmount,
    splitMode,
    splitCount,
    selectedLineIds,
    settings.enablePriceRounding,
    equalAdjustScope,
  ]);

  const voucherRawTotal = useMemo(
    () =>
      appliedVouchers.reduce(
        (sum, voucher) => sum + Math.max(0, Number(voucher.denominationCzk) || 0),
        0,
      ),
    [appliedVouchers],
  );
  // After discount, before tip — cap at remaining subtotal−discount for this payment share.
  const voucherDiscountAmount = Math.min(
    voucherRawTotal,
    Math.max(0, totals.afterDiscount),
  );
  const voucherCodes = useMemo(
    () => appliedVouchers.map((voucher) => voucher.code).filter(Boolean),
    [appliedVouchers],
  );
  const voucherActive = voucherDiscountAmount > 0;

  const chargeTotal = Math.max(0, totals.amountDueNow - voucherDiscountAmount);
  const totalTip = tipAmount;
  const rawChangeDue =
    usingCashGiven && !usingRoundUp ? Math.max(0, cashGivenNum - chargeTotal) : 0;
  const keepAsTipAmount = !customerSelection ? rawChangeDue : 0;
  const changeDueAmount = !customerSelection ? 0 : rawChangeDue;
  const personTipShare =
    isEqualSplit && equalAdjustScope === "bill" && !usingRoundUp
      ? tipAmount / splitCount
      : totalTip;
  const totalTipWithKeep = personTipShare + keepAsTipAmount;
  // Always charge the amount due now (per person when equal-splitting).
  const payTotal = chargeTotal + keepAsTipAmount;
  const insufficientPayment =
    paymentMethod === "cash" &&
    ((usingCashGiven && cashGivenNum < chargeTotal) ||
      (usingRoundUp &&
        roundUpNum != null &&
        roundUpNum < Math.max(0, billAmount - voucherDiscountAmount)));

  const splitCheckoutOrders = useMemo(() => {
    if (splitMode === "items") {
      return ordersFromLines(totals.payableLines);
    }
    return orderSummary;
  }, [splitMode, totals.payableLines, orderSummary]);

  const splitCheckoutSummaryRows = useMemo(
    () => buildReceiptLines(splitCheckoutOrders, menuById),
    [splitCheckoutOrders, menuById],
  );

  useEffect(() => {
    if (!onCfdUpdate || !tableLabel) return;

    // Split-by-items picking: keep the full order + select prompt on CFD until
    // staff presses Proceed to Checkout — do not live-update selected lines.
    const isSplitSelecting =
      panelView === "split" && splitMode === "items" && splitPhase === "pick-items";

    const displayOrders = isSplitSelecting
      ? orderSummary
      : splitMode === "items"
        ? ordersFromLines(totals.payableLines)
        : splitMode === "equal" && splitCount > 1
          ? scaleOrdersForEqualSplit(orderSummary, splitCount)
          : orderSummary;

    const fullSubtotal = orderSummary.reduce((sum, item) => sum + item.price * item.quantity, 0);
    const subtotal = isSplitSelecting ? fullSubtotal : totals.subtotal;
    const discount = isSplitSelecting ? 0 : totals.discountAmount;
    const tip = isSplitSelecting ? 0 : totalTipWithKeep;
    const total = isSplitSelecting ? fullSubtotal : payTotal;
    const voucherLines = isSplitSelecting
      ? []
      : appliedVouchers.map((voucher) => ({
          code: voucher.code,
          denominationCzk: voucher.denominationCzk,
        }));

    const payload = buildCfdCheckoutPayload(tableLabel, displayOrders, menuItems, {
        subtotal,
        discount,
        tip,
        grandTotal: total,
        amountDueNow: total,
        voucherLines,
        voucherDiscount: isSplitSelecting ? 0 : voucherDiscountAmount,
        amountGiven:
          !isSplitSelecting &&
          paymentMethod === "cash" &&
          usingCashGiven &&
          !insufficientPayment
            ? cashGivenNum
            : undefined,
        changeDue:
          !isSplitSelecting &&
          paymentMethod === "cash" &&
          usingCashGiven &&
          !usingRoundUp &&
          !insufficientPayment
            ? changeDueAmount
            : undefined,
        staffInitiated: true,
        deferIfThankYou: panelView === "split",
        mode: isSplitSelecting ? "split-select" : "checkout",
      });
    payload.customerTip = tipOfferRef.current;
    onCfdUpdate(payload);
    if (payload.customerTip.requestId && acknowledgedTipRequest.current !== payload.customerTip.requestId) {
      acknowledgedTipRequest.current = payload.customerTip.requestId;
      acknowledgeCfdTip(payload);
    }
  }, [
    onCfdUpdate,
    tableLabel,
    orderSummary,
    menuItems,
    splitMode,
    splitCount,
    splitPhase,
    selectedLineIds,
    totals.payableLines,
    totals.subtotal,
    totals.discountAmount,
    totals.grandTotal,
    totals.amountDueNow,
    totalTipWithKeep,
    keepAsTipAmount,
    payTotal,
    changeDueAmount,
    paymentMethod,
    usingCashGiven,
    usingRoundUp,
    insufficientPayment,
    cashGivenNum,
    panelView,
    appliedVouchers,
    voucherDiscountAmount,
    tipSession,
    guestTip,
    isSaving,
    submitting,
    customerTippingEnabled,
    referralLoading,
    referralError,
    tipSelectionVersion,
  ]);

  const remainingBillLines = useMemo(
    () => lines.filter((line) => !selectedLineIds.includes(line.lineId)),
    [lines, selectedLineIds],
  );

  const currentBillLines = useMemo(
    () => lines.filter((line) => selectedLineIds.includes(line.lineId)),
    [lines, selectedLineIds],
  );
  const remainingBillGroups = useMemo(() => groupSplitBillLines(remainingBillLines), [remainingBillLines]);
  const currentBillGroups = useMemo(() => groupSplitBillLines(currentBillLines), [currentBillLines]);

  const moveToBill = (lineId: string) => {
    setSelectedLineIds((prev) => (prev.includes(lineId) ? prev : [...prev, lineId]));
  };

  const moveToRemaining = (lineId: string) => {
    setSelectedLineIds((prev) => prev.filter((id) => id !== lineId));
  };

  const moveAllToBill = () => {
    setSelectedLineIds(lines.map((line) => line.lineId));
  };

  const moveAllToRemaining = () => {
    setSelectedLineIds([]);
  };

  const handleDiscountPreset = (percent: number) => {
    if (discountType === "percent" && discountPreset === percent) {
      setDiscountPreset(null);
      setDiscountValue(0);
      return;
    }
    setDiscountType("percent");
    setDiscountPreset(percent);
    setDiscountValue(percent);
  };

  const handleDiscountValueChange = (raw: string) => {
    setDiscountPreset(null);
    const next = Number(raw) || 0;
    setDiscountValue(Math.min(100, Math.max(0, next)));
  };

  const handleTipPreset = (percent: number) => {
    setTipSelectionVersion((version) => version + 1);
    setGuestTip(null);
    setRoundUpTotal("");
    if (tipMode === "preset" && tipPreset === percent) {
      setTipMode("custom");
      setTipPreset(null);
      setCustomTip(0);
      return;
    }
    setTipMode("preset");
    setTipPreset(percent);
    setCustomTip(0);
  };

  const handleCustomTipChange = (raw: string) => {
    setTipSelectionVersion((version) => version + 1);
    setGuestTip(null);
    setRoundUpTotal("");
    setTipMode("custom");
    setTipPreset(null);
    setCustomTip(Math.max(0, Number(raw) || 0));
  };

  const handleCashGivenChange = (raw: string) => {
    setTipSelectionVersion((version) => version + 1);
    setGuestTip(null);
    setCashGiven(raw);
    if (raw.trim() !== "") setRoundUpTotal("");
  };

  const handleRoundUpChange = (raw: string) => {
    setTipSelectionVersion((version) => version + 1);
    setGuestTip(null);
    setRoundUpTotal(raw);
    if (raw.trim() !== "") {
      setCashGiven("");
      setTipMode("custom");
      setTipPreset(null);
      setCustomTip(0);
    }
  };

  const customTipDisplay =
    !usingRoundUp && tipMode === "custom" && customTip > 0 ? String(customTip) : "";
  const discountValueDisplay = discountValue > 0 ? String(discountValue) : "";

  const removeReferral = async () => {
    if (!tableId || !canRemoveReferral || referralRemoving || isSaving || paymentInFlight.current || submitting
      || removeReferralDraft?.context !== referralContext || removeReferralDraft.reason.trim().length < 3) return;
    const context = referralContext;
    ++referralRequest.current;
    setReferralRemoving(true);
    setLocalError(null);
    try {
      const result = await removeCheckoutReferralAction({ tableId, reservationId: referralQuote?.reservationId,
        reason: removeReferralDraft.reason.trim() });
      if (currentReferralContext.current !== context) return;
      if (result.error) { setLocalError(result.error); return; }
      ++referralRequest.current;
      setReferralState({ context, data: null, error: null });
      setReferralOverride(null);
      setOverridePercent("");
      setOverrideReason("");
      setRemoveReferralDraft(null);
      setReferralPaymentKey(newCfdTipId());
    } catch (error) {
      if (currentReferralContext.current === context) setLocalError(error instanceof Error ? error.message : "Could not remove referral.");
    } finally { setReferralRemoving(false); }
  };

  const handleCheckout = async (method: PaymentMethod = paymentMethod) => {
    if (isSaving || paymentInFlight.current || referralLoading) return;
    if (referralError) { setLocalError(referralError); return; }
    setLocalError(null);
    setPaymentMethod(method);

    if (lines.length === 0) {
      setLocalError(translate("nothingToCheckout"));
      return;
    }

    if (splitMode === "items" && totals.payableLines.length === 0) {
      setLocalError(translate("selectItemsToPay"));
      return;
    }

    if (method === "cash" && insufficientPayment) {
      setLocalError(translate("insufficientCash"));
      return;
    }

    const isEqualSplit = splitMode === "equal" && splitCount > 1;
    const mergedOrders = mergeCheckoutLines(totals.payableLines);
    const paidOrders = isEqualSplit
      ? scaleOrdersForEqualSplit(mergedOrders, splitCount)
      : mergedOrders;
    const remaining = splitMode === "items" ? remainingLines(lines, selectedLineIds) : undefined;

    const shareTip = totalTipWithKeep;

    const finalTipMethod = shareTip > 0 ? (explicitTipMethod ?? method) : method;
    const netAmountDueNow =
      (method === "card" && finalTipMethod === "cash") || (method === "cash" && finalTipMethod === "card")
        ? Math.max(0, chargeTotal - shareTip)
        : chargeTotal;

    const payment = {
      ...(referralQuote ? {referral: {code:referralPercent > 0 ? referralQuote.code : undefined,reservationId:referralQuote.reservationId,paymentKey:referralPaymentKey,installment:referralQuote.lastInstallment+successfulReferralPayments+1,codeId:referralQuote.codeId,version:referralQuote.version,discountPercent:referralPercent,discountAmount:totals.referralDiscountAmount,overrideReason:effectiveOverride?.reason},referralEqualScope:equalAdjustScope} : {}),
      paymentMethod: method,
      tipPaymentMethod: finalTipMethod,
      subtotal: totals.subtotal,
      discountType,
      discountValue,
      discountAmount: totals.discountAmount,
      tip: shareTip,
      grandTotal: chargeTotal + keepAsTipAmount,
      amountDueNow: netAmountDueNow,
      amountGiven:
        method === "cash" && usingCashGiven
          ? cashGivenNum
          : usingRoundUp
            ? roundUpNum
            : undefined,
      changeDue:
        method === "cash" && usingCashGiven && !usingRoundUp
          ? changeDueAmount
          : usingRoundUp
            ? 0
            : undefined,
      tipFromChange:
        usingRoundUp && roundUpTip > 0
          ? roundUpTip
          : keepAsTipAmount > 0
            ? keepAsTipAmount
            : undefined,
      splitMode,
      splitCount: splitMode === "equal" ? splitCount : 1,
      ...(voucherDiscountAmount > 0
        ? {
            voucherDiscountAmount,
            voucherCodes,
          }
        : {}),
    };

    const closeTable =
      splitMode === "total" ||
      (splitMode === "items" && (remaining?.length ?? 0) === 0) ||
      (splitMode === "equal" && equalPaymentsMade + 1 >= splitCount);

    await submitCheckout({
      paidOrders,
      payment,
      remainingLines: remaining,
      closeTable,
      printReceipt,
    });
  };

  const submitCheckout = async (payload: CheckoutSubmitPayload) => {
    paymentInFlight.current = true;
    setSubmitting(true);
    try {
      payload.payment.eetIntent = await eet.prepare();
      const result = await onCheckout(payload);
      if (result === false) return;
      eet.completed();
    } catch (error) {
      setLocalError(error instanceof Error ? error.message : "Payment failed. Please try again.");
      return;
    } finally {
      paymentInFlight.current = false;
      setSubmitting(false);
    }
    setReferralPaymentKey(newCfdTipId());
    if(referralQuote) {
      setSuccessfulReferralPayments(value=>value+1);
      if(referralIsAvailable) {
        const visitSubtotal=referralBillSubtotal(lines);
        setReferralState(previous=>previous.context===referralContext && previous.data ? {
          ...previous,data:{...previous.data,redeemed:true,visitSubtotal:Math.max(previous.data.visitSubtotal,visitSubtotal)},
        } : previous);
      }
    }
    playPaymentSuccessSound(settings.soundConfigs.paymentSuccess);

    if (!payload.closeTable && payload.payment.splitMode !== "total") {
      const mode = payload.payment.splitMode;
      const count = mode === "equal" ? payload.payment.splitCount : splitCount;
      splitSessionRef.current = { active: true, mode, count };
      setSplitMode(mode);
      setSplitCountInput(String(count));
      setPanelView("split");
      setSplitPhase(mode === "items" ? "pick-items" : "checkout");
      clearCashOnly();

      if (mode === "equal") {
        clearItemSplitSession(tableId);
        const nextMade = equalPaymentsMade + 1;
        setEqualPaymentsMade(nextMade);
        // Keep bill-scoped tip/discount for every guest; reset only per-person mode.
        if (equalAdjustScope === "person") {
          resetPaymentAdjustments();
        }
        persistEqualSplitSession(tableId, {
          splitCount: count,
          paymentsMade: nextMade,
          equalAdjustScope,
          discountType,
          discountValue,
          discountPreset,
          tipMode,
          tipPreset,
          customTip: equalAdjustScope === "person" ? 0 : customTip,
        });
      } else {
        persistItemSplitSession(tableId);
        resetPaymentAdjustments();
        applySplitTipCarry(splitTipCarry, "items");
        setSelectedLineIds([]);
      }
    } else if (payload.closeTable) {
      clearEqualSplitSession(tableId);
      clearItemSplitSession(tableId);
    }
  };

  const numericFieldProps = {
    floatingKeyboard: true,
    hideKeyboardToggle: true,
    openOnFocus: true,
  } as const;

  const toggleCalculator = () => setCalculatorOpen((open) => !open);

  const toggleAdjustmentMode = (mode: "tip" | "discount") => {
    setAdjustmentMode((current) => (current === mode ? null : mode));
  };

  const splitActive = splitMode !== "total";
  const inSplitLayout = panelView === "split";
  const inSplitItemPicker = inSplitLayout && splitMode === "items" && splitPhase === "pick-items";
  const inSplitCheckout = inSplitLayout && !inSplitItemPicker;
  const discountActive = totals.discountAmount > 0;
  const tipActive = totalTipWithKeep > 0;

  const optionButtonClass = (active: boolean, applied?: "tip" | "discount") =>
    `min-h-[52px] flex-1 rounded-xl border px-3 py-3 text-base font-semibold transition-[background-color,border-color,box-shadow] motion-reduce:transition-none sm:min-h-[56px] sm:text-lg ${
      applied === "tip"
        ? "border-amber-500 bg-amber-100 text-amber-950 ring-1 ring-amber-500/35 shadow-[0_0_18px_-8px_rgba(201,168,139,0.65)] dark:border-[#DCC1A5] dark:bg-[#C9A88B]/20 dark:text-[#F4DFC8]"
        : applied === "discount"
        ? "border-orange-500 bg-orange-100 text-orange-950 ring-1 ring-orange-500/35 shadow-[0_0_18px_-8px_rgba(249,115,22,0.6)] dark:border-orange-400 dark:bg-orange-500/20 dark:text-orange-100"
        : active
        ? "border-blue-400 bg-blue-50 text-blue-900 dark:border-blue-600 dark:bg-blue-950/40 dark:text-blue-100"
        : "border-gray-200 bg-white text-gray-700 hover:border-gray-300 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200"
    }`;

  const togglePanel = (panel: CheckoutPanelView) => {
    if (panel === "split") {
      if (panelView === "split") {
        exitSplitToMain();
        return;
      }
      // Remember the whole-bill tip (guest %, staff tip or change kept from
      // Amount Given, e.g. bill 2000 + given 2300 → tip 300) before dividing.
      const carry: SplitTipCarry | null =
        splitMode === "total" && totalTipWithKeep > 0
          ? {
              amount: totalTipWithKeep,
              base: tipPercentBase,
              percent: customerSelection
                ? customerSelection.percent
                : tipMode === "preset" && tipPreset !== null && !usingRoundUp && keepAsTipAmount === 0
                  ? tipPreset
                  : null,
            }
          : null;
      setSplitTipCarry(carry);
      applySplitTipCarry(carry, "items");
      setSplitMode("items");
      setSelectedLineIds([]);
      setSplitPhase("pick-items");
      setPanelView("split");
      splitSessionRef.current = { active: true, mode: "items", count: splitCount };
      persistItemSplitSession(tableId);
      clearEqualSplitSession(tableId);
      return;
    }
  };

  const splitModePicker = (
    <div className="grid grid-cols-2 gap-2">
      {(
        [
          ["equal", translate("splitEqually")],
          ["items", translate("payByItem")],
        ] as const
      ).map(([mode, label]) => (
        <button
          key={mode}
          type="button"
          onClick={() => handleSplitModeChange(mode)}
          className={`min-h-[48px] rounded-xl px-4 py-2.5 text-base font-semibold sm:min-h-[52px] ${filterButtonClass(splitMode === mode)}`}
        >
          {label}
        </button>
      ))}
    </div>
  );

  const splitItemPickerColumns = (
    <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 md:grid-cols-2 md:gap-4">
      <div className="flex min-h-0 flex-col rounded-xl border border-gray-200 dark:border-gray-700">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-200 px-4 py-3 dark:border-gray-700">
          <p className="text-sm font-bold uppercase tracking-wide text-gray-500 dark:text-gray-400">
            {translate("remainingItems")}
          </p>
          {remainingBillLines.length > 0 && (
            <button
              type="button"
              onClick={moveAllToBill}
              className="shrink-0 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-blue-700 hover:border-blue-400 hover:bg-blue-50 dark:border-gray-600 dark:bg-gray-800 dark:text-blue-300"
            >
              {translate("splitMoveAllToBill")}
            </button>
          )}
        </div>
        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
          {remainingBillLines.length === 0 ? (
            <li className="py-12 text-center text-sm text-gray-400">—</li>
          ) : (
            remainingBillGroups.map((group) => (
              <li key={group.key}>
                <button
                  type="button"
                  onClick={() => moveToBill(group.first.lineId)}
                  aria-label={`1x ${group.first.name} → ${translate("currentBill")}`}
                  className="flex w-full items-center gap-3 rounded-xl border border-gray-200 bg-white px-4 py-3 text-left hover:border-blue-400 dark:border-gray-600 dark:bg-gray-900 dark:hover:border-blue-600"
                >
                  <span className="min-w-0 flex-1 font-medium text-gray-900 dark:text-gray-100">{group.quantity}x {group.first.name}</span>
                  <span className="shrink-0 tabular-nums font-semibold text-gray-600">{displayPrice(group.total)}</span>
                  <ArrowRight className="h-5 w-5 shrink-0 text-blue-600" />
                </button>
              </li>
            ))
          )}
        </ul>
      </div>

      <div className="flex min-h-0 flex-col rounded-xl border-2 border-blue-300 bg-blue-50/50 dark:border-blue-800 dark:bg-blue-950/20">
        <div className="flex shrink-0 items-center justify-between gap-2 border-b border-blue-200 px-4 py-3 dark:border-blue-900">
          <p className="text-sm font-bold uppercase tracking-wide text-blue-800 dark:text-blue-200">
            {translate("currentBill")}
          </p>
          {currentBillLines.length > 0 && (
            <button
              type="button"
              onClick={moveAllToRemaining}
              className="shrink-0 rounded-lg border border-blue-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:border-gray-400 dark:border-blue-800 dark:bg-gray-900 dark:text-gray-200"
            >
              {translate("splitMoveAllToRemaining")}
            </button>
          )}
        </div>
        <ul className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
          {currentBillLines.length === 0 ? (
            <li className="py-12 text-center text-sm text-gray-500">{translate("selectItemsToPay")}</li>
          ) : (
            currentBillGroups.map((group) => (
              <li key={group.key}>
                <button
                  type="button"
                  onClick={() => moveToRemaining(group.first.lineId)}
                  aria-label={`1x ${group.first.name} → ${translate("remainingItems")}`}
                  className="flex w-full items-center gap-3 rounded-xl border border-blue-200 bg-white px-4 py-3 text-left dark:border-blue-900 dark:bg-gray-900"
                >
                  <ArrowLeft className="h-5 w-5 shrink-0 text-gray-400" />
                  <span className="min-w-0 flex-1 font-medium text-gray-900 dark:text-gray-100">{group.quantity}x {group.first.name}</span>
                  <span className="shrink-0 tabular-nums font-semibold text-gray-600">{displayPrice(group.total)}</span>
                </button>
              </li>
            ))
          )}
        </ul>
      </div>
    </div>
  );

  const equalSplitControls = splitMode === "equal" && (
    <div className="space-y-3 rounded-xl border border-gray-200 bg-gray-50 px-4 py-3 text-sm dark:border-gray-700 dark:bg-gray-900/40 sm:text-base">
      <div className="flex flex-wrap items-center gap-3">
        <label className="font-medium text-gray-600 dark:text-gray-300">{translate("splitCount")}</label>
        <NumericInputField
          value={splitCountInput}
          onChange={(raw) => {
            if (equalPaymentsMade > 0) return;
            const digits = raw.replace(/\D/g, "");
            if (digits === "") {
              setSplitCountInput("");
              return;
            }
            const parsed = Number(digits);
            setSplitCountInput(String(Math.min(20, parsed)));
          }}
          allowDecimal={false}
          inputClassName="w-20 rounded-lg border border-gray-200 px-3 py-2 text-base text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100"
          {...numericFieldProps}
        />
        <span className="font-semibold text-emerald-700 dark:text-emerald-400">
          {translate("perPerson")}: {displayPrice(totals.amountDueNow)}
        </span>
        {splitCount > 1 && (
          <span className="font-semibold text-blue-700 dark:text-blue-300">
            {translate("splitPaymentProgress")
              .replace("{current}", String(equalPaymentsMade + 1))
              .replace("{total}", String(splitCount))}
          </span>
        )}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {(
          [
            ["person", translate("equalAdjustScopePerson")],
            ["bill", translate("equalAdjustScopeBill")],
          ] as const
        ).map(([scope, label]) => (
          <button
            key={scope}
            type="button"
            disabled={equalPaymentsMade > 0}
            onClick={() => {
              setEqualAdjustScope(scope);
              if (!splitTipCarry) return;
              if (scope === "bill") {
                applySplitTipCarry(splitTipCarry, "equal");
                return;
              }
              // Per guest: same tip rate on each share, so the total tip stays the same.
              const percent = splitTipCarry.percent ??
                (splitTipCarry.base > 0 ? (splitTipCarry.amount / splitTipCarry.base) * 100 : 0);
              setTipSelectionVersion((version) => version + 1);
              setGuestTip(null);
              setTipMode(percent > 0 ? "preset" : "custom");
              setTipPreset(percent > 0 ? percent : null);
              setCustomTip(0);
            }}
            className={`min-h-[44px] rounded-xl px-3 py-2 text-left text-sm font-semibold disabled:opacity-60 ${filterButtonClass(equalAdjustScope === scope)}`}
          >
            {label}
          </button>
        ))}
      </div>
      <p className="text-xs text-gray-500 dark:text-gray-400">{translate("equalAdjustScopeHint")}</p>
      {splitTipCarry && (
        <p className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 dark:border-[#C9A88B]/50 dark:bg-[#C9A88B]/15 dark:text-[#F4DFC8]">
          💡 {translate("splitTipCarried").replace("{amount}", displayPrice(splitTipCarry.amount))}
        </p>
      )}
    </div>
  );

  const renderOrderSummaryAside = (
    rows: typeof summaryRows,
    header: string,
    totalsBlock: {
      subtotal: number;
      discountAmount: number;
      voucherDiscountAmount: number;
      grandTotal: number;
      amountDue: number;
    },
  ) => (
    <aside className="flex min-h-0 w-full flex-col border-b border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-950/20 lg:w-1/2 lg:border-b-0 lg:border-r">
      <div className="shrink-0 border-b border-gray-200 px-5 py-4 dark:border-gray-700">
        <p className="text-lg font-bold text-gray-900 dark:text-gray-100">{header}</p>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 sm:px-6">
        <div className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] gap-x-3 border-b border-gray-300 pb-2 text-xs font-bold uppercase tracking-wide text-gray-500 dark:border-gray-600 dark:text-gray-400 sm:grid-cols-[minmax(0,1fr)_6rem_6rem] sm:text-sm">
          <span>{translate("itemName")}</span>
          <span className="text-right">{translate("price")}</span>
          <span className="text-right">{translate("total")}</span>
        </div>
        <ul className="divide-y divide-gray-200 dark:divide-gray-700">
          {rows.map((row, index) => (
            <li
              key={`${row.code}-${index}`}
              className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] gap-x-3 py-3 text-sm sm:grid-cols-[minmax(0,1fr)_6rem_6rem] sm:text-base"
            >
              <span className="min-w-0 font-medium text-gray-900 dark:text-gray-100">
                {row.name}
                {row.quantity > 1 ? ` ×${row.quantity}` : ""}
              </span>
              <span className="text-right tabular-nums text-gray-600 dark:text-gray-300">
                {displayCzkOnly(row.unitPrice)}
              </span>
              <span className="text-right tabular-nums font-semibold text-gray-900 dark:text-gray-100">
                {displayCzkOnly(row.lineTotal)}
              </span>
            </li>
          ))}
          {appliedVouchers.map((voucher) => (
            <li
              key={`voucher-${voucher.code}`}
              className="grid grid-cols-[minmax(0,1fr)_5.5rem_5.5rem] gap-x-3 rounded-lg bg-emerald-50/90 py-3 text-sm font-semibold text-emerald-800 dark:bg-amber-950/40 dark:text-amber-200 sm:grid-cols-[minmax(0,1fr)_6rem_6rem] sm:text-base"
            >
              <span className="flex min-w-0 items-center gap-2 px-2">
                <span className="min-w-0 truncate">
                  {translate("voucherLabel")}
                  <span className="ml-2 font-mono text-xs font-normal opacity-80">
                    {voucher.code}
                  </span>
                </span>
                {onRemoveVoucher ? (
                  <button
                    type="button"
                    onClick={() => onRemoveVoucher(voucher.code)}
                    className="shrink-0 text-xs font-semibold underline opacity-80 hover:opacity-100"
                  >
                    {translate("voucherRemove")}
                  </button>
                ) : null}
              </span>
              <span className="text-right tabular-nums">
                −{displayCzkOnly(voucher.denominationCzk)}
              </span>
              <span className="pr-2 text-right tabular-nums">
                −{displayCzkOnly(voucher.denominationCzk)}
              </span>
            </li>
          ))}
        </ul>
      </div>

      {/* Totals stay pinned below the scrollable item list so Grand Total is always visible. */}
      <div className="shrink-0 border-t-2 border-gray-300 bg-white px-5 pb-4 pt-3 shadow-[0_-6px_12px_-8px_rgba(0,0,0,0.35)] dark:border-gray-600 dark:bg-gray-950/60 sm:px-6">
        <div className="space-y-2">
          <div className="flex items-start justify-between gap-3">
            <span className="text-base font-semibold text-gray-700 dark:text-gray-300">
              {translate("subtotal")}
            </span>
            <div className="text-right">
              <p className="text-base font-bold tabular-nums text-gray-900 dark:text-gray-100">
                {displayCzkOnly(totalsBlock.subtotal)}
              </p>
              {eurSecondary(totalsBlock.subtotal) && (
                <p className="text-sm tabular-nums text-gray-500 dark:text-gray-400">
                  {eurSecondary(totalsBlock.subtotal)}
                </p>
              )}
            </div>
          </div>
          {discountActive && (
            <div className="flex items-center justify-between gap-3 text-orange-700 dark:text-orange-400">
              <span>{translate("discount")}</span>
              <span className="tabular-nums">−{displayCzkOnly(totalsBlock.discountAmount)}</span>
            </div>
          )}
          {voucherActive && (
            <div className="flex items-center justify-between gap-3 font-semibold text-emerald-700 dark:text-amber-300">
              <span>{translate("voucherLabel")}</span>
              <span className="tabular-nums">
                −{displayCzkOnly(totalsBlock.voucherDiscountAmount)}
              </span>
            </div>
          )}
          {tipActive && (
            <div className="flex items-center justify-between gap-3 text-emerald-700 dark:text-emerald-400">
              <span>{translate("tip")}</span>
              <span className="tabular-nums">{displayCzkOnly(totalTipWithKeep)}</span>
            </div>
          )}
          <div className="flex items-center justify-between gap-3 rounded-xl border border-blue-300 bg-blue-50 px-4 py-3 dark:border-blue-400/40 dark:bg-blue-500/15">
            <span className="text-xl font-extrabold uppercase tracking-wide text-gray-900 dark:text-white sm:text-2xl">
              {translate("grandTotal")}
            </span>
            <div className="text-right">
              <p className="text-3xl font-extrabold tabular-nums leading-tight text-gray-900 dark:text-white sm:text-4xl">
                {displayCzkOnly(totalsBlock.grandTotal + keepAsTipAmount)}
              </p>
              {eurSecondary(totalsBlock.grandTotal + keepAsTipAmount) && (
                <p className="text-base font-semibold tabular-nums text-gray-600 dark:text-gray-300">
                  {eurSecondary(totalsBlock.grandTotal + keepAsTipAmount)}
                </p>
              )}
            </div>
          </div>
          {voucherActive && (
            <div className="flex items-start justify-between gap-3 rounded-xl bg-emerald-50 px-3 py-2 dark:bg-amber-950/30">
              <span className="text-base font-bold text-emerald-900 dark:text-amber-100">
                {translate("amountDueNow")}
              </span>
              <p className="text-base font-bold tabular-nums text-emerald-900 dark:text-amber-100">
                {displayCzkOnly(totalsBlock.amountDue + keepAsTipAmount)}
              </p>
            </div>
          )}
        </div>
      </div>
    </aside>
  );

  const mainPaymentPanel = (
    <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto">
      <div className="grid grid-cols-2 gap-2">
        <button type="button" onClick={() => togglePanel("split")} className={optionButtonClass(splitActive)}>
          ✂️ {translate("splitBill")}
        </button>
        <button type="button" onClick={toggleCalculator} className={optionButtonClass(calculatorOpen)}>
          <span className="inline-flex items-center justify-center gap-2">
            <Calculator className="h-5 w-5" />
            {translate("calculator")}
          </span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={() => toggleAdjustmentMode("tip")}
          aria-expanded={adjustmentMode === "tip"}
          className={optionButtonClass(adjustmentMode === "tip", tipActive ? "tip" : undefined)}
        >
          💡 {translate("tip")}
          {tipActive && <span className="ml-2 inline-block rounded-md bg-black/5 px-2 py-0.5 text-xs tabular-nums dark:bg-black/20">{displayPrice(totalTipWithKeep)}</span>}
        </button>
        <button
          type="button"
          onClick={() => toggleAdjustmentMode("discount")}
          aria-expanded={adjustmentMode === "discount"}
          className={optionButtonClass(adjustmentMode === "discount", discountActive ? "discount" : undefined)}
        >
          🏷️ {translate("discount")}
          {discountActive && <span className="ml-2 inline-block rounded-md bg-black/5 px-2 py-0.5 text-xs tabular-nums dark:bg-black/20">−{displayPrice(totals.discountAmount)}</span>}
        </button>
      </div>

      {adjustmentMode === "discount" && (
        <div className="grid grid-cols-2 gap-2">
          {(
            [
              ["percent", translate("discountPercent")],
              ["fixed", translate("discountFixed")],
            ] as const
          ).map(([type, label]) => (
            <button
              key={type}
              type="button"
              onClick={() => {
                setDiscountType(type);
                setDiscountPreset(null);
              }}
              className={`min-h-[44px] rounded-xl text-sm font-semibold sm:min-h-[48px] sm:text-base ${
                discountType === type
                  ? "bg-orange-600 text-white"
                  : "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {(adjustmentMode === "tip" ||
        (adjustmentMode === "discount" && discountType === "percent")) && (
        <PercentPresetButtons
          presets={CHECKOUT_PERCENT_PRESETS}
          selected={
            adjustmentMode === "tip"
              ? !usingRoundUp && tipMode === "preset"
                ? tipPreset
                : null
              : discountPreset
          }
          onSelect={adjustmentMode === "tip" ? handleTipPreset : handleDiscountPreset}
          activeClassName={
            adjustmentMode === "discount" ? "bg-orange-600 text-white" : "bg-blue-600 text-white"
          }
        />
      )}

      {inSplitCheckout && equalSplitControls}

      {adjustmentMode && (
        <label className="block">
          <span className="text-sm font-semibold text-gray-600 dark:text-gray-300">
            {translate("customAmount")}
          </span>
          <NumericInputField
            ref={customAmountRef}
            value={adjustmentMode === "tip" ? customTipDisplay : discountValueDisplay}
            onChange={(raw) => {
              if (adjustmentMode === "tip") {
                handleCustomTipChange(raw);
                return;
              }
              if (discountType === "percent") {
                handleDiscountValueChange(raw);
                return;
              }
              setDiscountPreset(null);
              setDiscountValue(Math.max(0, Number(raw) || 0));
            }}
            allowDecimal={adjustmentMode === "tip" ? false : discountType !== "percent"}
            placeholder={
              adjustmentMode === "tip" ? "0 Kč" : discountType === "percent" ? "0 %" : "0 Kč"
            }
            className="mt-1.5"
            inputClassName="pos-input min-h-[52px] text-lg font-semibold tabular-nums"
            {...numericFieldProps}
          />
        </label>
      )}

      {adjustmentMode === "tip" && totalTipWithKeep > 0 && (
        <div className="rounded-xl border border-amber-200/80 bg-amber-50/50 p-2.5 text-xs dark:border-amber-900/50 dark:bg-amber-950/20">
          <div className="flex items-center justify-between">
            <span className="font-bold text-gray-700 dark:text-gray-200">
              {translate("tip")}: {displayPrice(totalTipWithKeep)}
            </span>
            {!isAdjustingTipMethod && explicitTipMethod === null ? (
              <div className="flex items-center gap-2">
                <span className="rounded-md bg-amber-100/80 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                  {translate("tipWithPayment")}
                </span>
                <button
                  type="button"
                  onClick={() => setIsAdjustingTipMethod(true)}
                  className="flex items-center gap-1 rounded-lg border border-amber-300/80 bg-white px-2 py-1 text-xs font-semibold text-amber-900 shadow-2xs hover:bg-amber-50 dark:border-amber-700/80 dark:bg-stone-800 dark:text-amber-200 dark:hover:bg-stone-700 transition"
                >
                  <SlidersHorizontal className="h-3 w-3" />
                  <span>{translate("adjustAction")}</span>
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setExplicitTipMethod("cash")}
                  className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold transition-all ${
                    explicitTipMethod === "cash"
                      ? "bg-emerald-600 text-white shadow-xs ring-2 ring-emerald-500/30"
                      : "border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
                  }`}
                >
                  <Banknote className="h-3 w-3 shrink-0" />
                  <span>{translate("cash")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setExplicitTipMethod("card")}
                  className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-bold transition-all ${
                    explicitTipMethod === "card"
                      ? "bg-blue-600 text-white shadow-xs ring-2 ring-blue-500/30"
                      : "border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
                  }`}
                >
                  <CreditCard className="h-3 w-3 shrink-0" />
                  <span>{translate("card")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setExplicitTipMethod(null);
                    setIsAdjustingTipMethod(false);
                  }}
                  className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs font-medium text-gray-500 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400"
                  title={translate("autoTipMethod")}
                >
                  ✕
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {referralLoading && <p role="status" className="text-sm text-amber-700 dark:text-amber-200">Loading reservation referral…</p>}
      {referralError && <div role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-200">
        {referralError}
        <button type="button" className="ml-3 underline" disabled={submitting || isSaving || referralRemoving} onClick={() => {
          setReferralState({context:"",data:null,error:null});
          setReferralRetry(value=>value+1);
        }}>Retry</button>
      </div>}
      {referralState.context === referralContext && referralState.scopeNotice && <p role="status" className="rounded-xl border border-amber-400/25 bg-amber-400/10 p-3 text-sm text-amber-800 dark:text-amber-100">{referralState.scopeNotice}</p>}
      {referralQuote && (
        <section className="rounded-2xl border border-[#C9A88B]/40 bg-[#C9A88B]/10 p-4 text-sm dark:text-[#F5EDE4]">
          <p className="font-semibold">Referral · {referralQuote.code} · {referralQuote.partner}</p>
          <p className="mt-1">Customer discount {referralPercent}% · −{displayPrice(totals.referralDiscountAmount)}</p>
          <p className="mt-1 text-xs opacity-70">Applied before any additional staff discount. Partner commission is calculated separately after successful payment.</p>
          {!referralIsAvailable && !effectiveOverride && <p className="mt-2 text-amber-600 dark:text-amber-200">Not eligible: inactive, expired, fully used, or below minimum spend ({displayPrice(referralQuote.minSpend)}).</p>}
          {effectiveOverride && <p className="mt-2 text-xs">Manager override: {effectiveOverride.reason}</p>}
          {canOverrideReferral && referralQuote.discountAllowed !== false && <details className="mt-3"><summary className="cursor-pointer">Adjust / remove referral discount</summary>
            <div className="mt-2 grid gap-2 sm:grid-cols-[100px_1fr_auto]">
              <input aria-label="Referral discount percent" type="number" min="0" max="100" step="0.01" value={overridePercent} onChange={e=>setOverridePercent(e.target.value)} placeholder={String(referralPercent)} className="pos-input" />
              <input aria-label="Referral override reason" value={overrideReason} onChange={e=>setOverrideReason(e.target.value)} placeholder="Required reason (0% removes discount)" className="pos-input" />
              <button type="button" disabled={submitting||isSaving||overridePercent===""||!Number.isFinite(Number(overridePercent))||Number(overridePercent)<0||Number(overridePercent)>100||overrideReason.trim().length<3} onClick={()=>setReferralOverride({context:referralContext,percent:Number(overridePercent),reason:overrideReason.trim()})} className="rounded-lg border border-[#C9A88B]/50 px-3 py-2 disabled:opacity-40">Apply override</button>
            </div>
          </details>}
        </section>
      )}

      {canRemoveReferral && (referralQuote || referralError) && (
        removeReferralDraft?.context === referralContext ? (
          <div className="space-y-3 rounded-xl border border-amber-400/30 bg-amber-400/10 p-4 text-sm" role="group" aria-label={translate("checkoutRemoveReferral")}>
            <p>{translate("checkoutRemoveReferralHint")}</p>
            <input className="pos-input w-full" value={removeReferralDraft.reason} maxLength={2000}
              disabled={referralRemoving || submitting || isSaving} aria-label={translate("checkoutRemoveReferralReason")}
              placeholder={translate("checkoutRemoveReferralReason")}
              onChange={event => setRemoveReferralDraft({ context: referralContext, reason: event.target.value })} />
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={referralLoading || submitting || isSaving || removeReferralDraft.reason.trim().length < 3}
                onClick={() => void removeReferral()} className="min-h-11 rounded-lg bg-amber-300 px-4 py-2 font-semibold text-zinc-950 disabled:opacity-40">{translate("checkoutRemoveReferralConfirm")}</button>
              <button type="button" disabled={referralRemoving} onClick={() => setRemoveReferralDraft(null)} className="min-h-11 rounded-lg border px-4 py-2 disabled:opacity-40">{translate("cancel")}</button>
            </div>
          </div>
        ) : (
          <button type="button" disabled={referralLoading || submitting || isSaving} onClick={() => setRemoveReferralDraft({ context: referralContext, reason: "" })}
            className="min-h-11 rounded-xl border border-red-400/35 px-4 py-2 text-sm text-red-700 disabled:opacity-40 dark:text-red-200">{translate("checkoutRemoveReferral")}</button>
        )
      )}

      {customerSelection && (
        <div className="rounded-xl border border-amber-300/60 bg-amber-50 px-4 py-3 text-amber-950 dark:border-amber-700 dark:bg-amber-950/30 dark:text-amber-100" role="status">
          <p className="text-sm font-semibold">Customer selected tip · {customerSelection.percent === 0 ? "No Tip" : `${customerSelection.percent}%`}</p>
          <p className="mt-1 text-lg font-bold tabular-nums">{displayPrice(selectedGuestTip ?? 0)}</p>
        </div>
      )}

      <label className="block">
        <span className="text-sm font-semibold text-gray-600 dark:text-gray-300">
          {translate("amountGiven")}
        </span>
        <NumericInputField
          ref={cashGivenRef}
          id="checkout-cash-given-main"
          value={cashGiven}
          onChange={handleCashGivenChange}
          allowDecimal={false}
          placeholder={displayPrice(chargeTotal)}
          className={`mt-1.5 ${insufficientPayment && usingCashGiven ? "[&_input]:border-red-400 dark:[&_input]:border-red-600" : ""}`}
          inputClassName="pos-input min-h-[52px] text-lg font-semibold tabular-nums"
          alwaysOpen
          hideKeyboardToggle
        />
      </label>

      {usingCashGiven && !insufficientPayment && rawChangeDue > 0 && customerSelection && (
        <p className="text-sm font-medium text-amber-800 dark:text-amber-300">
          → {translate("changeDue")}: {displayPrice(rawChangeDue)}
        </p>
      )}

      {keepAsTipAmount > 0 && (
        <p className="text-sm font-medium text-emerald-700 dark:text-emerald-400">
          + {translate("tip")}: {displayPrice(keepAsTipAmount)}
        </p>
      )}

      {insufficientPayment && usingCashGiven && (
        <p className="text-sm font-medium text-red-600 dark:text-red-400">
          {translate("insufficientCash")}
        </p>
      )}

      <div className="rounded-xl border border-blue-200 bg-blue-50/80 px-4 py-3 dark:border-blue-900 dark:bg-blue-950/30">
        <SummaryRow
          large
          emphasize
          label={translate("amountDueNow")}
          value={displayPrice(payTotal)}
          highlight
        />
      </div>
    </div>
  );

  const handlePrintProvisionalBill = () => {
    if (!tableLabel || orderSummary.length === 0) return;

    // Guest bill = full table bill. Keep tip only when it applies to the whole bill.
    const provisionalTip =
      splitMode === "equal" && equalAdjustScope === "person" ? 0 : tipAmount;
    const provisionalTotals = buildReferralCheckoutTotals({
        referralPercent,
      lines: orderSummary,
      discountType,
      discountValue,
      tip: provisionalTip,
      splitMode: "total",
      splitCount: 1,
      enablePriceRounding: settings.enablePriceRounding,
    });
    // Applied gift vouchers come off the guest bill too (after discount, before tip).
    const provisionalVoucher = Math.min(
      voucherRawTotal,
      Math.max(0, provisionalTotals.subtotal - provisionalTotals.discountAmount),
    );

    void printProvisionalBill({
      tableId,
      referralCode: referralPercent > 0 ? referralQuote?.code : undefined,
      referralPercent,
      tableLabel,
      staffName: staff?.name,
      orders: orderSummary,
      menuItems,
      payment: {
        paymentMethod: "cash",
        subtotal: provisionalTotals.subtotal,
        discountType,
        discountValue,
        discountAmount: provisionalTotals.discountAmount,
        tip: provisionalTip,
        grandTotal: Math.max(0, provisionalTotals.grandTotal - provisionalVoucher),
        amountDueNow: Math.max(0, provisionalTotals.grandTotal - provisionalVoucher),
        splitMode: "total",
        splitCount: 1,
        ...(provisionalVoucher > 0 ? { voucherDiscountAmount: provisionalVoucher, voucherCodes } : {}),
      },
    });
  };

  const splitItemsSelected = splitMode !== "items" || selectedLineIds.length > 0;

  const mainPaymentFooter = (
    <div className="shrink-0 space-y-3 border-t border-gray-200 pt-4 dark:border-gray-700">
      {/* Tip Payment Method quick toggle when tip > 0 */}
      {totalTipWithKeep > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200/80 bg-amber-50/60 p-2.5 dark:border-amber-900/50 dark:bg-amber-950/20">
          <div className="flex items-center gap-1.5 text-xs font-bold text-amber-900 dark:text-amber-200">
            <Coins className="h-4 w-4 text-amber-600 dark:text-amber-400" />
            <span>{translate("tip")}: {displayPrice(totalTipWithKeep)}</span>
          </div>

          {!isAdjustingTipMethod && explicitTipMethod === null ? (
            <div className="flex items-center gap-2">
              <span className="rounded-md bg-amber-100/80 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-900/40 dark:text-amber-200">
                {translate("tipWithPayment")}
              </span>
              <button
                type="button"
                onClick={() => setIsAdjustingTipMethod(true)}
                className="flex items-center gap-1 rounded-lg border border-amber-300/80 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 shadow-2xs hover:bg-amber-50 dark:border-amber-700/80 dark:bg-stone-800 dark:text-amber-200 dark:hover:bg-stone-700 transition cursor-pointer"
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>{translate("adjustAction")}</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs">
              <span className="text-[11px] text-gray-500 dark:text-gray-400">{translate("tipPaymentMethod")}:</span>
              <button
                type="button"
                onClick={() => setExplicitTipMethod("cash")}
                className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition-all ${
                  explicitTipMethod === "cash"
                    ? "bg-emerald-600 text-white shadow-xs ring-2 ring-emerald-500/30"
                    : "border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
                }`}
              >
                <Banknote className="h-3.5 w-3.5 shrink-0" />
                <span>{translate("cash")}</span>
              </button>
              <button
                type="button"
                onClick={() => setExplicitTipMethod("card")}
                className={`flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-bold transition-all ${
                  explicitTipMethod === "card"
                    ? "bg-blue-600 text-white shadow-xs ring-2 ring-blue-500/30"
                    : "border border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
                }`}
              >
                <CreditCard className="h-3.5 w-3.5 shrink-0" />
                <span>{translate("card")}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setExplicitTipMethod(null);
                  setIsAdjustingTipMethod(false);
                }}
                className="rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs font-medium text-gray-500 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400 cursor-pointer"
                title={translate("autoTipMethod")}
              >
                ✕
              </button>
            </div>
          )}
        </div>
      )}

      {/* Action buttons on the same row: Scan Voucher, Print provisional bill, and Print receipt (wider) */}
      <div className="flex items-center gap-2">
        {applyVoucherCode && tableId ? (
          <div className="min-w-0 flex-1">
            <VoucherScanFab
              variant="inline"
              activeTableId={tableId}
              tableLabel={tableLabel}
              applyVoucherCode={applyVoucherCode}
              onApplied={(code) => onVoucherApplied?.(code)}
              onOpenVouchersTab={onOpenVouchersTab}
              className="!h-11 sm:!h-12 !min-h-[44px] !rounded-xl text-xs sm:text-sm font-semibold !w-full justify-center shadow-xs"
            />
          </div>
        ) : null}

        <button
          type="button"
          disabled={isSaving || submitting || referralLoading || Boolean(referralError) || orderSummary.length === 0}
          onClick={handlePrintProvisionalBill}
          title={translate("printProvisionalBillHint")}
          className="flex h-11 min-h-[44px] sm:h-12 flex-1 min-w-0 items-center justify-center gap-1.5 rounded-xl border border-gray-300 bg-white px-2 py-2 text-xs font-semibold text-gray-800 shadow-xs transition hover:bg-gray-50 disabled:opacity-40 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100 dark:hover:bg-gray-800 sm:text-sm"
        >
          <Printer className="h-4 w-4 shrink-0 text-gray-500 dark:text-gray-400" />
          <span className="truncate">{translate("printProvisionalBill")}</span>
        </button>

        {/* Modern styled Print receipt switch box (wider as requested: "ưu tiên nút print receipt rộng hơn vì nút đó dùng nhiều hơn") */}
        <button
          type="button"
          role="switch"
          aria-checked={printReceipt}
          onClick={() => setPrintReceipt((prev) => !prev)}
          className={`flex h-11 min-h-[44px] sm:h-12 flex-[1.4] sm:flex-[1.6] min-w-0 items-center justify-between gap-2 rounded-xl border px-2.5 sm:px-3 py-2 transition-all cursor-pointer ${
            printReceipt
              ? "border-blue-500/40 bg-blue-50/70 text-blue-950 dark:border-blue-500/30 dark:bg-blue-950/30 dark:text-blue-100 shadow-xs"
              : "border-gray-200 bg-gray-50/60 text-gray-600 hover:bg-gray-100/70 dark:border-gray-700 dark:bg-gray-800/40 dark:text-gray-400"
          }`}
        >
          <span className="flex min-w-0 items-center gap-1.5 sm:gap-2 text-xs font-semibold sm:text-sm">
            <span
              className={`flex h-6 w-6 sm:h-7 sm:w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                printReceipt
                  ? "bg-blue-600 text-white shadow-xs"
                  : "bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300"
              }`}
            >
              <Printer className="h-3.5 w-3.5 sm:h-4 sm:w-4" />
            </span>
            <span className="truncate">{translate("checkoutPrintReceipt")}</span>
          </span>
          <div
            className={`relative inline-flex h-5 w-9 sm:h-6 sm:w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out ${
              printReceipt ? "bg-blue-600" : "bg-gray-300 dark:bg-gray-600"
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-4 w-4 sm:h-5 sm:w-5 transform rounded-full bg-white shadow-md ring-0 transition duration-200 ease-in-out ${
                printReceipt ? "translate-x-4 sm:translate-x-5" : "translate-x-0"
              }`}
            />
          </div>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={isSaving || submitting || referralLoading || Boolean(referralError) || lines.length === 0 || !splitItemsSelected}
          onClick={() => void handleCheckout("card")}
          className="min-h-[56px] rounded-xl bg-blue-600 px-3 py-2 text-base font-bold text-white shadow-sm disabled:opacity-40 sm:min-h-[60px] sm:text-lg"
        >
          {isSaving ? (
            "..."
          ) : (
            <div className="flex flex-col items-center justify-center leading-tight">
              <span>
                {translate("payByCard")} —{" "}
                {displayPrice(
                  explicitTipMethod === "cash" && totalTipWithKeep > 0
                    ? Math.max(0, payTotal - totalTipWithKeep)
                    : payTotal,
                )}
              </span>
              {explicitTipMethod === "cash" && totalTipWithKeep > 0 && (
                <span className="mt-0.5 text-xs font-normal text-blue-100 opacity-90">
                  (+ {translate("tip")} {displayPrice(totalTipWithKeep)} · {translate("cash")})
                </span>
              )}
            </div>
          )}
        </button>
        <button
          type="button"
          disabled={
            isSaving ||
            submitting ||
            referralLoading || Boolean(referralError) ||
            lines.length === 0 ||
            !splitItemsSelected ||
            (usingCashGiven && insufficientPayment)
          }
          onClick={() => void handleCheckout("cash")}
          className="min-h-[56px] rounded-xl bg-emerald-600 px-3 py-2 text-base font-bold text-white shadow-sm disabled:opacity-40 sm:min-h-[60px] sm:text-lg"
        >
          {isSaving ? (
            "..."
          ) : (
            <div className="flex flex-col items-center justify-center leading-tight">
              <span>
                {translate("payInCash")} —{" "}
                {displayPrice(
                  explicitTipMethod === "card" && totalTipWithKeep > 0
                    ? Math.max(0, payTotal - totalTipWithKeep)
                    : payTotal,
                )}
              </span>
              {explicitTipMethod === "card" && totalTipWithKeep > 0 && (
                <span className="mt-0.5 text-xs font-normal text-emerald-100 opacity-90">
                  (+ {translate("tip")} {displayPrice(totalTipWithKeep)} · {translate("card")})
                </span>
              )}
            </div>
          )}
        </button>
      </div>
    </div>
  );

  const splitItemPickerScreen = (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="shrink-0 space-y-3 border-b border-gray-200 px-5 py-4 dark:border-gray-700">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={exitSplitToMain}
            className="flex items-center gap-2 rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-gray-700 hover:border-gray-300 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" />
            {translate("payment")}
          </button>
          <h3 className="min-w-0 flex-1 text-lg font-bold text-gray-900 sm:text-xl dark:text-gray-100">
            ✂️ {translate("splitBill")}
          </h3>
        </div>
        {tableLabel && (
          <p className="text-sm font-medium text-gray-500 dark:text-gray-400">
            {translate("table")} {tableLabel}
          </p>
        )}
        {splitModePicker}
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden px-5 py-4 sm:px-6">
        {splitItemPickerColumns}
      </div>
      <div className="shrink-0 border-t border-gray-200 px-5 py-4 dark:border-gray-700 sm:px-6">
        <button
          type="button"
          disabled={currentBillLines.length === 0}
          onClick={() => {
            setLocalError(null);
            if (currentBillLines.length === 0) {
              setLocalError(translate("selectItemsToPay"));
              return;
            }
            setSplitPhase("checkout");
          }}
          className="min-h-[56px] w-full rounded-xl bg-blue-600 px-4 py-3 text-base font-bold text-white shadow-sm disabled:opacity-40 sm:min-h-[60px] sm:text-lg"
        >
          {translate("proceedToCheckout")}
          {currentBillLines.length > 0
            ? ` · ${displayPrice(totals.amountDueNow)}`
            : ""}
        </button>
      </div>
    </div>
  );

  const paymentCheckoutLayout = (
    rows: typeof summaryRows,
    header: string,
    onBack?: () => void,
    backLabel?: string,
  ) => (
    <div className="flex min-h-0 flex-1 flex-col">
      {onBack && (
        <div className="shrink-0 border-b border-gray-200 px-5 py-3 dark:border-gray-700 lg:hidden">
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-2 text-sm font-semibold text-gray-600 dark:text-gray-300"
          >
            <ArrowLeft className="h-4 w-4" />
            {backLabel ?? translate("backToOrder")}
          </button>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col lg:flex-row">
        {renderOrderSummaryAside(rows, header, {
          subtotal: totals.subtotal,
          discountAmount: totals.discountAmount,
          voucherDiscountAmount,
          grandTotal: totals.grandTotal,
          amountDue: chargeTotal,
        })}
        <div className="flex min-h-0 w-full flex-col lg:w-1/2">
          {onBack && (
            <div className="hidden shrink-0 border-b border-gray-200 px-5 py-3 dark:border-gray-700 lg:block">
              <button
                type="button"
                onClick={onBack}
                className="flex items-center gap-2 text-sm font-semibold text-gray-600 dark:text-gray-300"
              >
                <ArrowLeft className="h-4 w-4" />
                {backLabel ?? translate("backToOrder")}
              </button>
            </div>
          )}
          <div className="flex min-h-0 flex-1 flex-col px-5 py-4 sm:px-6">
            {mainPaymentPanel}
          </div>
          <div className="px-5 pb-4 sm:px-6">{mainPaymentFooter}</div>
        </div>
      </div>
    </div>
  );

  return (
    <div className={`flex min-h-0 flex-1 flex-col bg-inherit text-gray-800 dark:text-gray-200 ${className}`}>
      {eet.indicator}
      {localError && (
        <p className="shrink-0 border-b border-red-200 bg-red-50 px-4 py-2 text-sm text-red-700 dark:border-red-900 dark:bg-red-950 dark:text-red-300">
          {localError}
        </p>
      )}

      <div className="flex min-h-0 flex-1 flex-col">
        {inSplitItemPicker ? (
          splitItemPickerScreen
        ) : inSplitCheckout ? (
          paymentCheckoutLayout(
            splitCheckoutSummaryRows,
            `${translate("payment")}${tableLabel ? ` — ${translate("table")} ${tableLabel}` : ""}${
              splitMode === "equal" ? ` · ${translate("splitEqually")}` : ` · ${translate("payByItem")}`
            }`,
            splitMode === "items"
              ? () => setSplitPhase("pick-items")
              : exitSplitToMain,
            splitMode === "items" ? translate("payByItem") : translate("payment"),
          )
        ) : (
          paymentCheckoutLayout(
            summaryRows,
            tableLabel
              ? `${translate("payment")} — ${translate("table")} ${tableLabel}`
              : translate("payment"),
          )
        )}
      </div>
      <FloatingCalculator open={calculatorOpen} onClose={() => setCalculatorOpen(false)} />
    </div>
  );
}

export type { CheckoutLine, CheckoutSubmitPayload };
