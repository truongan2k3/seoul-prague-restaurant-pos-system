"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { LanguageSelector } from "@/components/language-selector";
import {
  clampKitchenClipTopMm,
  clampKitchenClipBottomMm,
  clampKitchenItemGapPx,
  KITCHEN_CLIP_TOP_MM_MAX,
  KITCHEN_CLIP_TOP_MM_MIN,
  KITCHEN_CLIP_BOTTOM_MM_MAX,
  KITCHEN_CLIP_BOTTOM_MM_MIN,
  KITCHEN_ITEM_GAP_PX_MAX,
  KITCHEN_ITEM_GAP_PX_MIN,
} from "@/lib/kitchen-print-layout";
import { KitchenPrintLayoutEditor } from "@/components/kitchen-print-layout-editor";
import { KitchenTicketSpacingPreview } from "@/components/kitchen-ticket-spacing-preview";
import { ReceiptBrandingEditor } from "@/components/receipt-branding-editor";
import { ReceiptPrintPreview } from "@/components/receipt-print-preview";
import { ReceiptSectionSizesEditor } from "@/components/receipt-section-sizes-editor";
import { DEFAULT_RECEIPT_SECTION_SIZES } from "@/lib/receipt-section-sizes";
import { HeaderClockWithStatus } from "@/components/connection-status-badge";
import { MenuCustomizationManager } from "@/components/menu-customization-manager";
import { POS_HOME_PATH } from "@/lib/page-routes";
import { useApp } from "@/contexts/app-context";
import { WebsiteThemeSelector } from "@/components/landing/website-theme-selector";
import { useAuth } from "@/contexts/auth-context";
import { useNotifications } from "@/contexts/notification-context";
import { useReceiptPrint } from "@/contexts/receipt-print-context";
import { useSettings } from "@/contexts/settings-context";
import { useRegisterUnsavedWork } from "@/contexts/unsaved-work-context";
import { NotificationSoundSettingsEditor } from "@/components/notification-sound-settings";
import {
  pickSettingsPageDraft,
  type SettingsPageDraft,
} from "@/src/lib/settings-actions";
import { WEEKDAY_KEYS } from "@/lib/reservation-slots";
import { ReservationGuestFormSettingsEditor } from "@/components/reservation-guest-form-settings-editor";
import { GuestAnnouncementSettingsEditor } from "@/components/guest-announcement-settings-editor";
import { buildTestReceiptData } from "@/lib/receipt-calculations";
import { RECEIPT_FONT_OPTIONS } from "@/lib/receipt-print-styles";
import { draftToReceiptTemplate } from "@/src/components/ReceiptPrint";
import { MarqueeSettingsEditor } from "@/components/marquee-settings-editor";
import { StaffView } from "@/components/staff-view";
import { ManagerPasscodeChangeForm } from "@/components/manager-passcode-change-form";
import { VoucherSettingsFields } from "@/components/voucher-settings-fields";
import { ServerScreenSettingsEditor } from "@/components/server-screen-settings-editor";
import { SidebarNavOrderEditor } from "@/components/sidebar-nav-order-editor";
import type { TranslationKey } from "@/lib/i18n/translations";
import { DEFAULT_SERVER_SCREEN_CONFIG } from "@/lib/server-screen";
import type { NetworkPrinter, PrinterRole, ReceiptFontFamily, WeekdayKey } from "@/lib/types";
import { formatPrinterEndpoint } from "@/lib/print-dispatch";
import { CfdSlideshowManager } from "@/components/cfd-slideshow-manager";
import { EetPosWorkspace } from "@/components/eet/pos-workspace";
import {
  clearBusinessLogoAction,
  uploadBusinessLogoAction,
} from "@/src/lib/business-auth-actions";
import { canManageStaff } from "@/lib/staff-roles";
import { Activity, Monitor, Plus, Printer, Save, Snowflake, Sparkles, Tablet, Trash2, Tv } from "lucide-react";
import { pingPrintBridge, pingPrinter, scanLanPrinters } from "@/src/lib/print-bridge-client";

const RECEIPT_FONT_LABEL_KEYS: Record<ReceiptFontFamily, TranslationKey> = {
  consolas: "settingsReceiptFontConsolas",
  courier: "settingsReceiptFontCourier",
  arial: "settingsReceiptFontArial",
  tahoma: "settingsReceiptFontTahoma",
  lucida: "settingsReceiptFontLucida",
  georgia: "settingsReceiptFontGeorgia",
};

type SettingsTabId =
  | "branding"
  | "printing"
  | "display"
  | "menu"
  | "marquee"
  | "reservations"
  | "chat"
  | "vouchers"
  | "sounds"
  | "cfd"
  | "serverScreen"
  | "devices"
  | "general"
  | "staff"
  | "security"
  | "eet";

export function SettingsView({
  menuItems = [],
  categories = [],
  onMenuChange,
  initialEet = false,
}: {
  menuItems?: import("@/lib/types").MenuItem[];
  categories?: import("@/lib/types").MenuCategoryRecord[];
  onMenuChange?: () => void;
  initialEet?: boolean;
}) {
  const {
    translate,
    language,
    receiptShowUsd,
    usdRate,
    setReceiptShowUsd,
    setUsdRate,
    currentStaffUser,
    refreshStaffList,
  } = useApp();
  const { settings, saving, error: settingsError, saveSettingsPageDraft, uploadCfdReviewQrImage, saveSettings, refreshSettings } =
    useSettings();
  const { business, updateBranding } = useAuth();
  const { pushNotification } = useNotifications();
  const { printTestReceipt, openReceiptPreview } = useReceiptPrint();
  const logoInputRef = useRef<HTMLInputElement>(null);
  const cfdQrInputRef = useRef<HTMLInputElement>(null);

  const [draft, setDraft] = useState<SettingsPageDraft>(() => pickSettingsPageDraft(settings));
  const [dirty, setDirty] = useState(false);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [bridgeTestMessage, setBridgeTestMessage] = useState<string | null>(null);
  const [bridgeTesting, setBridgeTesting] = useState(false);
  const [lanScanning, setLanScanning] = useState(false);
  const [lanScanError, setLanScanError] = useState<string | null>(null);
  const [lanPrinters, setLanPrinters] = useState<Array<{ host: string; port: number; latencyMs: number }>>([]);
  const [logoUploading, setLogoUploading] = useState(false);
  const [activeSettingsTab, setActiveSettingsTab] = useState<SettingsTabId>(initialEet ? "eet" : "branding");

  const settingsTabGroups: {
    id: string;
    labelKey: TranslationKey;
    tabs: { id: SettingsTabId; labelKey: TranslationKey }[];
  }[] = [
    {
      id: "brand",
      labelKey: "settingsGroupBrand",
      tabs: [
        { id: "branding", labelKey: "settingsTabBranding" },
        { id: "display", labelKey: "settingsTabDisplay" },
        { id: "marquee", labelKey: "settingsTabMarquee" },
      ],
    },
    {
      id: "operations",
      labelKey: "settingsGroupOperations",
      tabs: [
        { id: "printing", labelKey: "settingsTabPrinting" },
        { id: "menu", labelKey: "settingsTabMenu" },
        { id: "devices", labelKey: "settingsTabDevices" },
        { id: "sounds", labelKey: "settingsTabSounds" },
        { id: "cfd", labelKey: "settingsTabCfd" },
        { id: "serverScreen", labelKey: "settingsTabServerScreen" },
      ],
    },
    {
      id: "guest",
      labelKey: "settingsGroupGuest",
      tabs: [
        { id: "reservations", labelKey: "settingsTabReservations" },
        { id: "chat", labelKey: "guestChatSettingsTitle" },
        { id: "vouchers", labelKey: "voucherSettingsTitle" },
      ],
    },
    {
      id: "admin",
      labelKey: "settingsGroupAdmin",
      tabs: [
        { id: "general", labelKey: "settingsTabGeneral" },
        { id: "staff", labelKey: "settingsTabStaff" },
        { id: "security", labelKey: "settingsTabSecurity" },
        { id: "eet", labelKey: "settings" },
      ],
    },
  ];

  const visibleSettingsTabGroups = settingsTabGroups
    .map((group) => ({
      ...group,
      tabs: group.tabs.filter((tab) => {
        if (tab.id === "eet") return currentStaffUser?.role === "admin" || currentStaffUser?.role === "manager";
        if (tab.id === "security" || tab.id === "staff") {
          return canManageStaff(currentStaffUser?.role);
        }
        return true;
      }),
    }))
    .filter((group) => group.tabs.length > 0);

  const weekdayLabels: Record<WeekdayKey, string> = {
    monday: translate("settingsDayMonday"),
    tuesday: translate("settingsDayTuesday"),
    wednesday: translate("settingsDayWednesday"),
    thursday: translate("settingsDayThursday"),
    friday: translate("settingsDayFriday"),
    saturday: translate("settingsDaySaturday"),
    sunday: translate("settingsDaySunday"),
  };

  useEffect(() => {
    if (!dirty) {
      setDraft(pickSettingsPageDraft(settings));
    }
  }, [settings, dirty]);

  const updateDraft = <K extends keyof SettingsPageDraft>(
    key: K,
    value: SettingsPageDraft[K],
  ) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
    setDirty(true);
  };

  const updateOperatingHours = (
    day: WeekdayKey,
    patch: Partial<SettingsPageDraft["reservationOperatingHours"][WeekdayKey]>,
  ) => {
    setDraft((prev) => ({
      ...prev,
      reservationOperatingHours: {
        ...prev.reservationOperatingHours,
        [day]: { ...prev.reservationOperatingHours[day], ...patch },
      },
    }));
    setDirty(true);
  };

  const handleSaveSettings = async () => {
    const ok = await saveSettingsPageDraft(draft);
    if (ok) {
      setDirty(false);
      pushNotification({
        id: "settings-saved",
        message: translate("settingsSavedSuccess"),
        playSound: false,
      });
    }
    return ok;
  };

  useRegisterUnsavedWork({
    id: "settings-page",
    isDirty: () => dirty,
    onSave: useCallback(async () => {
      const ok = await saveSettingsPageDraft(draftRef.current);
      if (ok) {
        setDirty(false);
        pushNotification({
          id: "settings-saved",
          message: translate("settingsSavedSuccess"),
          playSound: false,
        });
      }
      return ok;
    }, [saveSettingsPageDraft, pushNotification, translate]),
  });

  const handleCfdQrUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    await uploadCfdReviewQrImage(file);
    event.target.value = "";
  };

  const clearCfdQrImage = async () => {
    await saveSettings({ cfdReviewQrImageUrl: "" });
  };

  const handleLogoUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || !business) return;

    setLogoUploading(true);
    const formData = new FormData();
    formData.append("file", file);
    const result = await uploadBusinessLogoAction(business.id, formData);
    setLogoUploading(false);

    if (result.ok) {
      updateBranding({ logoUrl: result.logoUrl });
      pushNotification({ message: translate("settingsLogoUpdated") });
    } else {
      pushNotification({ message: result.error ?? translate("settingsLogoUploadFailed") });
    }
  };

  const clearBusinessLogo = async () => {
    if (!business) return;
    const result = await clearBusinessLogoAction(business.id);
    if (result.ok) {
      updateBranding({ logoUrl: "" });
    }
  };

  const [isBridgeHost, setIsBridgeHost] = useState(false);
  const [printerPingStatus, setPrinterPingStatus] = useState<
    Record<string, { testing: boolean; ok?: boolean; latencyMs?: number; error?: string }>
  >({});

  useEffect(() => {
    if (typeof window !== "undefined") {
      setIsBridgeHost(localStorage.getItem("pos_is_print_bridge_host") === "true");
    }
  }, []);

  const handleToggleBridgeHost = (enabled: boolean) => {
    setIsBridgeHost(enabled);
    if (typeof window !== "undefined") {
      if (enabled) {
        localStorage.setItem("pos_is_print_bridge_host", "true");
        window.dispatchEvent(new Event("pos_bridge_host_changed"));
        if (!draft.printBridgeUrl || draft.printBridgeUrl.trim() === "") {
          updateDraft("printBridgeUrl", "http://127.0.0.1:39100");
        }
      } else {
        localStorage.removeItem("pos_is_print_bridge_host");
        window.dispatchEvent(new Event("pos_bridge_host_changed"));
      }
    }
  };

  const handlePingPrinter = async (printer: NetworkPrinter) => {
    setPrinterPingStatus((prev) => ({
      ...prev,
      [printer.id]: { testing: true },
    }));
    const result = await pingPrinter(draft.printBridgeUrl, printer);
    setPrinterPingStatus((prev) => ({
      ...prev,
      [printer.id]: {
        testing: false,
        ok: result.ok,
        latencyMs: result.latencyMs,
        error: result.error,
      },
    }));
  };

  const handleTestPrintBridge = async () => {
    setBridgeTesting(true);
    setBridgeTestMessage(null);
    const result = await pingPrintBridge(draft.printBridgeUrl);
    setBridgeTesting(false);
    setBridgeTestMessage(result.message);
  };

  const handlePingAllPrinters = async () => {
    await Promise.all(draft.printers.map((p) => handlePingPrinter(p)));
  };

  const handleScanLanPrinters = async () => {
    setLanScanning(true);
    setLanScanError(null);
    const result = await scanLanPrinters(draft.printBridgeUrl, 9100);
    setLanScanning(false);
    if (!result.ok) {
      setLanScanError(result.error || "Scan failed");
      setLanPrinters([]);
      return;
    }
    setLanPrinters(result.found);
    if (result.found.length === 0) {
      setLanScanError("No port-9100 printers responded on local Wi-Fi/LAN.");
    }
  };

  const updatePrinter = (id: string, patch: Partial<NetworkPrinter>) => {
    updateDraft(
      "printers",
      draft.printers.map((printer) => (printer.id === id ? { ...printer, ...patch } : printer)),
    );
  };

  const togglePrinterRole = (id: string, role: PrinterRole) => {
    const printer = draft.printers.find((entry) => entry.id === id);
    if (!printer) return;
    const hasRole = printer.roles.includes(role);
    const roles = hasRole
      ? printer.roles.filter((entry) => entry !== role)
      : [...printer.roles, role];
    updatePrinter(id, { roles: roles.length > 0 ? roles : [role] });
  };

  const addPrinter = () => {
    const next: NetworkPrinter = {
      id: `printer-${Date.now()}`,
      name: `Printer ${draft.printers.length + 1}`,
      host: draft.printerIp || "192.168.1.200",
      port: draft.printerPort || "9100",
      enabled: true,
      roles: ["kitchen"],
      legacyBitmap: false,
    };
    updateDraft("printers", [...draft.printers, next]);
  };

  const removePrinter = (id: string) => {
    updateDraft(
      "printers",
      draft.printers.filter((printer) => printer.id !== id),
    );
  };

  const devices = [
    { href: POS_HOME_PATH, label: translate("posWindows"), icon: Monitor, desc: "Cashier & floor manager" },
    { href: "/server", label: translate("tabletServer"), icon: Tablet, desc: "Table ordering" },
    { href: "/kds", label: translate("tabletKds"), icon: Tablet, desc: "Kitchen display" },
    { href: "/bar", label: translate("barScreen"), icon: Tv, desc: "Bar display" },
    { href: "/client", label: translate("customerDisplay"), icon: Monitor, desc: translate("settingsCfdDeviceHint") },
  ];

  return (
    <div className="flex h-full flex-col bg-background text-gray-900 dark:bg-gray-950 dark:text-gray-100">
      <header className="sticky top-0 z-20 flex shrink-0 items-center justify-between gap-3 border-b border-gray-200/80 bg-background px-2.5 py-1.5 sm:px-4 sm:py-2.5 lg:px-6 lg:py-4 dark:border-gray-800 dark:bg-gray-900">
        <h1 className="text-sm font-semibold sm:text-base lg:text-lg text-zinc-900 dark:text-zinc-100">{translate("settings")}</h1>
        <div className="flex items-center gap-3">
          {saving && (
            <span className="text-xs text-gray-500 dark:text-gray-400">{translate("settingsSaving")}</span>
          )}
          {activeSettingsTab !== "eet" && <button
            type="button"
            disabled={saving || !dirty}
            onClick={() => void handleSaveSettings()}
            className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {translate("settingsSaveChanges")}
          </button>}
          <HeaderClockWithStatus />
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <aside
          className="shrink-0 border-b border-gray-200/80 bg-background dark:border-gray-800 dark:bg-gray-900 md:w-56 md:border-b-0 md:border-r lg:w-64"
          aria-label={translate("settings")}
        >
          <nav className="flex gap-1 overflow-x-auto px-3 py-2 md:flex-col md:gap-4 md:overflow-y-auto md:px-3 md:py-4">
            {visibleSettingsTabGroups.map((group) => (
              <div key={group.id} className="flex shrink-0 items-center gap-1 md:block md:shrink">
                <p className="hidden px-2 pb-1 text-[10px] font-semibold uppercase tracking-[0.16em] text-gray-400 dark:text-gray-500 md:block">
                  {translate(group.labelKey)}
                </p>
                <div className="flex gap-1 md:flex-col md:gap-0.5">
                  {group.tabs.map((tab) => {
                    const active = activeSettingsTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setActiveSettingsTab(tab.id)}
                        className={`shrink-0 rounded-lg px-3 py-2 text-left text-sm font-semibold transition-colors ${
                          active
                            ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-300"
                            : "text-gray-500 hover:bg-gray-50 hover:text-gray-800 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200"
                        }`}
                      >
                        {tab.id === "eet" ? "EET Integration" : translate(tab.labelKey)}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </aside>

      <div className="flex-1 overflow-auto p-4 md:p-6">
        {settingsError && (
          <p className="mx-auto mb-4 max-w-5xl rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">
            {settingsError}
          </p>
        )}

        {activeSettingsTab === "eet" && <EetPosWorkspace key={currentStaffUser?.id}/>}
        {activeSettingsTab === "branding" && (
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6">
          <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:p-6">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">{translate("settingsBusinessBranding")}</h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{translate("settingsBusinessBrandingHint")}</p>

            <div className="mt-4 flex flex-wrap items-center gap-4">
              {business?.logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={business.logoUrl}
                  alt={business.name}
                  className="h-20 w-20 rounded-xl border border-gray-200 object-cover dark:border-gray-700"
                />
              ) : (
                <div className="flex h-20 w-20 items-center justify-center rounded-xl bg-emerald-600 text-2xl font-bold text-white">
                  {(business?.name ?? "P").charAt(0)}
                </div>
              )}
              <div>
                <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">{business?.name}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400">{translate("settingsBusinessLogoHint")}</p>
              </div>
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={logoUploading}
                onClick={() => logoInputRef.current?.click()}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-60"
              >
                {logoUploading ? translate("settingsSaving") : translate("settingsUploadLogo")}
              </button>
              {business?.logoUrl && (
                <button
                  type="button"
                  onClick={() => void clearBusinessLogo()}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold dark:border-gray-600"
                >
                  {translate("settingsRemoveLogo")}
                </button>
              )}
              <input
                ref={logoInputRef}
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.svg,image/png,image/jpeg,image/webp,image/svg+xml"
                className="hidden"
                onChange={(event) => void handleLogoUpload(event)}
              />
            </div>
          </section>
        </div>
        )}

        {activeSettingsTab === "printing" && (
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6">
          <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:p-6">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">{translate("settingsReceiptPrinting")}</h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{translate("settingsPrinterHint")}</p>

            <label className="mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-gray-100 px-4 py-3 dark:border-gray-700">
              <div className="min-w-0">
                <span className="block text-sm text-gray-800 dark:text-gray-200">
                  {translate("settingsSilentPrint")}
                </span>
                <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                  {translate("settingsSilentPrintHint")}
                </span>
              </div>
              <input
                type="checkbox"
                checked={draft.silentPrintEnabled}
                onChange={(event) => updateDraft("silentPrintEnabled", event.target.checked)}
                className="h-4 w-4 shrink-0 rounded border-gray-300"
              />
            </label>

            {draft.silentPrintEnabled && (
              <div className="mt-3 space-y-3">
                <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/60 p-3.5 dark:border-emerald-900/50 dark:bg-emerald-950/20">
                  <div className="min-w-0">
                    <span className="block text-sm font-semibold text-emerald-950 dark:text-emerald-100">
                      {translate("settingsThisIsBridgeHost")}
                    </span>
                    <span className="mt-0.5 block text-xs text-emerald-800 dark:text-emerald-300">
                      {translate("settingsThisIsBridgeHostHint")}
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={isBridgeHost}
                    onChange={(event) => handleToggleBridgeHost(event.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-emerald-300"
                  />
                </label>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-gray-50 p-3 dark:border-gray-700 dark:bg-gray-800/60">
                  <div className="flex items-center gap-2 text-sm">
                    <span
                      className={`h-2.5 w-2.5 rounded-full ${
                        bridgeTestMessage?.includes("OK")
                          ? "bg-emerald-500"
                          : bridgeTestMessage
                            ? "bg-rose-500"
                            : "bg-zinc-400"
                      }`}
                    />
                    <span className="font-medium text-gray-800 dark:text-gray-200">
                      Print Bridge: {bridgeTestMessage || (language === "vi" ? "Sẵn sàng (http://127.0.0.1:39100)" : language === "cs" ? "Připraveno (http://127.0.0.1:39100)" : "Ready (http://127.0.0.1:39100)")}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={bridgeTesting}
                    onClick={() => void handleTestPrintBridge()}
                    className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:bg-gray-700 dark:hover:bg-gray-600"
                  >
                    {bridgeTesting
                      ? translate("settingsPrintBridgeTesting")
                      : translate("settingsPrintBridgeTest")}
                  </button>
                </div>

                <details className="text-xs text-gray-400">
                  <summary className="cursor-pointer hover:underline">
                    {language === "vi" ? "Cài đặt nâng cao (Đường dẫn Print Bridge)" : language === "cs" ? "Pokročilá nastavení (URL tiskového mostu)" : "Advanced settings (Print bridge URL)"}
                  </summary>
                  <div className="mt-2">
                    <input
                      value={draft.printBridgeUrl}
                      onChange={(event) => updateDraft("printBridgeUrl", event.target.value)}
                      className="pos-input text-xs"
                      placeholder="http://127.0.0.1:39100"
                    />
                  </div>
                </details>
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-gray-100 px-4 py-3 dark:border-gray-700">
                  <span className="text-sm text-gray-800 dark:text-gray-200">
                    {translate("settingsBrowserPrintFallback")}
                  </span>
                  <input
                    type="checkbox"
                    checked={draft.browserPrintFallback}
                    onChange={(event) =>
                      updateDraft("browserPrintFallback", event.target.checked)
                    }
                    className="h-4 w-4 rounded border-gray-300"
                  />
                </label>
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                {translate("settingsPrinters")}
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {draft.silentPrintEnabled && draft.printers.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void handlePingAllPrinters()}
                    className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1.5 text-xs font-semibold hover:bg-gray-50 dark:border-gray-600 dark:hover:bg-gray-700"
                  >
                    <Activity className="h-3.5 w-3.5" />
                    Check All
                  </button>
                )}
                {draft.silentPrintEnabled && (
                  <button
                    type="button"
                    disabled={lanScanning}
                    onClick={() => void handleScanLanPrinters()}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 disabled:opacity-50 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    <Activity className={`h-3.5 w-3.5 ${lanScanning ? "animate-spin" : ""}`} />
                    {lanScanning ? "Scanning LAN…" : "Scan LAN (9100)"}
                  </button>
                )}
                <button
                  type="button"
                  onClick={addPrinter}
                  className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold dark:border-gray-600"
                >
                  <Plus className="h-3.5 w-3.5" />
                  {translate("settingsPrinterAdd")}
                </button>
              </div>
            </div>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("settingsPrintersHint")}
            </p>
            {(lanScanError || lanPrinters.length > 0) && (
              <div className="mt-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs dark:border-amber-900 dark:bg-amber-950/30">
                {lanScanError ? (
                  <p className="font-medium text-rose-700 dark:text-rose-300">{lanScanError}</p>
                ) : (
                  <div className="space-y-2">
                    <p className="font-semibold text-amber-900 dark:text-amber-200">
                      Live LAN printers on port 9100 ({lanPrinters.length}):
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {lanPrinters.map((found) => (
                        <div
                          key={found.host}
                          className="flex items-center gap-2 rounded-lg border border-amber-300/70 bg-white px-2.5 py-1.5 dark:border-amber-800 dark:bg-gray-900"
                        >
                          <span className="font-mono font-semibold text-gray-900 dark:text-gray-100">
                            {found.host}
                          </span>
                          <span className="text-[11px] text-emerald-600 dark:text-emerald-400">
                            {found.latencyMs}ms
                          </span>
                          {draft.printers.length > 0 && (
                            <select
                              aria-label={`Apply IP ${found.host} to printer`}
                              defaultValue=""
                              onChange={(e) => {
                                const id = e.target.value;
                                if (!id) return;
                                updatePrinter(id, { host: found.host, port: String(found.port) });
                                e.target.value = "";
                              }}
                              className="rounded border border-gray-300 bg-transparent px-1.5 py-0.5 text-[11px] dark:border-gray-600"
                            >
                              <option value="">Apply to printer…</option>
                              {draft.printers.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.host || "no IP"})
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="mt-3 space-y-3">
              {draft.printers.map((printer) => (
                <div
                  key={printer.id}
                  className="rounded-xl border border-gray-200 p-3 dark:border-gray-700"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                      <label className="flex items-center gap-2 text-sm font-semibold text-gray-900 dark:text-gray-100">
                        <input
                          type="checkbox"
                          checked={printer.enabled}
                          onChange={(event) =>
                            updatePrinter(printer.id, { enabled: event.target.checked })
                          }
                          className="h-4 w-4 rounded border-gray-300"
                        />
                        {translate("settingsPrinterEnabled")}
                      </label>
                      {draft.silentPrintEnabled && (
                        <button
                          type="button"
                          disabled={printerPingStatus[printer.id]?.testing}
                          onClick={() => void handlePingPrinter(printer)}
                          className="inline-flex items-center gap-1 rounded-md border border-gray-300 px-2 py-1 text-xs font-medium hover:bg-gray-50 disabled:opacity-50 dark:border-gray-600 dark:hover:bg-gray-700"
                        >
                          <Activity className="h-3 w-3" />
                          {printerPingStatus[printer.id]?.testing
                            ? translate("settingsPrinterPingTesting")
                            : translate("settingsPrinterPing")}
                        </button>
                      )}
                      {printerPingStatus[printer.id]?.testing ? (
                        <span className="text-xs text-amber-600 dark:text-amber-400">
                          {translate("settingsPrinterPingTesting")}
                        </span>
                      ) : printerPingStatus[printer.id]?.ok === true ? (
                        <span className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">
                          <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                          {translate("settingsPrinterPingOk")} ({printerPingStatus[printer.id]?.latencyMs}ms)
                        </span>
                      ) : printerPingStatus[printer.id]?.ok === false ? (
                        <span
                          className="inline-flex items-center gap-1 rounded-md bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700 dark:bg-rose-950 dark:text-rose-300"
                          title={printerPingStatus[printer.id]?.error}
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-rose-500" />
                          {translate("settingsPrinterPingFail")}: {printerPingStatus[printer.id]?.error}
                        </span>
                      ) : null}
                    </div>
                    <button
                      type="button"
                      onClick={() => removePrinter(printer.id)}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      {translate("settingsPrinterRemove")}
                    </button>
                  </div>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <label className="block text-sm">
                      <span className="text-gray-500 dark:text-gray-400">
                        {translate("settingsPrinterName")}
                      </span>
                      <input
                        value={printer.name}
                        onChange={(event) =>
                          updatePrinter(printer.id, { name: event.target.value })
                        }
                        className="pos-input mt-1"
                      />
                    </label>
                    <label className="block text-sm">
                      <span className="text-gray-500 dark:text-gray-400">
                        {translate("settingsPrinterIp")}
                      </span>
                      <input
                        value={printer.host}
                        onChange={(event) =>
                          updatePrinter(printer.id, { host: event.target.value })
                        }
                        className="pos-input mt-1"
                        placeholder="192.168.1.200"
                      />
                    </label>
                    <label className="block text-sm">
                      <span className="text-gray-500 dark:text-gray-400">
                        {translate("settingsPrinterPort")}
                      </span>
                      <input
                        value={printer.port}
                        onChange={(event) =>
                          updatePrinter(printer.id, { port: event.target.value })
                        }
                        className="pos-input mt-1"
                        placeholder="9100"
                      />
                    </label>
                    <div className="block text-sm sm:col-span-2">
                      <span className="text-gray-500 dark:text-gray-400">
                        {translate("settingsPrinterRoles")}
                      </span>
                      <div className="mt-2 flex flex-wrap gap-3">
                        {(
                          ["receipt", "kitchen", "kitchen-message", "bar"] as PrinterRole[]
                        ).map((role) => (
                          <label key={role} className="inline-flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={printer.roles.includes(role)}
                              onChange={() => togglePrinterRole(printer.id, role)}
                              className="h-4 w-4 rounded border-gray-300"
                            />
                            {role === "receipt"
                              ? translate("settingsPrinterRoleReceipt")
                              : role === "kitchen"
                                ? translate("settingsPrinterRoleKitchen")
                                : role === "kitchen-message"
                                  ? translate("settingsPrinterRoleKitchenMessage")
                                  : translate("settingsPrinterRoleBar")}
                          </label>
                        ))}
                      </div>
                    </div>
                    <label className="flex cursor-pointer items-start gap-3 rounded-lg border border-amber-200 bg-amber-50/60 p-3 sm:col-span-2 dark:border-amber-900/50 dark:bg-amber-950/20">
                      <input
                        type="checkbox"
                        checked={printer.legacyBitmap === true}
                        onChange={(event) =>
                          updatePrinter(printer.id, { legacyBitmap: event.target.checked })
                        }
                        className="mt-0.5 h-4 w-4 rounded border-gray-300"
                      />
                      <span className="text-sm">
                        <span className="font-medium text-gray-900 dark:text-gray-100">
                          {translate("settingsPrinterLegacyBitmap")} — {formatPrinterEndpoint(printer)}
                        </span>
                        <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                          {translate("settingsPrinterLegacyBitmapHint")}
                        </span>
                      </span>
                    </label>
                  </div>
                </div>
              ))}
            </div>

            <label className="mt-4 flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-gray-100 px-4 py-3 dark:border-gray-700">
              <div>
                <span className="text-sm text-gray-800 dark:text-gray-200">{translate("settingsAutoPrint")}</span>
                <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                  {translate("settingsAutoPrintHint")}
                </p>
              </div>
              <input
                type="checkbox"
                checked={draft.autoPrintOnPayment}
                onChange={(event) => updateDraft("autoPrintOnPayment", event.target.checked)}
                className="h-4 w-4 rounded border-gray-300"
              />
            </label>

            <div className="mt-4 rounded-lg border border-gray-100 p-4 dark:border-gray-700">
              <p className="text-sm font-semibold text-gray-900 dark:text-gray-100">
                {translate("settingsFulfillmentMode")}
              </p>
              <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                {translate("settingsFulfillmentModeHint")}
              </p>
              <div className="mt-3 space-y-2">
                {(
                  [
                    ["both", "settingsFulfillmentModeBoth"],
                    ["screen", "settingsFulfillmentModeScreen"],
                    ["paper", "settingsFulfillmentModePaper"],
                  ] as const
                ).map(([value, labelKey]) => (
                  <label
                    key={value}
                    className={`flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5 ${
                      draft.kitchenFulfillmentMode === value
                        ? "border-emerald-400 bg-emerald-50 dark:border-emerald-700 dark:bg-emerald-950/30"
                        : "border-gray-200 dark:border-gray-700"
                    }`}
                  >
                    <input
                      type="radio"
                      name="kitchenFulfillmentMode"
                      checked={draft.kitchenFulfillmentMode === value}
                      onChange={() => updateDraft("kitchenFulfillmentMode", value)}
                      className="mt-1"
                    />
                    <span className="text-sm text-gray-800 dark:text-gray-200">
                      {translate(labelKey)}
                    </span>
                  </label>
                ))}
              </div>
            </div>

            {draft.kitchenFulfillmentMode === "both" && (
              <label className="mt-3 flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-gray-100 px-4 py-3 dark:border-gray-700">
                <div className="min-w-0">
                  <span className="block text-sm text-gray-800 dark:text-gray-200">
                    {translate("settingsKitchenPrint")}
                  </span>
                  <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                    {translate("settingsKitchenPrintHint")}
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={draft.kitchenPrintEnabled}
                  onChange={(event) => updateDraft("kitchenPrintEnabled", event.target.checked)}
                  className="h-4 w-4 shrink-0 rounded border-gray-300"
                />
              </label>
            )}

            {draft.kitchenFulfillmentMode === "screen" && (
              <p className="mt-3 rounded-lg border border-gray-100 bg-gray-50 px-4 py-3 text-xs text-gray-600 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-400">
                {translate("settingsFulfillmentModeScreenNote")}
              </p>
            )}

            {draft.kitchenFulfillmentMode === "paper" && (
              <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900 dark:border-amber-900 dark:bg-amber-950/30 dark:text-amber-200">
                {translate("settingsFulfillmentModePaperNote")}
              </p>
            )}

            {((draft.kitchenFulfillmentMode === "both" && draft.kitchenPrintEnabled) ||
              draft.kitchenFulfillmentMode === "paper") && (
              <div className="mt-3 space-y-3">
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-gray-100 px-4 py-3 dark:border-gray-700">
                  <div className="min-w-0">
                    <span className="block text-sm text-gray-800 dark:text-gray-200">
                      {translate("settingsKitchenPrintViaStation")}
                    </span>
                    <span className="mt-0.5 block text-xs text-gray-500 dark:text-gray-400">
                      {translate("settingsKitchenPrintViaStationHint")}
                    </span>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.kitchenPrintViaStation}
                    onChange={(event) =>
                      updateDraft("kitchenPrintViaStation", event.target.checked)
                    }
                    className="h-4 w-4 shrink-0 rounded border-gray-300"
                  />
                </label>

                <div className="grid gap-3 sm:grid-cols-2">
                <label className="block text-sm">
                  <span className="text-gray-500 dark:text-gray-400">
                    {translate("settingsKitchenPrintPrimary")}
                  </span>
                  <select
                    value={draft.kitchenPrintPrimaryLang}
                    onChange={(event) =>
                      updateDraft(
                        "kitchenPrintPrimaryLang",
                        event.target.value as SettingsPageDraft["kitchenPrintPrimaryLang"],
                      )
                    }
                    className="pos-input mt-1"
                  >
                    <option value="zh">中文</option>
                    <option value="en">English</option>
                    <option value="cs">Čeština</option>
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="text-gray-500 dark:text-gray-400">
                    {translate("settingsKitchenPrintSecondary")}
                  </span>
                  <select
                    value={draft.kitchenPrintSecondaryLang}
                    onChange={(event) =>
                      updateDraft(
                        "kitchenPrintSecondaryLang",
                        event.target.value as SettingsPageDraft["kitchenPrintSecondaryLang"],
                      )
                    }
                    className="pos-input mt-1"
                  >
                    <option value="en">English</option>
                    <option value="zh">中文</option>
                    <option value="cs">Čeština</option>
                    <option value="none">{translate("settingsKitchenPrintLangNone")}</option>
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="text-gray-500 dark:text-gray-400">
                    {translate("settingsKitchenPrintOrderFontSize")}
                  </span>
                  <select
                    value={draft.kitchenPrintOrderFontSize}
                    onChange={(event) =>
                      updateDraft(
                        "kitchenPrintOrderFontSize",
                        event.target.value as SettingsPageDraft["kitchenPrintOrderFontSize"],
                      )
                    }
                    className="pos-input mt-1"
                  >
                    <option value="large">{translate("settingsKitchenPrintFontLarge")}</option>
                    <option value="xlarge">{translate("settingsKitchenPrintFontXLarge")}</option>
                    <option value="xxlarge">{translate("settingsKitchenPrintFontXXLarge")}</option>
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="text-gray-500 dark:text-gray-400">
                    {translate("settingsKitchenPrintMessageFontSize")}
                  </span>
                  <select
                    value={draft.kitchenPrintMessageFontSize}
                    onChange={(event) =>
                      updateDraft(
                        "kitchenPrintMessageFontSize",
                        event.target.value as SettingsPageDraft["kitchenPrintMessageFontSize"],
                      )
                    }
                    className="pos-input mt-1"
                  >
                    <option value="large">{translate("settingsKitchenPrintFontLarge")}</option>
                    <option value="xlarge">{translate("settingsKitchenPrintFontXLarge")}</option>
                    <option value="xxlarge">{translate("settingsKitchenPrintFontXXLarge")}</option>
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="text-gray-500 dark:text-gray-400">
                    {translate("settingsKitchenPrintClipTop")}
                  </span>
                  <div className="mt-2 flex items-center gap-3">
                    <input
                      type="range"
                      min={KITCHEN_CLIP_TOP_MM_MIN}
                      max={KITCHEN_CLIP_TOP_MM_MAX}
                      step={1}
                      value={draft.kitchenPrintClipTopMm}
                      onChange={(event) =>
                        updateDraft(
                          "kitchenPrintClipTopMm",
                          clampKitchenClipTopMm(Number(event.target.value)),
                        )
                      }
                      className="min-h-[44px] flex-1"
                    />
                    <span className="w-14 text-right text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                      {draft.kitchenPrintClipTopMm} mm
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    {translate("settingsKitchenPrintClipTopHint")}
                  </p>
                </label>
                <label className="block text-sm">
                  <span className="text-gray-500 dark:text-gray-400">
                    {translate("settingsKitchenPrintClipBottom")}
                  </span>
                  <div className="mt-2 flex items-center gap-3">
                    <input
                      type="range"
                      min={KITCHEN_CLIP_BOTTOM_MM_MIN}
                      max={KITCHEN_CLIP_BOTTOM_MM_MAX}
                      step={1}
                      value={draft.kitchenPrintClipBottomMm}
                      onChange={(event) =>
                        updateDraft(
                          "kitchenPrintClipBottomMm",
                          clampKitchenClipBottomMm(Number(event.target.value)),
                        )
                      }
                      className="min-h-[44px] flex-1"
                    />
                    <span className="w-14 text-right text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                      {draft.kitchenPrintClipBottomMm} mm
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    {translate("settingsKitchenPrintClipBottomHint")}
                  </p>
                </label>
                <label className="block text-sm sm:col-span-2">
                  <span className="text-gray-500 dark:text-gray-400">
                    {translate("settingsKitchenPrintItemGap")}
                  </span>
                  <div className="mt-2 flex items-center gap-3">
                    <input
                      type="range"
                      min={KITCHEN_ITEM_GAP_PX_MIN}
                      max={KITCHEN_ITEM_GAP_PX_MAX}
                      step={2}
                      value={draft.kitchenPrintItemGapPx}
                      onChange={(event) =>
                        updateDraft(
                          "kitchenPrintItemGapPx",
                          clampKitchenItemGapPx(Number(event.target.value)),
                        )
                      }
                      className="min-h-[44px] flex-1"
                    />
                    <span className="w-14 text-right text-sm font-semibold tabular-nums text-gray-900 dark:text-gray-100">
                      {draft.kitchenPrintItemGapPx} px
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                    {translate("settingsKitchenPrintItemGapHint")}
                  </p>
                  <KitchenTicketSpacingPreview
                    itemGapPx={draft.kitchenPrintItemGapPx}
                    clipTopMm={draft.kitchenPrintClipTopMm}
                    clipBottomMm={draft.kitchenPrintClipBottomMm}
                    fontSize={draft.kitchenPrintOrderFontSize}
                    fontWeight={draft.kitchenPrintOrderFontWeight}
                    layout={draft.kitchenPrintLayout}
                    primaryLang={draft.kitchenPrintPrimaryLang}
                    secondaryLang={draft.kitchenPrintSecondaryLang}
                    translate={translate}
                  />
                </label>
                <label className="block text-sm">
                  <span className="text-gray-500 dark:text-gray-400">
                    {translate("settingsKitchenPrintOrderFontWeight")}
                  </span>
                  <select
                    value={draft.kitchenPrintOrderFontWeight}
                    onChange={(event) =>
                      updateDraft(
                        "kitchenPrintOrderFontWeight",
                        event.target.value as SettingsPageDraft["kitchenPrintOrderFontWeight"],
                      )
                    }
                    className="pos-input mt-1"
                  >
                    <option value="normal">{translate("settingsReceiptWeightNormal")}</option>
                    <option value="bold">{translate("settingsReceiptWeightBold")}</option>
                    <option value="extrabold">{translate("settingsReceiptWeightExtraBold")}</option>
                  </select>
                </label>
                <label className="block text-sm">
                  <span className="text-gray-500 dark:text-gray-400">
                    {translate("settingsKitchenPrintMessageFontWeight")}
                  </span>
                  <select
                    value={draft.kitchenPrintMessageFontWeight}
                    onChange={(event) =>
                      updateDraft(
                        "kitchenPrintMessageFontWeight",
                        event.target.value as SettingsPageDraft["kitchenPrintMessageFontWeight"],
                      )
                    }
                    className="pos-input mt-1"
                  >
                    <option value="normal">{translate("settingsReceiptWeightNormal")}</option>
                    <option value="bold">{translate("settingsReceiptWeightBold")}</option>
                    <option value="extrabold">{translate("settingsReceiptWeightExtraBold")}</option>
                  </select>
                </label>
                </div>
                <KitchenPrintLayoutEditor
                  layout={draft.kitchenPrintLayout}
                  onChange={(layout) => updateDraft("kitchenPrintLayout", layout)}
                  translate={translate}
                />
              </div>
            )}

            <h3 className="mt-6 text-sm font-semibold text-gray-900 dark:text-gray-100">
              {translate("settingsReceiptPrintQuality")}
            </h3>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("settingsReceiptPrintQualityHint")}
            </p>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="block text-sm sm:col-span-2">
                <span className="text-gray-500 dark:text-gray-400">{translate("settingsReceiptFontFamily")}</span>
                <select
                  value={draft.receiptFontFamily}
                  onChange={(event) =>
                    updateDraft(
                      "receiptFontFamily",
                      event.target.value as SettingsPageDraft["receiptFontFamily"],
                    )
                  }
                  className="pos-input mt-1"
                >
                  {RECEIPT_FONT_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id} style={{ fontFamily: option.stack }}>
                      {translate(RECEIPT_FONT_LABEL_KEYS[option.id])}
                    </option>
                  ))}
                </select>
              </label>
              <label className="block text-sm">
                <span className="text-gray-500 dark:text-gray-400">{translate("settingsReceiptFontSize")}</span>
                <select
                  value={draft.receiptFontSize}
                  onChange={(event) =>
                    updateDraft("receiptFontSize", event.target.value as SettingsPageDraft["receiptFontSize"])
                  }
                  className="pos-input mt-1"
                >
                  <option value="normal">{translate("settingsReceiptFontNormal")}</option>
                  <option value="medium">{translate("settingsReceiptFontMedium")}</option>
                  <option value="large">{translate("settingsReceiptFontLarge")}</option>
                </select>
              </label>
              <label className="block text-sm">
                <span className="text-gray-500 dark:text-gray-400">{translate("settingsReceiptFontWeight")}</span>
                <select
                  value={draft.receiptFontWeight}
                  onChange={(event) =>
                    updateDraft(
                      "receiptFontWeight",
                      event.target.value as SettingsPageDraft["receiptFontWeight"],
                    )
                  }
                  className="pos-input mt-1"
                >
                  <option value="normal">{translate("settingsReceiptWeightNormal")}</option>
                  <option value="bold">{translate("settingsReceiptWeightBold")}</option>
                  <option value="extrabold">{translate("settingsReceiptWeightExtraBold")}</option>
                </select>
              </label>
            </div>

            <ReceiptSectionSizesEditor
              value={draft.receiptSectionSizes ?? DEFAULT_RECEIPT_SECTION_SIZES}
              onChange={(next) => updateDraft("receiptSectionSizes", next)}
              translate={translate}
            />

            <h3 className="mt-6 text-sm font-semibold text-gray-900 dark:text-gray-100">
              {translate("settingsBranding")}
            </h3>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("settingsBrandingHint")}
            </p>
            <ReceiptBrandingEditor
              draft={{
                ...draft.receiptBrandingVisibility,
                receiptHeaderTitle: draft.receiptHeaderTitle,
                receiptLegalName: draft.receiptLegalName,
                receiptAddress: draft.receiptAddress,
                receiptCompanyAddress: draft.receiptCompanyAddress,
                receiptIco: draft.receiptIco,
                receiptDic: draft.receiptDic,
                receiptPhone: draft.receiptPhone,
                receiptFooterNote: draft.receiptFooterNote,
              }}
              translate={translate}
              onChange={(patch) => {
                const visibilityKeys = [
                  "showHeaderTitle",
                  "showBrandAddress",
                  "showLegalName",
                  "showCompanyAddress",
                  "showIcoDic",
                  "showPhone",
                  "showFooter",
                ] as const;
                const visPatch: Partial<typeof draft.receiptBrandingVisibility> = {};
                for (const key of visibilityKeys) {
                  if (key in patch) {
                    visPatch[key] = patch[key] as boolean;
                  }
                }
                if (Object.keys(visPatch).length > 0) {
                  updateDraft("receiptBrandingVisibility", {
                    ...draft.receiptBrandingVisibility,
                    ...visPatch,
                  });
                }
                if (patch.receiptHeaderTitle !== undefined) {
                  updateDraft("receiptHeaderTitle", patch.receiptHeaderTitle);
                }
                if (patch.receiptLegalName !== undefined) {
                  updateDraft("receiptLegalName", patch.receiptLegalName);
                }
                if (patch.receiptAddress !== undefined) {
                  updateDraft("receiptAddress", patch.receiptAddress);
                }
                if (patch.receiptCompanyAddress !== undefined) {
                  updateDraft("receiptCompanyAddress", patch.receiptCompanyAddress);
                }
                if (patch.receiptIco !== undefined) updateDraft("receiptIco", patch.receiptIco);
                if (patch.receiptDic !== undefined) updateDraft("receiptDic", patch.receiptDic);
                if (patch.receiptPhone !== undefined) updateDraft("receiptPhone", patch.receiptPhone);
                if (patch.receiptFooterNote !== undefined) {
                  updateDraft("receiptFooterNote", patch.receiptFooterNote);
                }
              }}
            />

            <ReceiptPrintPreview
              draft={draft}
              translate={translate}
              onOpenFullPreview={() => {
                const previewTemplate = draftToReceiptTemplate(draft);
                openReceiptPreview(
                  buildTestReceiptData({
                    brandName: previewTemplate.brandName,
                    brandAddress: previewTemplate.brandAddress,
                    legalName: previewTemplate.legalName,
                    companyAddress: previewTemplate.companyAddress,
                    ico: previewTemplate.ico,
                    dic: previewTemplate.dic,
                    phone: previewTemplate.phone,
                    footerLines: previewTemplate.footerLines,
                  }),
                  {
                    template: previewTemplate,
                    font: {
                      receiptFontFamily: draft.receiptFontFamily,
                      receiptFontSize: draft.receiptFontSize,
                      receiptFontWeight: draft.receiptFontWeight,
                      receiptSectionSizes: draft.receiptSectionSizes,
                    },
                  },
                );
              }}
              onTestPrint={printTestReceipt}
            />
          </section>

        </div>
        )}

        {activeSettingsTab === "display" && (
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6">
          <section className="relative overflow-hidden rounded-xl border border-[#C9A88B]/30 bg-gradient-to-br from-[#161213] via-[#121215] to-[#0f172a] p-4 text-white shadow-sm sm:p-6">
            <div className="pointer-events-none absolute -right-8 -top-8 h-32 w-32 rounded-full bg-[#C9A88B]/10 blur-2xl" />
            <div className="relative flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <Snowflake className="h-5 w-5 text-sky-300" aria-hidden="true" />
                  <h2 className="font-semibold text-[#F5EDE4]">
                    {translate("settingsSeasonalThemeTitle")}
                  </h2>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      draft.christmasThemeEnabled
                        ? "border border-emerald-400/40 bg-emerald-500/15 text-emerald-200"
                        : "border border-white/15 bg-white/5 text-white/60"
                    }`}
                  >
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    {draft.christmasThemeEnabled
                      ? translate("settingsChristmasThemeActive")
                      : translate("settingsChristmasThemeInactive")}
                  </span>
                </div>
                <p className="mt-1.5 text-xs leading-relaxed text-white/65">
                  {translate("settingsSeasonalThemeHint")}
                </p>
              </div>
            </div>

            <label className="relative mt-4 flex cursor-pointer items-center justify-between gap-4 rounded-xl border border-white/12 bg-black/25 px-4 py-3.5 transition hover:border-[#C9A88B]/40">
              <div>
                <p className="text-sm font-semibold text-[#F5EDE4]">
                  {translate("settingsChristmasThemeLabel")}
                </p>
                <p className="mt-1 text-xs leading-relaxed text-white/60">
                  {translate("settingsChristmasThemeDesc")}
                </p>
              </div>
              <input
                type="checkbox"
                checked={draft.christmasThemeEnabled}
                onChange={(event) => {
                  const enabled = event.target.checked;
                  updateDraft("christmasThemeEnabled", enabled);
                  updateDraft("serverScreen", {
                    ...draft.serverScreen,
                    christmasThemeEnabled: enabled,
                  });
                }}
                className="h-5 w-5 shrink-0 rounded border-white/25 accent-[#C9A88B]"
              />
            </label>
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:p-6">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">
              {translate("settingsDisplayCurrency")}
            </h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("settingsDisplayCurrencyHint")}
            </p>

            <div className="mt-4 space-y-3">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-gray-100 px-4 py-3 dark:border-gray-700">
                <span className="text-sm text-gray-800 dark:text-gray-200">
                  {translate("settingsShowPricesOnOrder")}
                </span>
                <input
                  type="checkbox"
                  checked={draft.showPricesOnOrderScreen}
                  onChange={(event) => updateDraft("showPricesOnOrderScreen", event.target.checked)}
                  className="h-4 w-4 rounded border-gray-300"
                />
              </label>

              <div className="rounded-lg border border-gray-100 px-4 py-3 dark:border-gray-700">
                <p className="text-sm font-medium text-gray-800 dark:text-gray-200">
                  {translate("settingsMenuItemLayout")}
                </p>
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  {translate("settingsMenuItemLayoutHint")}
                </p>
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {(
                    [
                      { value: "vertical", label: translate("settingsMenuLayoutVertical") },
                      { value: "horizontal", label: translate("settingsMenuLayoutHorizontal") },
                    ] as const
                  ).map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => updateDraft("menuItemLayout", option.value)}
                      className={`min-h-[44px] rounded-lg border px-3 py-2.5 text-left text-sm font-semibold transition ${
                        draft.menuItemLayout === option.value
                          ? "border-emerald-500 bg-emerald-50 text-emerald-800 dark:border-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-200"
                          : "border-gray-200 bg-white text-gray-700 hover:border-gray-300 dark:border-gray-600 dark:bg-gray-900 dark:text-gray-200"
                      }`}
                    >
                      {option.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-gray-100 px-4 py-3 dark:border-gray-700">
                <span className="text-sm text-gray-800 dark:text-gray-200">
                  {translate("settingsRoundPrices")}
                </span>
                <input
                  type="checkbox"
                  checked={draft.enablePriceRounding}
                  onChange={(event) => updateDraft("enablePriceRounding", event.target.checked)}
                  className="h-4 w-4 rounded border-gray-300"
                />
              </label>
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-gray-100 px-4 py-3 dark:border-gray-700">
                <span className="text-sm text-gray-800 dark:text-gray-200">
                  {translate("settingsShowEurCurrency")}
                </span>
                <input
                  type="checkbox"
                  checked={draft.showEurCurrency}
                  onChange={(event) => updateDraft("showEurCurrency", event.target.checked)}
                  className="h-4 w-4 rounded border-gray-300"
                />
              </label>
              {draft.showEurCurrency && (
                <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-gray-100 px-4 py-3 dark:border-gray-700">
                  <div>
                    <span className="text-sm text-gray-800 dark:text-gray-200">
                      {translate("settingsShowEurOnMenu")}
                    </span>
                    <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
                      {translate("settingsShowEurOnMenuHint")}
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={draft.showEurOnMenu}
                    onChange={(event) => updateDraft("showEurOnMenu", event.target.checked)}
                    className="h-4 w-4 shrink-0 rounded border-gray-300"
                  />
                </label>
              )}
            </div>

            {draft.showEurCurrency && (
              <label className="mt-4 block text-sm">
                <span className="text-gray-500 dark:text-gray-400">
                  {translate("settingsEurExchangeRate")}
                </span>
                <div className="mt-1 flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    step={0.01}
                    value={draft.eurExchangeRate}
                    onChange={(event) => updateDraft("eurExchangeRate", Number(event.target.value))}
                    className="pos-input"
                  />
                  <span className="shrink-0 text-gray-600 dark:text-gray-300">Kč</span>
                </div>
              </label>
            )}
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:p-6">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">{translate("receiptCurrency")}</h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("settingsReceiptCurrencyHint")}
            </p>
            <div className="mt-4 space-y-3">
              <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-gray-100 px-4 py-3 dark:border-gray-700">
                <span className="text-sm text-gray-800 dark:text-gray-200">{translate("showUsdOnReceipt")}</span>
                <input
                  type="checkbox"
                  checked={receiptShowUsd}
                  onChange={(event) => setReceiptShowUsd(event.target.checked)}
                  className="h-4 w-4 rounded border-gray-300"
                />
              </label>
            </div>
            {receiptShowUsd && (
              <div className="mt-4">
                <label className="block text-sm">
                  <span className="text-gray-500 dark:text-gray-400">{translate("usdRate")}</span>
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      type="number"
                      min={1}
                      step={0.01}
                      value={usdRate}
                      onChange={(event) => setUsdRate(Number(event.target.value))}
                      className="w-full rounded-lg border border-gray-200 px-3 py-2 text-sm text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100"
                    />
                    <span className="shrink-0 text-gray-600 dark:text-gray-300">Kč</span>
                  </div>
                </label>
              </div>
            )}
          </section>
        </div>
        )}

        {activeSettingsTab === "menu" && (
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6">
          <MenuCustomizationManager
            menuItems={menuItems}
            categories={categories}
            onChange={() => onMenuChange?.()}
          />
        </div>
        )}

        {activeSettingsTab === "marquee" && (
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6">
          <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:p-6">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">
              {translate("settingsMarquee")}
            </h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("settingsMarqueeHint")}
            </p>

            <div className="mt-4">
              <MarqueeSettingsEditor
                value={draft.marqueeConfigs}
                onChange={(next) => updateDraft("marqueeConfigs", next)}
              />
            </div>
          </section>

        </div>
        )}

        {activeSettingsTab === "reservations" && (
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6">
          <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:p-6">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">
              {translate("settingsReservationSlots")}
            </h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("settingsReservationSlotsHint")}
            </p>

            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <label className="block text-sm">
                <span className="text-gray-500 dark:text-gray-400">{translate("settingsSlotInterval")}</span>
                <select
                  value={draft.reservationTimeStep}
                  onChange={(event) => updateDraft("reservationTimeStep", Number(event.target.value))}
                  className="pos-input mt-1"
                >
                  <option value={15}>{translate("settingsSlot15")}</option>
                  <option value={30}>{translate("settingsSlot30")}</option>
                  <option value={60}>{translate("settingsSlot60")}</option>
                </select>
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{translate("settingsSlotIntervalHint")}</p>
              </label>
              <label className="block text-sm">
                <span className="text-gray-500 dark:text-gray-400">
                  {translate("settingsTableHoldingTime")}
                </span>
                  <input
                  type="number"
                  min={15}
                  step={15}
                  value={draft.reservationTableHoldingTime}
                  onChange={(event) =>
                    updateDraft(
                      "reservationTableHoldingTime",
                      Math.max(15, Number(event.target.value) || 30),
                    )
                  }
                  className="pos-input mt-1"
                />
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  {translate("settingsReservationHoldingHint")}
                </p>
              </label>
              <label className="block text-sm">
                <span className="text-gray-500 dark:text-gray-400">
                  {translate("settingsMaxGuestsPerSlot")}
                </span>
                <input
                  type="number"
                  min={1}
                  max={200}
                  value={draft.reservationMaxGuestsPerSlot}
                  onChange={(event) =>
                    updateDraft("reservationMaxGuestsPerSlot", Number(event.target.value))
                  }
                  className="pos-input mt-1"
                />
              </label>
              <label className="block text-sm">
                <span className="text-gray-500 dark:text-gray-400">
                  {translate("settingsReservationDuration")}
                </span>
                <input
                  type="number"
                  min={60}
                  max={240}
                  step={1}
                  disabled={!["admin", "manager"].includes(currentStaffUser?.role ?? "")}
                  value={draft.reservationDurationMinutes}
                  onChange={(event) =>
                    updateDraft("reservationDurationMinutes", Number(event.target.value))
                  }
                  className="pos-input mt-1"
                />
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                  {translate("settingsReservationDurationHint")}
                </p>
              </label>
              <label className="block text-sm">
                <span className="text-gray-500 dark:text-gray-400">
                  {translate("settingsMapResTickerSeconds")}
                </span>
                <input
                  type="number"
                  min={2}
                  max={30}
                  step={1}
                  value={draft.mapReservationTickerSeconds}
                  onChange={(event) =>
                    updateDraft(
                      "mapReservationTickerSeconds",
                      Math.min(30, Math.max(2, Number(event.target.value) || 6)),
                    )
                  }
                  className="pos-input mt-1"
                />
                <span className="mt-1 block text-[11px] text-gray-400 dark:text-gray-500">
                  {translate("settingsMapResTickerSecondsHint")}
                </span>
              </label>
            </div>

            <h3 className="mt-6 text-sm font-semibold text-gray-900 dark:text-gray-100">
              {translate("settingsResReminderLeads")}
            </h3>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("settingsResReminderLeadsHint")}
            </p>
            <div className="mt-3 grid gap-2 sm:grid-cols-3">
              {(
                [
                  { value: "15" as const, labelKey: "settingsResReminder15" as const },
                  { value: "30" as const, labelKey: "settingsResReminder30" as const },
                  { value: "both" as const, labelKey: "settingsResReminderBoth" as const },
                ] as const
              ).map((option) => {
                const selected = draft.reservationReminderMode === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    onClick={() => updateDraft("reservationReminderMode", option.value)}
                    className={`rounded-xl border px-3 py-3 text-left text-sm font-semibold transition ${
                      selected
                        ? "border-emerald-500 bg-emerald-50 text-emerald-900 dark:border-emerald-600 dark:bg-emerald-950/40 dark:text-emerald-100"
                        : "border-gray-200 bg-white text-gray-700 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200"
                    }`}
                  >
                    {translate(option.labelKey)}
                  </button>
                );
              })}
            </div>

            <h3 className="mt-6 text-sm font-semibold text-gray-900 dark:text-gray-100">
              {translate("settingsOperatingHours")}
            </h3>
            <div className="mt-3 space-y-2">
              {WEEKDAY_KEYS.map((day) => {
                const dayConfig = draft.reservationOperatingHours[day];
                return (
                  <div
                    key={day}
                    className="grid gap-2 rounded-lg border border-gray-100 px-3 py-3 dark:border-gray-700 sm:grid-cols-[1.2fr_auto_auto_auto]"
                  >
                    <div className="flex items-center justify-between gap-3 sm:justify-start">
                      <span className="text-sm font-medium text-gray-900 dark:text-gray-100">
                        {weekdayLabels[day]}
                      </span>
                      <label className="flex cursor-pointer items-center gap-2 text-xs text-gray-600 dark:text-gray-300">
                        <input
                          type="checkbox"
                          checked={dayConfig.enabled}
                          onChange={(event) =>
                            updateOperatingHours(day, { enabled: event.target.checked })
                          }
                          className="h-4 w-4 rounded border-gray-300"
                        />
                        {translate("settingsDayEnabled")}
                      </label>
                    </div>
                    <label className="block text-xs">
                      <span className="text-gray-500 dark:text-gray-400">{translate("settingsOpenTime")}</span>
                      <input
                        type="time"
                        value={dayConfig.open}
                        disabled={!dayConfig.enabled}
                        onChange={(event) => updateOperatingHours(day, { open: event.target.value })}
                        className="pos-input mt-1 disabled:opacity-50"
                      />
                    </label>
                    <label className="block text-xs">
                      <span className="text-gray-500 dark:text-gray-400">{translate("settingsCloseTime")}</span>
                      <input
                        type="time"
                        value={dayConfig.close}
                        disabled={!dayConfig.enabled}
                        onChange={(event) => updateOperatingHours(day, { close: event.target.value })}
                        className="pos-input mt-1 disabled:opacity-50"
                      />
                    </label>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:p-6">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">
              {translate("settingsAnnouncementTitleSection")}
            </h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("settingsAnnouncementHint")}
            </p>
            <div className="mt-4">
              <GuestAnnouncementSettingsEditor
                value={draft.guestAnnouncementBanner}
                onChange={(next) => updateDraft("guestAnnouncementBanner", next)}
                translate={translate}
              />
            </div>
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:p-6">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">
              {translate("settingsResGuestVenue")}
            </h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("settingsResGuestVenueHint")}
            </p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <label className="block text-sm sm:col-span-2">
                <span className="text-gray-500 dark:text-gray-400">
                  {translate("settingsResGuestRestaurantName")}
                </span>
                <input
                  type="text"
                  value={draft.reservationGuestVenue.restaurantName}
                  onChange={(event) =>
                    updateDraft("reservationGuestVenue", {
                      ...draft.reservationGuestVenue,
                      restaurantName: event.target.value,
                    })
                  }
                  className="pos-input mt-1"
                />
              </label>
              <label className="block text-sm sm:col-span-2">
                <span className="text-gray-500 dark:text-gray-400">
                  {translate("settingsResGuestAddress")}
                </span>
                <input
                  type="text"
                  value={draft.reservationGuestVenue.address}
                  onChange={(event) =>
                    updateDraft("reservationGuestVenue", {
                      ...draft.reservationGuestVenue,
                      address: event.target.value,
                    })
                  }
                  className="pos-input mt-1"
                />
              </label>
              <label className="block text-sm">
                <span className="text-gray-500 dark:text-gray-400">
                  {translate("settingsResGuestPhone")}
                </span>
                <input
                  type="text"
                  value={draft.reservationGuestVenue.phone}
                  onChange={(event) =>
                    updateDraft("reservationGuestVenue", {
                      ...draft.reservationGuestVenue,
                      phone: event.target.value,
                    })
                  }
                  className="pos-input mt-1"
                />
              </label>
              <label className="block text-sm">
                <span className="text-gray-500 dark:text-gray-400">
                  {translate("settingsResGuestEmail")}
                </span>
                <input
                  type="email"
                  value={draft.reservationGuestVenue.email}
                  onChange={(event) =>
                    updateDraft("reservationGuestVenue", {
                      ...draft.reservationGuestVenue,
                      email: event.target.value,
                    })
                  }
                  className="pos-input mt-1"
                />
              </label>
            </div>
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-4 dark:border-gray-700 dark:bg-gray-800 sm:p-6">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">
              {translate("settingsResGuestForm")}
            </h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("settingsResGuestFormHint")}
            </p>
            <div className="mt-4">
              <ReservationGuestFormSettingsEditor
                requiredFields={draft.reservationRequiredFields}
                eventTypes={draft.reservationEventTypes}
                guestTexts={draft.reservationGuestTexts}
                onRequiredFieldsChange={(next) => updateDraft("reservationRequiredFields", next)}
                onEventTypesChange={(next) => updateDraft("reservationEventTypes", next)}
                onGuestTextsChange={(next) => updateDraft("reservationGuestTexts", next)}
                translate={translate}
              />
            </div>
          </section>

        </div>
        )}

        {activeSettingsTab === "chat" && (
        <div className="mx-auto grid max-w-3xl grid-cols-1 gap-6">
          <section className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">
              {translate("guestChatSettingsTitle")}
            </h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("guestChatSettingsHint")}
            </p>

            <label className="mt-4 flex items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
              <input
                type="checkbox"
                checked={draft.guestChat.enabled}
                onChange={(event) =>
                  updateDraft("guestChat", {
                    ...draft.guestChat,
                    enabled: event.target.checked,
                  })
                }
              />
              {translate("guestChatEnabled")}
            </label>

            <label className="mt-4 block text-sm">
              <span className="text-gray-500 dark:text-gray-400">{translate("guestChatWelcome")}</span>
              <textarea
                rows={2}
                value={draft.guestChat.welcomeMessage}
                onChange={(event) =>
                  updateDraft("guestChat", {
                    ...draft.guestChat,
                    welcomeMessage: event.target.value,
                  })
                }
                className="pos-input mt-1"
              />
            </label>

            <label className="mt-4 block text-sm">
              <span className="text-gray-500 dark:text-gray-400">{translate("guestChatOffline")}</span>
              <textarea
                rows={2}
                value={draft.guestChat.offlineMessage}
                onChange={(event) =>
                  updateDraft("guestChat", {
                    ...draft.guestChat,
                    offlineMessage: event.target.value,
                  })
                }
                className="pos-input mt-1"
              />
            </label>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <label className="block text-sm">
                <span className="text-gray-500 dark:text-gray-400">
                  {translate("guestChatUnansweredMinutes")}
                </span>
                <input
                  type="number"
                  min={1}
                  max={120}
                  value={draft.guestChat.unansweredMinutes}
                  onChange={(event) =>
                    updateDraft("guestChat", {
                      ...draft.guestChat,
                      unansweredMinutes: Math.min(
                        120,
                        Math.max(1, Number(event.target.value) || 5),
                      ),
                    })
                  }
                  className="pos-input mt-1"
                />
              </label>
              <label className="block text-sm">
                <span className="text-gray-500 dark:text-gray-400">
                  {translate("guestChatArchiveHours")}
                </span>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={draft.guestChat.autoArchiveHours}
                  onChange={(event) =>
                    updateDraft("guestChat", {
                      ...draft.guestChat,
                      autoArchiveHours: Math.min(
                        720,
                        Math.max(1, Number(event.target.value) || 72),
                      ),
                    })
                  }
                  className="pos-input mt-1"
                />
              </label>
            </div>

            <label className="mt-4 flex items-center gap-2 text-sm text-gray-800 dark:text-gray-200">
              <input
                type="checkbox"
                checked={draft.guestChat.onlineDuringBusinessHours}
                onChange={(event) =>
                  updateDraft("guestChat", {
                    ...draft.guestChat,
                    onlineDuringBusinessHours: event.target.checked,
                  })
                }
              />
              {translate("guestChatOnlineHours")}
            </label>
          </section>
        </div>
        )}

        {activeSettingsTab === "vouchers" && (
        <div className="mx-auto grid max-w-6xl grid-cols-1 gap-6">
          <section className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">
              {translate("voucherSettingsTitle")}
            </h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("voucherSettingsHint")}
            </p>
            <div className="mt-4">
              <VoucherSettingsFields
                value={draft.voucher}
                onChange={(next) => updateDraft("voucher", next)}
                labels={{
                  enabled: translate("voucherEnabled"),
                  denominations: translate("voucherDenominations"),
                  accountHolder: translate("voucherAccountHolder"),
                  accountNumber: translate("voucherAccountNumber"),
                  iban: translate("voucherIban"),
                  bankName: translate("voucherBankName"),
                  bicSwift: translate("voucherBicSwift"),
                  validityDays: translate("voucherValidityDays"),
                  bankPaymentNote: translate("voucherBankPaymentNote"),
                  processingMessage: translate("voucherProcessingMessage"),
                  confirmationEmailSubject: translate("voucherConfirmEmailSubject"),
                  issuedEmailSubject: translate("voucherIssuedEmailSubject"),
                }}
              />
            </div>
          </section>
        </div>
        )}

        {activeSettingsTab === "sounds" && (
          <NotificationSoundSettingsEditor value={draft.soundConfigs} onChange={next => updateDraft("soundConfigs", next)} />
        )}

        {activeSettingsTab === "cfd" && (
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6">
          <section className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">{translate("settingsCustomerDisplay")}</h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{translate("settingsCustomerDisplayHint")}</p>
            <label className="mt-5 flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
              <div>
                <span className="text-sm font-medium text-gray-800 dark:text-gray-200">{translate("settingsShowEurOnClient")}</span>
                <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{translate("settingsShowEurOnClientHint")}</p>
              </div>
              <input type="checkbox" checked={draft.showEurOnClient} onChange={event => updateDraft("showEurOnClient",event.target.checked)} className="h-4 w-4 shrink-0 rounded border-gray-300" />
            </label>
            {draft.showEurOnClient && (
              <label className="mt-4 block text-sm text-gray-600 dark:text-gray-300">
                {translate("settingsEurExchangeRate")}
                <input type="number" min={1} step={0.01} value={draft.eurExchangeRate} onChange={event => updateDraft("eurExchangeRate",Number(event.target.value))} className="pos-input mt-1" />
              </label>
            )}

            <div className="mt-6 space-y-3">
              <p className="text-sm font-medium text-gray-800 dark:text-gray-200">{translate("settingsCfdAdVideo")}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">{translate("settingsCfdAdVideoHint")}</p>
              <CfdSlideshowManager embedded />
            </div>
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
            <div className="space-y-3">
              <p className="text-sm font-medium text-gray-800 dark:text-gray-200">{translate("settingsCfdReviewQr")}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400">{translate("settingsCfdReviewQrHint")}</p>
              {settings.cfdReviewQrImageUrl.trim() ? (
                <div className="mt-2 inline-block rounded-lg border border-gray-200 bg-white p-3 dark:border-gray-700">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={settings.cfdReviewQrImageUrl}
                    alt="Review QR"
                    width={160}
                    height={160}
                    className="h-40 w-40 object-contain"
                  />
                </div>
              ) : (
                <p className="text-xs text-amber-700 dark:text-amber-300">{translate("settingsCfdNoQr")}</p>
              )}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => cfdQrInputRef.current?.click()}
                  className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white"
                >
                  {settings.cfdReviewQrImageUrl.trim()
                    ? translate("settingsCfdChangeQr")
                    : translate("settingsCfdUploadQr")}
                </button>
                {settings.cfdReviewQrImageUrl.trim() && (
                  <button
                    type="button"
                    onClick={() => void clearCfdQrImage()}
                    className="rounded-lg border border-gray-300 px-4 py-2 text-sm font-semibold dark:border-gray-600"
                  >
                    {translate("settingsCfdRemoveQr")}
                  </button>
                )}
                <input
                  ref={cfdQrInputRef}
                  type="file"
                  accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(event) => void handleCfdQrUpload(event)}
                />
              </div>
            </div>
          </section>
        </div>
        )}

        {activeSettingsTab === "serverScreen" && (
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6">
          <section className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
            <ServerScreenSettingsEditor
              value={draft.serverScreen ?? {
                ...DEFAULT_SERVER_SCREEN_CONFIG,
                languages: [...DEFAULT_SERVER_SCREEN_CONFIG.languages],
                forceChineseMenuItemIds: [
                  ...(DEFAULT_SERVER_SCREEN_CONFIG.forceChineseMenuItemIds ?? []),
                ],
              }}
              onChange={(serverScreen) => updateDraft("serverScreen", serverScreen)}
              translate={translate}
              menuItems={menuItems}
              language={language}
            />
          </section>
        </div>
        )}

        {activeSettingsTab === "devices" && (
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6">
          <section className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">{translate("devices")}</h2>
            <ul className="mt-4 space-y-2">
              {devices.map(({ href, label, icon: Icon, desc }) => (
                <li key={href}>
                  <Link
                    href={href}
                    className="flex items-center gap-4 rounded-lg border border-gray-100 px-4 py-3 transition-colors hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-700/50"
                  >
                    <Icon className="h-5 w-5 text-gray-400 dark:text-gray-500" />
                    <div>
                      <p className="text-sm font-medium text-gray-900 dark:text-gray-100">{label}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">{desc}</p>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        </div>
        )}

        {activeSettingsTab === "general" && (
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6 md:grid-cols-2">
          <SidebarNavOrderEditor value={draft.sidebarNavOrder} onChange={order => updateDraft("sidebarNavOrder", order)} disabled={saving}/>
          <section className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">{translate("language")}</h2>
            <LanguageSelector variant="flag-menu" className="mt-3" />
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-6 dark:border-gray-700 dark:bg-gray-800">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">{translate("settingsTabTheme")}</h2>
            <WebsiteThemeSelector />
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-6 md:col-span-2 dark:border-gray-700 dark:bg-gray-800">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">
              {translate("settingsNavVisibilityTitle")}
            </h2>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {translate("settingsNavVisibilityHint")}
            </p>
            <ul className="mt-4 grid gap-2 sm:grid-cols-2">
              {(
                [
                  { id: "map" as const, labelKey: "map" as const },
                  { id: "reservations" as const, labelKey: "reservations" as const },
                  { id: "guestChat" as const, labelKey: "guestChatTitle" as const },
                  { id: "vouchers" as const, labelKey: "vouchersTitle" as const },
                  { id: "history" as const, labelKey: "history" as const },
                  { id: "summary" as const, labelKey: "summary" as const },
                  { id: "storage" as const, labelKey: "storage" as const },
                  { id: "dynamicQr" as const, labelKey: "dynamicQrServices" as const },
                  { id: "about" as const, labelKey: "about" as const },
                ] as const
              ).map((item) => {
                const visible = !draft.hiddenSidebarNav.includes(item.id);
                return (
                  <li key={item.id}>
                    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-gray-100 px-4 py-3 dark:border-gray-700">
                      <span className="text-sm text-gray-800 dark:text-gray-200">
                        {translate(item.labelKey)}
                      </span>
                      <input
                        type="checkbox"
                        checked={visible}
                        onChange={(event) => {
                          const next = event.target.checked
                            ? draft.hiddenSidebarNav.filter((tab) => tab !== item.id)
                            : [...draft.hiddenSidebarNav, item.id];
                          updateDraft("hiddenSidebarNav", next);
                        }}
                        className="h-4 w-4 rounded border-gray-300"
                      />
                    </label>
                  </li>
                );
              })}
              <li>
                <div className="flex items-center justify-between gap-3 rounded-lg border border-dashed border-gray-200 px-4 py-3 opacity-80 dark:border-gray-700">
                  <span className="text-sm text-gray-800 dark:text-gray-200">
                    {translate("settings")}
                  </span>
                  <span className="text-xs font-medium text-gray-500 dark:text-gray-400">
                    {translate("settingsNavAlwaysVisible")}
                  </span>
                </div>
              </li>
            </ul>
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-6 md:col-span-2 dark:border-gray-700 dark:bg-gray-800">
            <h2 className="font-semibold text-gray-900 dark:text-gray-100">
              {translate("settingsAutoSyncTitle")}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-gray-600 dark:text-gray-400">
              {translate("settingsAutoSyncHint")}
            </p>
          </section>

          <section className="rounded-xl border border-gray-200 bg-white p-6 md:col-span-2 dark:border-gray-700 dark:bg-gray-800">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="font-semibold text-gray-900 dark:text-gray-100">
                  {translate("settingsChangelogPopup")}
                </h2>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {translate("settingsChangelogPopupHint")}
                </p>
              </div>
              <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-gray-200 px-3 py-2 dark:border-gray-700">
                <input
                  type="checkbox"
                  checked={draft.changelogPopupEnabled}
                  onChange={(event) => updateDraft("changelogPopupEnabled", event.target.checked)}
                  className="h-4 w-4 rounded border-gray-300"
                />
                <span className="text-sm font-medium text-gray-800 dark:text-gray-200">
                  {translate("settingsChangelogPopupEnabled")}
                </span>
              </label>
            </div>

            <div className="mt-4 grid gap-4">
              <label className="block text-sm">
                <span className="text-gray-500 dark:text-gray-400">
                  {translate("settingsChangelogPopupTitle")}
                </span>
                <input
                  type="text"
                  value={draft.changelogPopupTitle}
                  onChange={(event) => updateDraft("changelogPopupTitle", event.target.value)}
                  className="pos-input mt-1"
                  placeholder={translate("changelogPopupDefaultTitle")}
                />
              </label>
              <label className="block text-sm">
                <span className="text-gray-500 dark:text-gray-400">
                  {translate("settingsChangelogPopupBody")}
                </span>
                <textarea
                  value={draft.changelogPopupBody}
                  onChange={(event) => updateDraft("changelogPopupBody", event.target.value)}
                  rows={8}
                  className="pos-input mt-1 min-h-[160px] resize-y font-mono text-sm"
                  placeholder={translate("settingsChangelogPopupBodyPlaceholder")}
                />
                <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">
                  {translate("settingsChangelogPopupBodyHint")}
                </span>
              </label>
            </div>
          </section>
        </div>
        )}

        {activeSettingsTab === "staff" && (
          <div className="mx-auto max-w-5xl">
            <StaffView embedded onRefresh={() => void refreshStaffList()} />
          </div>
        )}

        {activeSettingsTab === "security" && (
        <div className="mx-auto grid max-w-5xl grid-cols-1 gap-6">
          <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-900 dark:bg-amber-950/30 sm:p-6">
            <h2 className="font-semibold text-amber-900 dark:text-amber-200">
              {translate("settingsAdminSecurity")}
            </h2>
            <p className="mt-1 text-sm text-amber-800 dark:text-amber-300">
              {translate("settingsAdminSecurityHint")}
            </p>

            <div className="mt-4">
              <ManagerPasscodeChangeForm onSuccess={() => void refreshSettings()} />
            </div>

            <p className="mt-4 text-xs text-amber-800 dark:text-amber-400">
              {translate("settingsManagerPasscodeHint")}
            </p>
          </section>
        </div>
        )}
      </div>
      </div>
    </div>
  );
}
