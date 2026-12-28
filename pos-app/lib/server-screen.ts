import {
  grillGuestCountFromPrepOrder,
  grillGuestPrepDisplayName,
  isGrillGuestPrepOrder,
  isGrillMenuItem,
  isGrillSetMenuItem,
} from "@/lib/grill-guest-count";
import { isKitchenMessageOrder } from "@/lib/kitchen-message-order";
import { resolveKitchenStatus } from "@/lib/auto-serve";
import {
  kitchenOrderItemDisplayNames,
  resolveMenuItemForOrder,
} from "@/lib/menu-display";
import { SLA_THRESHOLD_MS } from "@/lib/order-sla";
import { normalizeOrderItemStatus } from "@/lib/order-status";
import { stationTicketNumber } from "@/lib/station-ticket-number";
import type {
  LanguageCode,
  MenuItem,
  OrderItem,
  ServerScreenConfig,
  ServerScreenLanguageMode,
} from "@/lib/types";

/** Ready column keeps items visible this long after mark-ready (display only). */
export const SERVER_SCREEN_READY_VISIBLE_MS = 5 * 60 * 1000;

/** Server Screen History keeps completed orders this long. */
export const SERVER_SCREEN_HISTORY_VISIBLE_MS = 2 * 60 * 60 * 1000;

/** After selecting item(s), wait this long before auto mark-done (allows multi-select). */
export const SERVER_SCREEN_AUTO_DONE_MS = 5_000;

/** After tapping a table number, wait this long before mark-all-done. */
export const SERVER_SCREEN_TABLE_AUTO_DONE_MS = 3_000;

/** Keep a fully-done order card/row on the preparing board this long before removing. */
export const SERVER_SCREEN_DONE_LINGER_MS = 15_000;

/**
 * Pending grill companions (Banchan / Lettuce / …) auto-drop after this age.
 * Without a cap, unfinished companions from yesterday stay on KDS overnight
 * whenever the tablet keeps the /kds tab open (sessionStorage anchors).
 */
export const SERVER_SCREEN_COMPANION_MAX_AGE_MS = 4 * 60 * 60 * 1000;

/** Auto language rotation interval. */
export const SERVER_SCREEN_LANG_ROTATE_MS = 10_000;

export type { ServerScreenConfig, ServerScreenLanguageMode };

export const DEFAULT_SERVER_SCREEN_CONFIG: ServerScreenConfig = {
  languageMode: "bilingual",
  languages: ["en", "cs"],
  autoRotateLanguage: true,
  showPaymentOverlayOnKds: false,
  showChineseForGrill: true,
  forceChineseMenuItemIds: [],
  kitchenChinesePrimary: false,
  christmasThemeEnabled: false,
};

const LANG_SET = new Set<LanguageCode>(["en", "cs", "vi"]);

function asLanguage(value: unknown): LanguageCode | null {
  if (value === "zh") return "vi";
  return typeof value === "string" && LANG_SET.has(value as LanguageCode)
    ? (value as LanguageCode)
    : null;
}

function parseForceChineseMenuItemIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const unique: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== "string") continue;
    const id = entry.trim();
    if (!id || unique.includes(id)) continue;
    unique.push(id);
  }
  return unique;
}

export function normalizeServerScreenLanguages(
  mode: ServerScreenLanguageMode,
  languages: LanguageCode[],
): LanguageCode[] {
  const unique: LanguageCode[] = [];
  for (const stored of languages) {
    const lang = stored === "zh" ? "vi" : stored;
    if (!LANG_SET.has(lang) || unique.includes(lang)) continue;
    unique.push(lang);
  }
  if (unique.length === 0) unique.push("en");

  if (mode === "single") return [unique[0]!];
  if (mode === "bilingual") return unique.slice(0, 2);
  return unique;
}

export function parseServerScreenConfig(raw: unknown): ServerScreenConfig {
  if (!raw || typeof raw !== "object") {
    return {
      ...DEFAULT_SERVER_SCREEN_CONFIG,
      languages: [...DEFAULT_SERVER_SCREEN_CONFIG.languages],
      forceChineseMenuItemIds: [],
    };
  }
  const row = raw as Record<string, unknown>;
  const modeRaw = row.languageMode ?? row.language_mode;
  const languageMode: ServerScreenLanguageMode =
    modeRaw === "bilingual" || modeRaw === "multilingual" || modeRaw === "single"
      ? modeRaw
      : DEFAULT_SERVER_SCREEN_CONFIG.languageMode;

  const listRaw = row.languages;
  const parsed: LanguageCode[] = [];
  if (Array.isArray(listRaw)) {
    for (const entry of listRaw) {
      const lang = asLanguage(entry);
      if (lang) parsed.push(lang);
    }
  }

  return {
    sharedTheme: "dark",
    languageMode,
    languages: normalizeServerScreenLanguages(languageMode, parsed),
    autoRotateLanguage:
      typeof row.autoRotateLanguage === "boolean"
        ? row.autoRotateLanguage
        : typeof row.auto_rotate_language === "boolean"
          ? row.auto_rotate_language
          : DEFAULT_SERVER_SCREEN_CONFIG.autoRotateLanguage,
    showPaymentOverlayOnKds:
      typeof row.showPaymentOverlayOnKds === "boolean"
        ? row.showPaymentOverlayOnKds
        : typeof row.show_payment_overlay_on_kds === "boolean"
          ? row.show_payment_overlay_on_kds
          : DEFAULT_SERVER_SCREEN_CONFIG.showPaymentOverlayOnKds,
    showChineseForGrill:
      typeof row.showChineseForGrill === "boolean"
        ? row.showChineseForGrill
        : typeof row.show_chinese_for_grill === "boolean"
          ? row.show_chinese_for_grill
          : DEFAULT_SERVER_SCREEN_CONFIG.showChineseForGrill,
    forceChineseMenuItemIds: parseForceChineseMenuItemIds(
      row.forceChineseMenuItemIds ?? row.force_chinese_menu_item_ids,
    ),
    kitchenChinesePrimary:
      typeof row.kitchenChinesePrimary === "boolean"
        ? row.kitchenChinesePrimary
        : typeof row.kitchen_chinese_primary === "boolean"
          ? row.kitchen_chinese_primary
          : false,
    christmasThemeEnabled:
      typeof row.christmasThemeEnabled === "boolean"
        ? row.christmasThemeEnabled
        : typeof row.christmas_theme_enabled === "boolean"
          ? row.christmas_theme_enabled
          : false,
  };
}

export function serverScreenConfigToDb(config: ServerScreenConfig) {
  const languages = normalizeServerScreenLanguages(config.languageMode, config.languages);
  return {
    sharedTheme: "dark",
    languageMode: config.languageMode,
    languages,
    autoRotateLanguage: Boolean(config.autoRotateLanguage),
    showPaymentOverlayOnKds: Boolean(config.showPaymentOverlayOnKds),
    showChineseForGrill: Boolean(config.showChineseForGrill),
    forceChineseMenuItemIds: parseForceChineseMenuItemIds(config.forceChineseMenuItemIds),
    kitchenChinesePrimary: Boolean(config.kitchenChinesePrimary),
    christmasThemeEnabled: Boolean(config.christmasThemeEnabled),
  };
}

/** Preparation elapsed label: &lt;1 min, 1 min, 2 min, … (no seconds). */
export function formatPreparationMinutes(
  createdAt: string | Date | null | undefined,
  nowMs = Date.now(),
  minLabel = "min",
): string {
  if (!createdAt) return `<1 ${minLabel}`;
  const start = typeof createdAt === "string" ? new Date(createdAt).getTime() : createdAt.getTime();
  if (Number.isNaN(start)) return `<1 ${minLabel}`;
  const minutes = Math.floor(Math.max(0, nowMs - start) / 60_000);
  if (minutes < 1) return `<1 ${minLabel}`;
  return `${minutes} ${minLabel}`;
}

export function preparationAgeMinutes(
  createdAt: string | Date | null | undefined,
  nowMs = Date.now(),
): number {
  if (!createdAt) return 0;
  const start = typeof createdAt === "string" ? new Date(createdAt).getTime() : createdAt.getTime();
  if (Number.isNaN(start)) return 0;
  return Math.floor(Math.max(0, nowMs - start) / 60_000);
}

export type PrepHighlightTone = "normal" | "warn" | "critical";

export function preparationHighlightTone(ageMinutes: number): PrepHighlightTone {
  if (ageMinutes >= SLA_THRESHOLD_MS / 60_000) return "critical";
  if (ageMinutes > 10) return "warn";
  return "normal";
}

export function isReadyColumnVisible(
  item: Pick<OrderItem, "kitchenStatus" | "status" | "readyAt" | "isCancelled" | "hideOnKds">,
  nowMs = Date.now(),
): boolean {
  if (item.hideOnKds || item.isCancelled || item.kitchenStatus === "cancelled") return false;
  if (!item.readyAt) return false;
  const readyMs = new Date(item.readyAt).getTime();
  if (Number.isNaN(readyMs)) return false;
  if (nowMs - readyMs > SERVER_SCREEN_READY_VISIBLE_MS) return false;
  const status = item.kitchenStatus;
  return status === "ready" || status === "served";
}

export function isPreparingColumnVisible(
  item: Pick<OrderItem, "kitchenStatus" | "status" | "isCancelled" | "hideOnKds">,
): boolean {
  if (item.hideOnKds) return false;
  if (item.isCancelled || item.kitchenStatus === "cancelled" || item.kitchenStatus === "archived") {
    return false;
  }
  // Explicit completed kitchen lane — hide from Preparing.
  if (item.kitchenStatus === "ready" || item.kitchenStatus === "served") return false;

  // Missing/corrupt kitchen_status: fall back to order status so preparing
  // rows never silently vanish from KDS/Bar.
  if (!item.kitchenStatus) {
    const status = normalizeOrderItemStatus(item.status);
    return status !== "ready" && status !== "served";
  }

  return resolveKitchenStatus(item) === "pending";
}

/** First-grill companion lines shown only once per table session. */
export const GRILL_FIRST_ORDER_COMPANIONS: Array<{
  id: string;
  names: Record<LanguageCode, string>;
}> = [
  {
    id: "banchan",
    names: { vi: "Banchan", en: "Banchan", cs: "Banchan", zh: "小菜" },
  },
  {
    id: "lettuce",
    names: { vi: "Rau xà lách", en: "Lettuce", cs: "Salát", zh: "生菜" },
  },
  {
    id: "garlic",
    names: { vi: "Tỏi", en: "Garlic", cs: "Česnek", zh: "大蒜" },
  },
  {
    id: "leek",
    names: { vi: "Salad tỏi tây", en: "Leek Salad", cs: "Pórkový salát", zh: "葱沙拉" },
  },
  {
    id: "charcoal",
    names: { vi: "Than nướng", en: "Charcoal", cs: "Dřevěné uhlí", zh: "木炭" },
  },
];

function orderIsGrillSetDish(order: OrderItem, menuItems: MenuItem[]): boolean {
  if (isGrillGuestPrepOrder(order)) return false;
  const menu = resolveMenuItemForOrder(order, menuItems);
  if (menu) return isGrillSetMenuItem(menu);
  const name = order.name.toLowerCase();
  return (
    name.includes("grill set") ||
    name.includes("busan") ||
    name.includes("seoul set") ||
    name.includes("grilovací set") ||
    name.includes("grilovaci set")
  );
}

export function orderIsGrillDish(order: OrderItem, menuItems: MenuItem[]): boolean {
  if (isGrillGuestPrepOrder(order)) return false;
  const menu = resolveMenuItemForOrder(order, menuItems);
  if (menu) return isGrillMenuItem(menu);
  return orderIsGrillSetDish(order, menuItems);
}

/** True when any open/visible line on this table session is grill/BBQ. */
export function tableSessionHasGrill(
  tableItems: OrderItem[],
  menuItems: MenuItem[],
): boolean {
  return tableItems.some((item) => orderIsGrillDish(item, menuItems));
}

/**
 * Earliest grill dish id for a table among all known session items.
 * Companions attach to the first Grill Set when present; otherwise first BBQ grill.
 */
export function firstGrillOrderItemId(
  tableItems: OrderItem[],
  menuItems: MenuItem[],
): string | null {
  let earliestSet: OrderItem | null = null;
  let earliestAny: OrderItem | null = null;
  for (const item of tableItems) {
    if (!item.id) continue;
    if (orderIsGrillSetDish(item, menuItems)) {
      if (
        !earliestSet ||
        (item.createdAt && (!earliestSet.createdAt || item.createdAt < earliestSet.createdAt))
      ) {
        earliestSet = item;
      }
    }
    if (orderIsGrillDish(item, menuItems)) {
      if (
        !earliestAny ||
        (item.createdAt && (!earliestAny.createdAt || item.createdAt < earliestAny.createdAt))
      ) {
        earliestAny = item;
      }
    }
  }
  return earliestSet?.id ?? earliestAny?.id ?? null;
}

export function shouldShowGrillCompanions(
  item: OrderItem,
  tableItems: OrderItem[],
  menuItems: MenuItem[],
): boolean {
  if (!item.id || item.modifiers?.itemTransfer || !orderIsGrillDish(item, menuItems)) return false;
  return firstGrillOrderItemId(tableItems, menuItems) === item.id;
}

/** Persisted first-grill anchor so companions survive grill done/cancel/delete. */
export type GrillCompanionAnchor = {
  parentId: string;
  tableId: string;
  createdAt: string;
  ticketNumber?: number;
};

/** Bump when companion id set changes (e.g. split lettuce/garlic). */
export const GRILL_COMPANION_STORE_VERSION = 2;

export type GrillCompanionStore = {
  version?: number;
  done: Record<string, string>;
  anchors: Record<string, GrillCompanionAnchor>;
};

export function emptyGrillCompanionStore(): GrillCompanionStore {
  return { version: GRILL_COMPANION_STORE_VERSION, done: {}, anchors: {} };
}

/**
 * v1 used a single "lettuce" row meaning Lettuce+Garlic.
 * On upgrade, copy done state to the new "garlic" id once.
 */
export function migrateGrillCompanionStore(store: GrillCompanionStore): GrillCompanionStore {
  if ((store.version ?? 1) >= GRILL_COMPANION_STORE_VERSION) {
    return store.version ? store : { ...store, version: GRILL_COMPANION_STORE_VERSION };
  }
  const done = { ...store.done };
  for (const [key, readyAt] of Object.entries(store.done)) {
    if (!key.endsWith("::lettuce")) continue;
    const garlicKey = `${key.slice(0, -"::lettuce".length)}::garlic`;
    if (!(garlicKey in done)) done[garlicKey] = readyAt;
  }
  return {
    version: GRILL_COMPANION_STORE_VERSION,
    done,
    anchors: store.anchors ?? {},
  };
}

export function companionKeyFor(parentId: string, companionId: string): string {
  return `${parentId}::${companionId}`;
}

export function isCompanionPending(
  store: GrillCompanionStore,
  parentId: string,
  companionId: string,
): boolean {
  if (store.done[companionKeyFor(parentId, companionId)]) return false;
  const anchor = Object.values(store.anchors).find(row => row.parentId === parentId);
  const createdMs = anchor ? new Date(anchor.createdAt).getTime() : NaN;
  return !Number.isFinite(createdMs) || Date.now() - createdMs <= SERVER_SCREEN_COMPANION_MAX_AGE_MS;
}

export function pendingCompanionIds(
  store: GrillCompanionStore,
  parentId: string,
): string[] {
  return GRILL_FIRST_ORDER_COMPANIONS.filter((row) =>
    isCompanionPending(store, parentId, row.id),
  ).map((row) => row.id);
}

/**
 * Remember first-grill anchors from live items. Never clears an existing
 * table anchor just because the grill left preparing / was cancelled.
 * Drops anchors only when the table has no live station rows left (checked out).
 */
export function mergeGrillCompanionAnchors(
  store: GrillCompanionStore,
  tableItemsByTable: Map<string, OrderItem[]>,
  menuItems: MenuItem[],
): GrillCompanionStore {
  let changed = false;
  const anchors = { ...store.anchors };

  for (const [tableId, tableItems] of tableItemsByTable) {
    if (anchors[tableId]) {
      const parent=tableItems.find(item=>item.id===anchors[tableId].parentId);
      const number=stationTicketNumber(parent?.modifiers);
      if(number&&anchors[tableId].ticketNumber!==number){anchors[tableId]={...anchors[tableId],ticketNumber:number};changed=true;}
      continue;
    }
    const firstId = firstGrillOrderItemId(tableItems.filter(item => !item.modifiers?.itemTransfer), menuItems);
    if (!firstId) continue;
    const parent = tableItems.find((item) => item.id === firstId);
    if (!parent?.id) continue;
    anchors[tableId] = {
      parentId: parent.id,
      tableId,
      createdAt: parent.createdAt ?? new Date().toISOString(),
      ticketNumber: stationTicketNumber(parent.modifiers),
    };
    changed = true;
  }

  // Table fully left the station board (checkout / archive) → drop companions.
  for (const tableId of Object.keys(anchors)) {
    const live = tableItemsByTable.get(tableId) ?? [];
    if (live.length > 0) continue;
    delete anchors[tableId];
    changed = true;
  }

  return changed
    ? { ...store, version: store.version ?? GRILL_COMPANION_STORE_VERSION, anchors }
    : store;
}

/** Keep completion markers for the entire active table visit; history retention is display-only. */
export function pruneGrillCompanionStore(
  store: GrillCompanionStore,
  nowMs = Date.now(),
): GrillCompanionStore {
  const activeParents = new Set(Object.values(store.anchors).map(anchor => anchor.parentId));
  const done: Record<string, string> = {};
  let changed = false;
  for (const [key, readyAt] of Object.entries(store.done)) {
    const readyMs = new Date(readyAt).getTime();
    const parentId = key.split("::")[0];
    if (!Number.isFinite(readyMs) || (!activeParents.has(parentId) && nowMs - readyMs > SERVER_SCREEN_HISTORY_VISIBLE_MS)) {
      changed = true;
      continue;
    }
    done[key] = readyAt;
  }
  // Live-item reconciliation removes anchors at checkout. Never expire an active
  // anchor here: recreating it would generate another set of pending companions.
  return changed ? { ...store, done } : store;
}

export function historyWithinRetention(
  completedAt: string | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!completedAt) return false;
  const ms = new Date(completedAt).getTime();
  if (Number.isNaN(ms)) return false;
  return nowMs - ms <= SERVER_SCREEN_HISTORY_VISIBLE_MS;
}

export function formatReadyClock(
  readyAt: string | Date | null | undefined,
  language: LanguageCode,
): string {
  if (!readyAt) return "";
  const date = typeof readyAt === "string" ? new Date(readyAt) : readyAt;
  if (Number.isNaN(date.getTime())) return "";
  const locale = language === "cs" ? "cs-CZ" : language === "vi" ? "vi-VN" : "en-GB";
  return date.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function formatServerScreenFooterDate(now: Date, language: LanguageCode): string {
  const locale = language === "cs" ? "cs-CZ" : language === "vi" ? "vi-VN" : "en-US";
  return now.toLocaleDateString(locale, {
    weekday: "long",
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export function formatServerScreenFooterTime(now: Date, language: LanguageCode): string {
  const locale = language === "cs" ? "cs-CZ" : language === "vi" ? "vi-VN" : "en-GB";
  return now.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function nextServerScreenLanguage(
  current: LanguageCode,
  languages: LanguageCode[],
): LanguageCode {
  const list = languages.length > 0 ? languages : (["en"] as LanguageCode[]);
  const index = list.indexOf(current);
  if (index < 0) return list[0]!;
  return list[(index + 1) % list.length]!;
}

/** Server Screen visual layout — kitchen order cards. */
export type ServerScreenLayoutMode = "cards";

export function readServerScreenLayoutMode(): ServerScreenLayoutMode {
  return "cards";
}

export function writeServerScreenLayoutMode(_mode: string): void {
  // Cards is now the sole display mode for KDS & Bar
}

/** One Send → one order card (unit rows from a single INSERT share created_at). */
export function serverScreenOrderWaveKey(
  tableId: string,
  createdAt: string | null | undefined,
): string {
  // Use the full timestamp — minute bucketing incorrectly merged a later Send
  // into an already-completed wave, which made done lines reappear on KDS.
  return `${tableId}|${createdAt ?? ""}`;
}

/** Durable daily sequence; never derive an order number from a timestamp. */
export function formatServerScreenTicketId(
  _createdAt: string | Date | null | undefined,
  ticketNumber?: number,
): string {
  return Number.isSafeInteger(ticketNumber)&&Number(ticketNumber)>0?String(ticketNumber):"—";
}

export type ServerScreenOrderCardLineKind = "item" | "companion";

export type ServerScreenOrderCardLine = {
  key: string;
  kind: ServerScreenOrderCardLineKind;
  name: string;
  /** Optional Chinese name shown under the primary label for force-zh items. */
  nameZh: string | null;
  note: string | null;
  /** Pending unit ids still needing prep (remaining quantity). */
  remainingIds: string[];
  /** All unit ids represented by this line (pending + done). */
  unitIds: string[];
  /** Ready/served units kept visible until the whole card completes. */
  doneCount: number;
  companionKey?: string;
  parentItemId?: string;
  /** Grill/BBQ line — sorted above non-grill lines on the card. */
  isGrill?: boolean;
  /** Nested under grill (e.g. BBQ Sauces) — indented like companions. */
  isSubitem?: boolean;
  /** Staff table message — acknowledge-only card line. */
  isMessage?: boolean;
  /** BBQ Sauces + grill sides merged into one line: one tap marks all, no quantity. */
  isBundle?: boolean;
};

export type ServerScreenOrderCard = {
  id: string;
  tableId: string;
  tableLabel: string;
  ticketId: string;
  orderedAt: string;
  /** Age / highlight from earliest pending (or order) timestamp. */
  ageFrom: string;
  lines: ServerScreenOrderCardLine[];
  /** True while any remaining prep work exists on this card. */
  hasPending: boolean;
  /** Fully done but kept on-screen briefly after the last item was marked done. */
  lingering?: boolean;
  /** Table session includes grill/BBQ. */
  hasGrill?: boolean;
  /** Includes a staff table message. */
  hasMessage?: boolean;
};

type BuildOrderCardsInput = {
  items: Array<
    OrderItem & {
      tableId: string;
      createdAt?: string;
      readyAt?: string;
    }
  >;
  menuItems: MenuItem[];
  tableLabelById: Map<string, string>;
  language: LanguageCode;
  companionStore: GrillCompanionStore;
  resolveName: (item: OrderItem) => string;
  resolveNote: (item: OrderItem) => string | null;
  /** Wave/card ids still showing after the last pending line was marked done. */
  lingerUntilByCardId?: Map<string, number> | Record<string, number>;
  nowMs?: number;
  /** When true, grill/BBQ dishes and companions also show Chinese. */
  showChineseForGrill?: boolean;
  /** Menu item ids that should also show Chinese under the primary label. */
  forceChineseMenuItemIds?: Iterable<string>;
  /** When true (e.g. KDS kitchen station), item names show Chinese as primary (big) and English as secondary (small). */
  chinesePrimary?: boolean;
};

function lineAggregateKey(item: OrderItem): string {
  return [
    item.menuItemId ?? "",
    item.name,
    item.notes ?? "",
    item.notesTranslated ?? "",
    item.station ?? "",
    item.modifiers?.itemTransfer?.fromLabel ?? "",
  ].join("\u0001");
}

function buildCompanionLinesForParent(
  parentId: string,
  language: LanguageCode,
  companionStore: GrillCompanionStore,
  showChineseForGrill = true,
  chinesePrimary = false,
): { lines: ServerScreenOrderCardLine[]; pendingCount: number } {
  const lines: ServerScreenOrderCardLine[] = [];
  let pendingCount = 0;
  for (const companion of GRILL_FIRST_ORDER_COMPANIONS) {
    const key = companionKeyFor(parentId, companion.id);
    const doneAt = companionStore.done[key];
    if (!doneAt && !isCompanionPending(companionStore, parentId, companion.id)) continue;
    if (!doneAt) pendingCount += 1;
    const zh = companion.names.zh?.trim() || "";
    const en = companion.names.en?.trim() || "";
    const primary = chinesePrimary && zh ? zh : (companion.names[language] || companion.names.en);
    const secondary = chinesePrimary && zh
      ? (en && en !== zh ? en : null)
      : (showChineseForGrill && language !== "zh" && Boolean(zh) && zh !== primary ? zh : null);
    lines.push({
      key,
      kind: "companion",
      name: primary,
      nameZh: secondary,
      note: null,
      remainingIds: doneAt ? [] : [key],
      unitIds: [key],
      doneCount: doneAt ? 1 : 0,
      companionKey: key,
      parentItemId: parentId,
      isGrill: true,
    });
  }
  return { lines, pendingCount };
}

/** Sides that ride with the BBQ sauces line, in display order. Charcoal stays its own line. */
const GRILL_BUNDLED_COMPANION_IDS = ["banchan", "garlic", "lettuce", "leek"] as const;

function grillCompanionName(id: string, lang: LanguageCode): string {
  const companion = GRILL_FIRST_ORDER_COMPANIONS.find((row) => row.id === id);
  return companion ? companion.names[lang] || companion.names.en : id;
}

function bbqSaucesLabel(lang: LanguageCode, guests: number): string {
  const base = lang === "zh" ? "BBQ酱料" : lang === "vi" ? "Nước chấm BBQ" : "BBQ Sauces";
  return guests > 0 ? `${base} (${guests})` : base;
}

/**
 * Kitchen asked for two sub-lines under a grill dish:
 * "BBQ Sauces (n) - Banchan - Garlic - Lettuce - Leek Salad" and "Charcoal".
 */
export function bundleGrillSideLines(input: {
  sauceLines: ServerScreenOrderCardLine[];
  companionLines: ServerScreenOrderCardLine[];
  sauceGuests: number;
  language: LanguageCode;
  chinesePrimary?: boolean;
  showChineseForGrill?: boolean;
  waveId: string;
  parentId: string | null;
}): ServerScreenOrderCardLine[] {
  const { sauceLines, companionLines, sauceGuests, language, chinesePrimary = false, showChineseForGrill = true } = input;
  const companionId = (line: ServerScreenOrderCardLine) => line.companionKey?.split("::")[1] ?? "";
  const bundledSides = GRILL_BUNDLED_COMPANION_IDS
    .map((id) => companionLines.find((line) => companionId(line) === id))
    .filter((line): line is ServerScreenOrderCardLine => Boolean(line));
  const others = companionLines.filter((line) => !bundledSides.includes(line));
  if (sauceLines.length === 0 && bundledSides.length === 0) return others;

  const labelFor = (lang: LanguageCode) => [
    ...(sauceLines.length ? [bbqSaucesLabel(lang, sauceGuests)] : []),
    ...bundledSides.map((line) => grillCompanionName(companionId(line), lang)),
  ].join(" - ");
  const primaryLang: LanguageCode = chinesePrimary ? "zh" : language;
  const name = labelFor(primaryLang);
  const secondaryLang: LanguageCode | null = chinesePrimary ? "en" : showChineseForGrill && language !== "zh" ? "zh" : null;
  const secondary = secondaryLang ? labelFor(secondaryLang) : null;

  const parts = [...sauceLines, ...bundledSides];
  const remainingIds = parts.flatMap((line) =>
    line.kind === "companion" ? (line.remainingIds.length && line.companionKey ? [line.companionKey] : []) : line.remainingIds);
  const unitIds = parts.flatMap((line) => line.kind === "companion" ? (line.companionKey ? [line.companionKey] : []) : line.unitIds);
  const bundle: ServerScreenOrderCardLine = {
    key: `bundle:${input.waveId}`,
    kind: "item",
    name,
    nameZh: secondary && secondary !== name ? secondary : null,
    note: null,
    remainingIds,
    unitIds,
    doneCount: remainingIds.length === 0 ? 1 : 0,
    parentItemId: input.parentId ?? undefined,
    isGrill: true,
    isSubitem: true,
    isBundle: true,
  };
  return [bundle, ...others];
}

/**
 * Group station items into kitchen order cards (one Send / wave per card).
 * Pending + recently-done lines stay together until the whole card is complete.
 * Grill companions stay until marked done — even if the grill item is done/cancelled/removed.
 */
export function buildServerScreenOrderCards(
  input: BuildOrderCardsInput,
): ServerScreenOrderCard[] {
  const {
    items,
    menuItems,
    tableLabelById,
    language,
    companionStore,
    resolveName,
    resolveNote,
    lingerUntilByCardId,
    nowMs = Date.now(),
    showChineseForGrill = true,
    forceChineseMenuItemIds,
    chinesePrimary = false,
  } = input;

  const forceZhIds = new Set(
    forceChineseMenuItemIds
      ? Array.from(forceChineseMenuItemIds).map((id) => id.trim()).filter(Boolean)
      : [],
  );

  const resolveForcedZh = (item: OrderItem, primary: string): string | null => {
    if (language === "zh") return null;
    const menu = resolveMenuItemForOrder(item, menuItems);
    const zh = menu?.nameZh?.trim() || "";
    if (!zh || zh === primary) return null;
    const forced = Boolean(item.menuItemId && forceZhIds.has(item.menuItemId));
    const grillZh = showChineseForGrill && orderIsGrillDish(item, menuItems);
    if (!forced && !grillZh) return null;
    return zh;
  };

  const lingerUntil = (cardId: string): number => {
    if (!lingerUntilByCardId) return 0;
    if (lingerUntilByCardId instanceof Map) return lingerUntilByCardId.get(cardId) ?? 0;
    return lingerUntilByCardId[cardId] ?? 0;
  };

  const byTable = new Map<string, typeof items>();
  for (const item of items) {
    // Keep cancelled grill rows in session lookup so companion anchors can resolve names/times.
    if (item.hideOnKds) continue;
    const list = byTable.get(item.tableId) ?? [];
    list.push(item);
    byTable.set(item.tableId, list);
  }

  type WaveBucket = {
    tableId: string;
    orderedAt: string;
    items: typeof items;
  };

  const waves = new Map<string, WaveBucket>();
  for (const item of items) {
    if (!item.id || item.hideOnKds) continue;
    if (item.isCancelled || item.kitchenStatus === "cancelled") continue;
    const status = resolveKitchenStatus(item);
    if (status !== "pending" && status !== "ready" && status !== "served") continue;

    const waveId = serverScreenOrderWaveKey(item.tableId, item.createdAt);
    const existing = waves.get(waveId);
    if (!existing) {
      waves.set(waveId, {
        tableId: item.tableId,
        orderedAt: item.createdAt ?? "",
        items: [item],
      });
      continue;
    }
    existing.items.push(item);
    if (item.createdAt && (!existing.orderedAt || item.createdAt < existing.orderedAt)) {
      existing.orderedAt = item.createdAt;
    }
  }

  // Ensure companion-only cards exist when the grill wave was cancelled/removed.
  for (const anchor of Object.values(companionStore.anchors)) {
    const pending = pendingCompanionIds(companionStore, anchor.parentId);
    if (pending.length === 0) continue;
    const waveId = serverScreenOrderWaveKey(anchor.tableId, anchor.createdAt);
    if (waves.has(waveId)) continue;
    waves.set(waveId, {
      tableId: anchor.tableId,
      orderedAt: anchor.createdAt,
      items: [],
    });
  }

  const cards: ServerScreenOrderCard[] = [];
  const companionsAttached = new Set<string>();

  for (const [waveId, wave] of waves) {
    const pendingItems = wave.items.filter((item) => isPreparingColumnVisible(item));
    const tableSession = byTable.get(wave.tableId) ?? [];
    const anchor = companionStore.anchors[wave.tableId];

    let companionLines: ServerScreenOrderCardLine[] = [];
    let pendingCompanions = 0;

    const attachCompanionsForParent = (parentId: string) => {
      if (companionsAttached.has(parentId)) return;
      const built = buildCompanionLinesForParent(
        parentId,
        language,
        companionStore,
        showChineseForGrill,
        chinesePrimary,
      );
      companionLines = built.lines;
      pendingCompanions = built.pendingCount;
      companionsAttached.add(parentId);
    };

    // Keep the visit's original parent even if it was removed or cancelled.
    let companionParentId: string | null = null;
    if (!anchor) {
      for (const item of wave.items) {
        if (shouldShowGrillCompanions(item, tableSession, menuItems)) {
          companionParentId = item.id ?? null;
          break;
        }
      }
    }
    if (
      !companionParentId &&
      anchor &&
      serverScreenOrderWaveKey(anchor.tableId, anchor.createdAt) === waveId
    ) {
      companionParentId = anchor.parentId;
    }
    // Also attach when anchor's parent appears in this wave (ready/served/cancelled gone but wave has other items)
    if (!companionParentId && anchor) {
      const parentInWave = wave.items.some((item) => item.id === anchor.parentId);
      if (parentInWave) companionParentId = anchor.parentId;
    }

    if (companionParentId) attachCompanionsForParent(companionParentId);

    const hasPending = pendingItems.length > 0 || pendingCompanions > 0;
    const cardLingerUntil = lingerUntil(waveId);
    const lingering = !hasPending && cardLingerUntil > nowMs;
    if (!hasPending && !lingering) continue;

    const lineMap = new Map<string, ServerScreenOrderCardLine>();
    const lineOrder: string[] = [];
    const sauceLineMap = new Map<string, ServerScreenOrderCardLine>();
    const sauceLineOrder: string[] = [];
    let sauceGuests = 0;

    const ensureLine = (item: (typeof items)[number], pending: boolean) => {
      const agg = lineAggregateKey(item);
      const key = `item:${waveId}:${agg}`;
      let line = lineMap.get(key);
      if (!line) {
        const isMessage = isKitchenMessageOrder(item);
        let primary: string;
        let secondary: string | null;

        if (chinesePrimary) {
          if (isMessage) {
            const zh = item.notesTranslated?.trim();
            const orig = item.notes?.trim() || item.name;
            primary = zh || orig;
            secondary = zh && orig && orig !== zh ? orig : null;
          } else {
            const { primaryZh, secondaryEn } = kitchenOrderItemDisplayNames(item, menuItems);
            primary = primaryZh;
            secondary = secondaryEn;
          }
        } else {
          primary = isMessage
            ? language === "zh"
              ? item.notesTranslated?.trim() || item.name
              : item.notes?.trim() || item.name
            : resolveName(item);
          const zhForMessage =
            isMessage && language !== "zh"
              ? item.notesTranslated?.trim() || item.name
              : null;
          secondary = isMessage
            ? zhForMessage && zhForMessage !== primary
              ? zhForMessage
              : null
            : resolveForcedZh(item, primary);
        }

        line = {
          key,
          kind: "item",
          name: primary,
          nameZh: secondary,
          note: isMessage ? null : resolveNote(item),
          remainingIds: [],
          unitIds: [],
          doneCount: 0,
          isGrill: orderIsGrillDish(item, menuItems),
          isMessage,
        };
        lineMap.set(key, line);
        lineOrder.push(key);
      }
      if (item.id) line.unitIds.push(item.id);
      if (pending && item.id) line.remainingIds.push(item.id);
      else if (!pending) line.doneCount += 1;
    };

    const ensureSauceSubLine = (item: (typeof items)[number], pending: boolean) => {
      const agg = lineAggregateKey(item);
      const key = `sauce:${waveId}:${agg}`;
      let line = sauceLineMap.get(key);
      if (!line) {
        let primary: string;
        let secondary: string | null;
        if (chinesePrimary) {
          const zh = grillGuestPrepDisplayName(item, "zh");
          const en = grillGuestPrepDisplayName(item, "en");
          primary = zh || en;
          secondary = zh && en && en !== zh ? en : null;
        } else {
          primary = resolveName(item);
          const zhName = grillGuestPrepDisplayName(item, "zh");
          const showZh =
            showChineseForGrill && language !== "zh" && Boolean(zhName) && zhName !== primary;
          secondary = showZh ? zhName : null;
        }
        line = {
          key,
          kind: "item",
          name: primary,
          nameZh: secondary,
          note: null,
          remainingIds: [],
          unitIds: [],
          doneCount: 0,
          isSubitem: true,
          parentItemId: companionParentId ?? undefined,
        };
        sauceLineMap.set(key, line);
        sauceLineOrder.push(key);
      }
      sauceGuests += grillGuestCountFromPrepOrder(item) ?? 0;
      if (item.id) line.unitIds.push(item.id);
      if (pending && item.id) line.remainingIds.push(item.id);
      else if (!pending) line.doneCount += 1;
    };

    const waveSorted = wave.items.slice().sort((a, b) => {
      const aGrill = orderIsGrillDish(a, menuItems) ? 0 : 1;
      const bGrill = orderIsGrillDish(b, menuItems) ? 0 : 1;
      if (aGrill !== bGrill) return aGrill - bGrill;
      const at = a.createdAt ?? "";
      const bt = b.createdAt ?? "";
      if (at !== bt) return at < bt ? -1 : 1;
      return (a.id ?? "").localeCompare(b.id ?? "");
    });
    for (const item of waveSorted) {
      if (isGrillGuestPrepOrder(item)) {
        if (isPreparingColumnVisible(item)) ensureSauceSubLine(item, true);
        else {
          const status = resolveKitchenStatus(item);
          if (status === "ready" || status === "served") ensureSauceSubLine(item, false);
        }
        continue;
      }
      if (isPreparingColumnVisible(item)) ensureLine(item, true);
      else {
        const status = resolveKitchenStatus(item);
        if (status === "ready" || status === "served") ensureLine(item, false);
      }
    }

    const itemLines = lineOrder.map((key) => lineMap.get(key)!).filter(Boolean);
    const sauceLines = sauceLineOrder.map((key) => sauceLineMap.get(key)!).filter(Boolean);
    // Grill dishes first (sauces + sides stay under the grill parent), then messages.
    itemLines.sort((a, b) => {
      const aGrill = a.isGrill ? 0 : 1;
      const bGrill = b.isGrill ? 0 : 1;
      if (aGrill !== bGrill) return aGrill - bGrill;
      const aMsg = a.isMessage ? 0 : 1;
      const bMsg = b.isMessage ? 0 : 1;
      if (aMsg !== bMsg) return aMsg - bMsg;
      return 0;
    });
    const nestedLines = bundleGrillSideLines({
      sauceLines,
      companionLines,
      sauceGuests,
      language,
      chinesePrimary,
      showChineseForGrill,
      waveId,
      parentId: companionParentId,
    });
    const lines: ServerScreenOrderCardLine[] = [];
    let nestedPlaced = false;
    const placeNestedUnderGrill = () => {
      if (nestedPlaced) return;
      nestedPlaced = true;
      lines.push(...nestedLines);
    };
    for (const line of itemLines) {
      lines.push(line);
      if (
        companionParentId &&
        line.unitIds.includes(companionParentId)
      ) {
        placeNestedUnderGrill();
      }
    }
    if (!nestedPlaced && nestedLines.length > 0) {
      // Grill set missing from wave (done/cancelled) — keep sauces/companions on this card.
      lines.unshift(...nestedLines);
    }

    const ageFrom =
      pendingItems
        .map((item) => item.createdAt)
        .filter((value): value is string => Boolean(value))
        .sort()[0] ??
      (companionParentId && pendingCompanions > 0
        ? companionStore.anchors[wave.tableId]?.createdAt
        : undefined) ??
      wave.orderedAt;

    const hasGrill =
      Boolean(companionParentId) ||
      tableSessionHasGrill(tableSession, menuItems) ||
      lines.some((line) => line.isGrill);
    const hasMessage = lines.some((line) => line.isMessage);

    cards.push({
      id: waveId,
      tableId: wave.tableId,
      tableLabel: tableLabelById.get(wave.tableId) ?? "—",
      ticketId: formatServerScreenTicketId(wave.orderedAt,wave.items.map(item=>stationTicketNumber(item.modifiers)).find(number=>number!==undefined)??anchor?.ticketNumber),
      orderedAt: wave.orderedAt,
      ageFrom,
      lines,
      hasPending,
      lingering,
      hasGrill,
      hasMessage,
    });
  }

  // Match the visible preparation timer: oldest outstanding work comes first.
  // Completed cards retained for their exit period must not lead the queue.
  return cards.sort((a, b) => {
    if (a.hasPending !== b.hasPending) return a.hasPending ? -1 : 1;
    const aStart = Date.parse(a.ageFrom || a.orderedAt);
    const bStart = Date.parse(b.ageFrom || b.orderedAt);
    const aTime = Number.isFinite(aStart) ? aStart : Infinity;
    const bTime = Number.isFinite(bStart) ? bStart : Infinity;
    if (aTime !== bTime) return aTime - bTime;
    if (a.orderedAt !== b.orderedAt) return a.orderedAt < b.orderedAt ? -1 : 1;
    return a.id.localeCompare(b.id);
  });
}
