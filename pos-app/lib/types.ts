import type { ReceiptBrandingVisibility } from "@/lib/receipt-branding";
import type { MenuCategory } from "@/lib/menu-categories";
import type { KitchenPrintLayout } from "@/lib/kitchen-print-layout";
import type { ReceiptSectionSizes } from "@/lib/receipt-section-sizes";
import type { KitchenFulfillmentMode } from "@/lib/kitchen-fulfillment-mode";
import type { TaxGroup } from "@/lib/receipt-config";
import type { ServiceChannel } from "@/lib/tax-summary";
import type {
  ReservationEventTypeOption,
  ReservationGuestTexts,
  ReservationGuestVenue,
  ReservationRequiredFields,
} from "@/lib/reservation-guest-form";
import type { GuestAnnouncementBanner } from "@/lib/guest-announcement";
import type { GuestChatConfig } from "@/lib/guest-chat";
import type { VoucherConfig } from "@/lib/voucher";

export type TableStatus = "empty" | "waiting" | "ready";
export type TableShape = "square" | "round";
export type OrderItemStatus = "pending" | "held" | "preparing" | "ready" | "served";
/** Coarse KDS lane status for auto-serve / cancel / acknowledge. */
export type KitchenStatus = "pending" | "ready" | "served" | "cancelled" | "archived";
export type TablePaymentStatus = "unpaid" | "paid";
export type TableFulfillmentStatus = "in_progress" | "completed";
export type Station = "kitchen" | "bar";
export type PaymentMethod = "cash" | "card";
export type DiscountType = "percent" | "fixed";
export type SplitMode = "total" | "equal" | "items";
/** Chinese is retained for legacy content/printing; UI selectors use en/cs/vi. */
export type LanguageCode = "en" | "cs" | "vi" | "zh";
export type ThemeMode = "dark";
export type ServerScreenLanguageMode = "single" | "bilingual" | "multilingual";

export interface ServerScreenConfig {
  /** Shared venue theme; absent keeps existing device preferences. */
  sharedTheme?: ThemeMode;
  languageMode: ServerScreenLanguageMode;
  /** Ordered languages used for display / rotation. */
  languages: LanguageCode[];
  autoRotateLanguage: boolean;
  /**
   * When true, Kitchen (/kds) mirrors Client Screen checkout/payment overlay
   * while staff is taking payment. Bar (/bar) is never affected.
   */
  showPaymentOverlayOnKds: boolean;
  /**
   * When true (default), grill/BBQ dishes and first-order companions
   * also show Chinese under the active KDS/Bar language.
   */
  showChineseForGrill: boolean;
  /**
   * Menu item ids that always show Chinese on KDS/Bar (in addition to the
   * active server-screen language).
   */
  forceChineseMenuItemIds: string[];
  /**
   * When true, KDS displays Chinese as primary name and English as secondary.
   * Default false (English primary as usual).
   */
  kitchenChinesePrimary?: boolean;
  /** Restaurant-wide festive Christmas visual theme synchronized across all screens. */
  christmasThemeEnabled?: boolean;
}
export type NavId =
  | "map"
  | "reservations"
  | "history"
  | "summary"
  | "storage"
  | "dynamicQr"
  | "guestChat"
  | "vouchers"
  | "referrals"
  | "staff"
  | "settings"
  | "about";

export type WeekdayKey =
  | "monday"
  | "tuesday"
  | "wednesday"
  | "thursday"
  | "friday"
  | "saturday"
  | "sunday";

export interface DayOperatingHours {
  enabled: boolean;
  open: string;
  close: string;
}

export type ReservationOperatingHours = Record<WeekdayKey, DayOperatingHours>;

/** Thermal receipt font size preset (maps to px in receipt-print-styles). */
export type ReceiptFontSize = "normal" | "medium" | "large";

/** Thermal receipt ink density / boldness preset. */
export type ReceiptFontWeight = "normal" | "semibold" | "bold" | "extrabold";

/** Thermal receipt font family preset (system fonts for reliable printing). */
export type ReceiptFontFamily =
  | "courier"
  | "consolas"
  | "arial"
  | "tahoma"
  | "georgia"
  | "lucida";

/** Menu picker tile layout on order screen. */
export type MenuItemLayout = "vertical" | "horizontal";

export type MenuSortMode = "custom" | "alphabetical";

export type MarqueeSurface = "pos" | "client" | "kds" | "bar";

export interface MarqueeSurfaceConfig {
  enabled: boolean;
  /** Non-empty strings scroll one after another (not simultaneous). */
  messages: string[];
  durationSeconds: number;
  fontFamily: ReceiptFontFamily;
  /** ISO datetime — hide after this moment (empty = no expiry) */
  endAt: string;
}

export type MarqueeConfigs = Record<MarqueeSurface, MarqueeSurfaceConfig>;

export type CfdSlideshowMediaType = "image" | "video" | "gif";

export interface CfdSlideshowItem {
  id: string;
  url: string;
  type: CfdSlideshowMediaType;
  /** Still images default to 12s when omitted */
  durationSeconds?: number;
}

/** Roles a network thermal printer can serve. */
export type PrinterRole = "receipt" | "kitchen" | "kitchen-message" | "bar";

/** LAN thermal printer targeted via the local print bridge. */
export interface NetworkPrinter {
  id: string;
  name: string;
  host: string;
  port: string;
  enabled: boolean;
  roles: PrinterRole[];
  /** Per IP (bridge): rasterize text → ESC/POS bitmap. Fixes garbled fonts on old thermals. */
  legacyBitmap?: boolean;
}

export type NotificationSoundCategory = "kitchen" | "bar" | "newReservation" | "cancelledReservation";
export type NotificationSoundSettings = Record<NotificationSoundCategory, { sounds: string[]; enabled: boolean }>;

/** Configurable alert sounds (paths under /public/sounds). */
export interface SoundConfigs {
  library: { url: string; name: string }[];
  notifications: NotificationSoundSettings;
  callWaiter: string;
  /** Kitchen / bar KDS new ticket bell. */
  newOrder: string;
  /** Main POS when a new order is recorded. */
  mainNewOrder: string;
  /** Main POS when an item is marked ready. */
  itemReady: string;
  paymentSuccess: string;
  /** Floor prep popup before a reservation arrives. */
  reservationReminder: string;
  /** Client Screen welcome after reservation check-in. */
  cfdWelcome: string;
  /** POS alert when a guest sends Chat With Us message. */
  guestChat: string;
}

/** Languages printed on kitchen tickets (large primary + optional secondary). */
export type KitchenPrintLanguage = "zh" | "en" | "cs";

/** Bitmap text size for kitchen order / message tickets (Large = minimum). */
export type KitchenPrintFontSize = "large" | "xlarge" | "xxlarge";

export type {
  KitchenPrintLayout,
  KitchenPrintLayoutAlign,
  KitchenPrintLayoutElement,
  KitchenPrintLayoutSizeScale,
  KitchenPrintMessageTicketLayout,
  KitchenPrintOrderTicketLayout,
} from "@/lib/kitchen-print-layout";

export interface AppSettings {
  printerIp: string;
  printerPort: string;
  /** Use local print bridge for silent multi-printer ESC/POS (no browser dialog). */
  silentPrintEnabled: boolean;
  /** Local bridge base URL, e.g. http://127.0.0.1:39100 */
  printBridgeUrl: string;
  /** If silent print fails, fall back to browser print dialog. */
  browserPrintFallback: boolean;
  /** Configured LAN printers (receipt / kitchen / kitchen-message / bar roles). */
  printers: NetworkPrinter[];
  autoPrintOnPayment: boolean;
  /** Print kitchen ticket when staff sends order. */
  kitchenPrintEnabled: boolean;
  /**
   * Kitchen output mode: KDS/bar screen, paper tickets only, or both.
   * Paper-only skips KDS/bar and marks sent items done immediately.
   */
  kitchenFulfillmentMode: KitchenFulfillmentMode;
  /**
   * When true, phones/tablets do not print; keep `/print-station` open on the
   * Windows PC so it prints via the local bridge (127.0.0.1).
   */
  kitchenPrintViaStation: boolean;
  /** Large text language on kitchen ticket. */
  kitchenPrintPrimaryLang: KitchenPrintLanguage;
  /** Smaller text under primary (optional secondary). */
  kitchenPrintSecondaryLang: KitchenPrintLanguage | "none";
  /** Item-name size on kitchen order tickets. */
  kitchenPrintOrderFontSize: KitchenPrintFontSize;
  /** Message body size on kitchen staff-message tickets. */
  kitchenPrintMessageFontSize: KitchenPrintFontSize;
  /** Ink density / boldness for kitchen order ticket bitmap text. */
  kitchenPrintOrderFontWeight: ReceiptFontWeight;
  /** Ink density / boldness for kitchen message ticket bitmap text. */
  kitchenPrintMessageFontWeight: ReceiptFontWeight;
  /** Per-element layout for kitchen order and message tickets (JSON). */
  kitchenPrintLayout: KitchenPrintLayout;
  /** Blank margin at top of kitchen tickets (mm) — avoids clip rail covering table. */
  kitchenPrintClipTopMm: number;
  /** Blank margin at bottom of kitchen tickets (mm) before paper cut. */
  kitchenPrintClipBottomMm: number;
  /** Vertical space between items on kitchen tickets (px). */
  kitchenPrintItemGapPx: number;
  receiptBrandingVisibility: ReceiptBrandingVisibility;
  receiptHeaderTitle: string;
  receiptLegalName: string;
  receiptAddress: string;
  receiptCompanyAddress: string;
  receiptIco: string;
  receiptDic: string;
  receiptPhone: string;
  receiptFooterNote: string;
  customAlertSoundUrl: string;
  soundConfigs: SoundConfigs;
  showPricesOnOrderScreen: boolean;
  /** Order screen menu tiles: image above text, or image + text on one row */
  menuItemLayout: MenuItemLayout;
  enablePriceRounding: boolean;
  showEurCurrency: boolean;
  /** When true, menu tiles show CZK + EUR; checkout uses showEurCurrency regardless. */
  showEurOnMenu: boolean;
  /** Optional EUR equivalent below the customer display total. */
  showEurOnClient: boolean;
  eurExchangeRate: number;
  reservationTimeStep: number;
  /** Allow capacity checks to be disabled for accepting reservations; never changes live table occupancy. */
  reservationCapacityLimitsEnabled: boolean;
  reservationMaxGuestsPerSlot: number;
  reservationTableHoldingTime: number;
  /**
   * Assumed dining window (minutes) for capacity overlap / table blocking.
   * Default 90. Used by online availability + staff capacity overview.
   */
  reservationDurationMinutes: number;
  /** @deprecated Legacy compatibility field; always 0. Only dining duration blocks tables. */
  reservationBufferMinutes: number;
  reservationOperatingHours: ReservationOperatingHours;
  /** Seconds each today's reservation stays on the floor-map vertical ticker. */
  mapReservationTickerSeconds: number;
  /** Prep popup lead time: 15 min, 30 min, or both. */
  reservationReminderMode: "15" | "30" | "both";
  /** Online guest form — which fields are required. */
  reservationRequiredFields: ReservationRequiredFields;
  /** Selectable event types on the guest booking page. */
  reservationEventTypes: ReservationEventTypeOption[];
  /** Guest page copy (email hint, success popup, GDPR) in en/cs/vi/de/ko. */
  reservationGuestTexts: ReservationGuestTexts;
  /** Guest /reservation sidebar — restaurant name, address, phone, email. */
  reservationGuestVenue: ReservationGuestVenue;
  receiptFontSize: ReceiptFontSize;
  receiptFontWeight: ReceiptFontWeight;
  receiptFontFamily: ReceiptFontFamily;
  /** Per-section size scales for customer receipts (header/items/CELKEM/…). */
  receiptSectionSizes: ReceiptSectionSizes;
  /** Rasterize receipt text to PNG before print (fixes old thermal / ESC/POS font issues). */
  receiptPrintBitmap: boolean;
  adminDeletionPassword: string;
  /** Looping ad video on /client after thank-you (public URL) — legacy single file */
  cfdAdVideoUrl: string;
  /** Ordered idle slideshow on customer display (videos, GIFs, images) */
  cfdAdSlideshow: CfdSlideshowItem[];
  /** Category tabs on order screen: custom drag order or A–Z */
  menuCategorySortMode: MenuSortMode;
  /** Menu items within a category: custom drag order or A–Z */
  menuItemSortMode: MenuSortMode;
  /** Link encoded in review QR when no custom QR image is set */
  cfdReviewUrl: string;
  /**
   * Banchan option ids shown on table guest QR.
   * null = all options from the Banchan library group; [] = none.
   */
  tableQrEnabledBanchanIds: string[] | null;
  /** Optional uploaded QR image override */
  cfdReviewQrImageUrl: string;
  /** Scrolling announcement banner — per-screen configs */
  marqueeConfigs: MarqueeConfigs;
  /** @deprecated Use marqueeConfigs — kept for legacy DB migration */
  marqueeEnabled: boolean;
  marqueeText: string;
  /** Seconds for one full scroll across the screen (lower = faster) */
  marqueeDurationSeconds: number;
  marqueeFontFamily: ReceiptFontFamily;
  /** ISO datetime — hide marquee after this moment (empty = no expiry) */
  marqueeEndAt: string;
  /** Show on main POS tabs */
  marqueeOnPos: boolean;
  /** Show on /client customer display */
  marqueeOnClient: boolean;
  /** Show on /kds kitchen display */
  marqueeOnKds: boolean;
  /** Show on /bar display */
  marqueeOnBar: boolean;
  /** Show changelog modal on each POS refresh */
  changelogPopupEnabled: boolean;
  changelogPopupTitle: string;
  /** Plain text; one bullet per line */
  changelogPopupBody: string;
  /** Website Chat With Us configuration */
  guestChat: GuestChatConfig;
  /** Temporary guest announcement bar on landing / reservation */
  guestAnnouncementBanner: GuestAnnouncementBanner;
  /** Gift voucher sales + bank / Czech QR configuration */
  voucher: VoucherConfig;
  /** Kitchen/Bar server screen language + rotation settings */
  serverScreen: ServerScreenConfig;
  /** Restaurant-wide festive Christmas winter theme (POS, Client, KDS, Bar, Web). */
  christmasThemeEnabled: boolean;
  /**
   * Sidebar nav tabs hidden restaurant-wide (UI only).
   * `settings` is never hideable and must not appear here.
   */
  hiddenSidebarNav: NavId[];
  /** Restaurant-wide sidebar order, independent of staff access and visibility. */
  sidebarNavOrder: NavId[];
}

export type StaffRole = "admin" | "manager" | "server" | "kitchen" | "bar";

export interface MenuOptionChoice {
  id: string;
  nameEn: string;
  nameCz: string;
  nameZh: string;
  /** Absolute line price when basePriceFromOptions is true */
  price?: number;
  /** Surcharge added to base menu price */
  priceDelta?: number;
  default?: boolean;
}

export interface MenuOptionGroup {
  id: string;
  nameEn: string;
  nameCz: string;
  nameZh?: string;
  required?: boolean;
  /** Allow selecting multiple options in the group. */
  multi?: boolean;
  options: MenuOptionChoice[];
}

/** Global reusable option group (Settings → Menu catalog). */
export interface OptionGroupLibraryEntry {
  id: string;
  nameEn: string;
  nameCz: string;
  nameZh: string;
  required: boolean;
  multi: boolean;
  options: MenuOptionChoice[];
  displayOrder: number;
  active: boolean;
}

export interface MenuCustomizationConfig {
  basePriceFromOptions?: boolean;
  /**
   * Inline / legacy groups embedded on the item.
   * After library resolve, also includes groups copied from optionGroupLibraryIds.
   */
  optionGroups?: MenuOptionGroup[];
  /**
   * References into option_group_library. Resolved into optionGroups at menu load
   * so order / print / customize keep using embedded config.
   */
  optionGroupLibraryIds?: string[];
  /**
   * Which note_presets apply when adding notes to this item.
   * undefined = all presets (legacy); [] = none; otherwise filter.
   */
  allowedSpecialRequestIds?: string[];
}

export interface SelectedMenuOption {
  groupId: string;
  optionId: string;
  nameEn: string;
  nameCz: string;
  nameZh: string;
  price?: number;
  priceDelta?: number;
}

export interface OrderLineModifiers {
  /** Server-assigned daily order sequence, shared by kitchen and bar. */
  kitchenOrderNumber?: number;
  kitchenOrderDay?: string;
  /** Unit price before staff price changes; retained with the original order. */
  originalUnitPrice?: number;
  itemTransferRevision?: string;
  /** Durable backend transfer lineage; never creates a kitchen print event. */
  itemTransfer?: { event: "TRANSFER_ORDER_ITEM" | "UNDO_ITEM_TRANSFER"; transferId: string; rootItemId: string; fromLabel: string; fromTableId: string; parentItemId?: string; reversalOf?: string };

  selectedOptions?: SelectedMenuOption[];
  specialRequestIds?: string[];
  /** Staff table → kitchen message (KDS card until ack; not billed). */
  kitchenMessage?: boolean;
  /** Partial split-bill settlement: item is paid, stays active on KDS while cooking */
  paid?: boolean;
  billSettled?: boolean;
}

/** Priced add-on chosen on an order line (stored in order_items.selected_addons). */
export interface SelectedAddon {
  id?: string;
  name: string;
  price: number;
}

/** One add-on choice inside a menu_item_addons group. */
export interface MenuAddonChoice {
  id: string;
  name: string;
  price: number;
}

/** Special-request / add-on group linked to a menu item. */
export interface MenuItemAddonGroup {
  id: string;
  itemId: string;
  title: string;
  addons: MenuAddonChoice[];
  isRequired: boolean;
  createdAt?: string;
}

export interface NotePreset {
  id: string;
  labelEn: string;
  labelCz: string;
  labelZh: string;
  displayOrder: number;
  active: boolean;
}

export interface OrderItem {
  id?: string;
  name: string;
  quantity: number;
  /** Menu list price before line-level override/discount */
  originalPrice?: number;
  price: number;
  notes?: string;
  notesTranslated?: string;
  isPrintedNote?: boolean;
  /** Do not print this line on kitchen/bar tickets. */
  skipPrint?: boolean;
  /** Do not show on KDS/Bar display or new-order alerts. */
  hideOnKds?: boolean;
  station?: Station;
  status?: OrderItemStatus;
  kitchenStatus?: KitchenStatus;
  /** Soft-deleted / kitchen cancel alert */
  isCancelled?: boolean;
  cancelReason?: string;
  cancelledAt?: string;
  /** ISO timestamp when kitchen marked the line done (ready/served). */
  readyAt?: string;
  selectedAddons?: SelectedAddon[];
  menuItemId?: string;
  tableId?: string;
  createdAt?: string;
  modifiers?: OrderLineModifiers;
  /** Food vs drink — used for receipt VAT when not linked to menu. */
  itemType?: MenuItem["itemType"];
  /** Receipt VAT group when not resolved from menu catalog. */
  taxGroup?: TaxGroup;
  /** When display-aggregated, all underlying DB row ids. */
  unitIds?: string[];
}

export interface RestaurantTable {
  id: string;
  label: string;
  type: "regular" | "special";
  shape: TableShape;
  status: TableStatus;
  paymentStatus?: TablePaymentStatus;
  fulfillmentStatus?: TableFulfillmentStatus;
  gridColumn: string;
  gridRow: string;
  posX: number;
  posY: number;
  occupiedAt?: Date;
  availabilityBlocked?: boolean;
  /** Guests for a table opened without a reservation check-in. */
  guestCount?: number;
  itemTransferVersion?: number;
  orders?: OrderItem[];
}

export interface MenuCategoryRecord {
  id: string;
  name: string;
  type: "dish" | "drink";
  displayOrder: number;
}

export interface MenuItem {
  id: string;
  nameEn: string;
  nameCz: string;
  nameZh: string;
  descriptionEn?: string;
  descriptionCz?: string;
  descriptionZh?: string;
  category: MenuCategory | string;
  categoryId?: string | null;
  price: number;
  imageUrl?: string;
  isAvailable: boolean;
  station: Station;
  itemType: "food" | "drink";
  /** VAT group: A = 21% (drinks), B = 12% (food). Defaults from itemType. */
  taxGroup?: TaxGroup;
  sortOrder: number;
  /** Bill only — no kitchen, bar, or print when ordered. */
  billOnly?: boolean;
  customizationConfig?: MenuCustomizationConfig;
}

export interface StaffMember {
  id: string;
  name: string;
  /** Login username (unique per business). */
  username?: string;
  role: StaffRole;
  active: boolean;
  /**
   * Custom POS tabs this member may see. When empty/undefined, role defaults apply.
   */
  allowedNav?: NavId[];
}

export type VisitSource = "reservation" | "walk_in" | "phone_call" | "online";

export type ReservationStatus =
  | "pending"
  | "confirmed"
  | "cancelled"
  | "no_show"
  | "checked_in"
  | "completed"
  | "late";

export interface ReservationRecord {
  referralCodeId?: string;
  referralCode?: string;
  id: string;
  tableId?: string;
  tableLabel?: string;
  /** Historical table labels actually used during the visit, preserved after checkout. */
  seatedTableLabels?: string[];
  /** Optional second table for large parties (max 3 total). */
  secondaryTableId?: string;
  secondaryTableLabel?: string;
  /** Optional third table for large parties (max 3 total). */
  tertiaryTableId?: string;
  tertiaryTableLabel?: string;
  guestName: string;
  guestPhone?: string;
  guestEmail?: string;
  partySize: number;
  /** Actual headcount after arrival (overrides partySize for capacity). */
  actualPartySize?: number;
  reservedAt: Date;
  status: ReservationStatus;
  source: VisitSource;
  notes?: string;
  /** yes | no | undecided */
  wantsGrill?: "yes" | "no" | "undecided";
  staffId?: string;
  staffName?: string;
  checkedInAt?: Date;
  completedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
  /** When guest first submitted online / reception form. */
  guestSubmittedAt?: Date;
  /** When guest last changed via manage link. */
  guestChangedAt?: Date;
  /** Short public reference (e.g. SP-A7K2). */
  bookingCode?: string;
  /** Guest-selected occasion (casual, birthday, …). */
  eventType?: string;
  /** Internal seating suggestion, e.g. "A1 + B2". */
  suggestedSeating?: string;
  suggestedCapacity?: number;
  /** available | limited | full at booking time. */
  capacityStatus?: "available" | "limited" | "full";
  capacityWarnings?: string;
  staffOverrideCapacity?: boolean;
  cancelledAt?: Date;
  cancelledBy?: string;
  cancellationReason?: string;
  cancellationNote?: string;
  cancelEmailStatus?: string;
  confirmEmailStatus?: string;
}

export interface SaleRecord {
  discountType?: "percent" | "fixed";
  discountValue?: number;
  referralCodeId?: string;
  referralCode?: string;
  referralPartner?: string;
  referralDiscountPercent?: number;
  referralDiscountAmount?: number;
  id: string;
  tableLabel: string;
  staffName: string;
  subtotal: number;
  discountAmount: number;
  tip: number;
  /** How the tip was collected — may differ from bill payment (e.g. card bill + cash tip). */
  tipPaymentMethod?: PaymentMethod;
  grandTotal: number;
  paymentMethod: PaymentMethod;
  amountGiven?: number;
  changeDue?: number;
  splitMode?: SplitMode;
  splitCount?: number;
  /** Gift voucher value applied (reduces amount collected, not food revenue). */
  voucherDiscountAmount?: number;
  voucherCodes?: string[];
  items: OrderItem[];
  activityLog?: OrderLogEntry[];
  closedAt: Date;
  /** When guests were seated — snapshot of tables.occupied_at at checkout. */
  seatedAt?: Date;
  reservationId?: string;
  guestName?: string;
  guestPhone?: string;
  partySize?: number;
  visitSource?: VisitSource;
  /** Dine-in (Jídelna) vs takeaway (S sebou) for tax summary. */
  serviceChannel?: ServiceChannel;
  /** Soft-delete / void timestamp — row stays visible in History. */
  deletedAt?: Date;
}

export interface InventoryItem {
  id: string;
  name: string;
  category: "commercial" | "internal";
  quantity: number;
  unit: string;
  soldOut: boolean;
}

export interface ActionLogEntry {
  id: string;
  staffName: string;
  action: string;
  details?: string;
  createdAt: Date;
}

export interface OrderLogEntry {
  id: string;
  orderId: string;
  action: string;
  staffName: string;
  createdAt: Date;
  /** Denormalized for display (table activity snapshot) */
  itemName?: string;
  meta?: Record<string, unknown>;
}

export interface TableActivityLogEntry {
  id: string;
  tableId?: string;
  tableLabel?: string;
  orderItemId?: string;
  itemName?: string;
  action: string;
  staffName: string;
  meta?: Record<string, unknown>;
  createdAt: Date;
}
