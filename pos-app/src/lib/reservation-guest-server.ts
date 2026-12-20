import { loadLiveTableAvailability } from "@/src/lib/table-availability-server";
import { availabilityOccupancyInputs } from "@/lib/table-availability";
import { readAuthSession } from "@/src/lib/auth/session";
import { todayIsoDateInVenue } from "@/lib/venue-timezone";
import { requireValidReferralForBooking } from "@/src/lib/referral-actions";
import {
  buildTimeSlotsForDate,
  countGuestsInSlot,
  DEFAULT_RESERVATION_OPERATING_HOURS,
  getWeekdayKeyForDateIso,
  type SlotCapacityRow,
} from "@/lib/reservation-slots";
import {
  blockedTableLabels,
  clampReservationDurationMinutes,
  clampReservationBufferMinutes,
  DEFAULT_RESERVATION_DURATION_MINUTES,
  evaluateReservationCapacity,
  evaluateSlotsForGuest,
  type CapacityEvaluateResult,
  type CapacityReservationInput,
  type GrillNeed,
  type OccupiedTableInput,
  type SlotAvailability,
  resolveGrill,
} from "@/lib/reservation-capacity-engine";
import { ONLINE_SELF_SERVE_MAX_PARTY } from "@/lib/reservation-party-limits";
import { generateBookingCode, generateManageToken } from "@/lib/reservation-codes";
import {
  parseReservationEventTypes,
  parseReservationGuestTexts,
  parseReservationRequiredFields,
  type GuestReservationLang,
} from "@/lib/reservation-guest-form";
import { guestReservationCopy, parseGuestReservationLang } from "@/lib/i18n/guest-reservation";
import type { AppSettings, ReservationOperatingHours, ReservationStatus } from "@/lib/types";
import { venueDayRangeUtc, venueWallTimeToUtc } from "@/lib/venue-timezone";
import { createSupabaseAdmin } from "@/src/lib/supabase-admin";
import { loadActiveReservationHolds } from "@/src/lib/reservation-holds";
import { validateGuestCancellation } from "@/lib/reservation-cancel-reasons";
import type { ReservationNotificationSnapshot } from "@/lib/reservation-notification-details";

export interface OnlineBookInput {
  referralCode?: string;
  guestName: string;
  email: string;
  phone: string;
  guestCount: number;
  date: string;
  time: string;
  notes?: string;
  eventType?: string;
  gdprConsent?: boolean;
  lang?: GuestReservationLang;
  /** Client Screen / reception: allow empty email even if settings require it. */
  emailOptional?: boolean;
  /** Client Screen / reception: create as confirmed staff booking (check-in ready). */
  receptionDesk?: boolean;
  /** Short-lived capacity hold token from /api/reservations/hold. */
  holdToken?: string;
  wantsGrill?: "yes" | "no" | "undecided" | null;
  /** Staff POS may force-accept when engine says Full. Guests cannot. */
  staffOverrideCapacity?: boolean;
}

export interface GuestReservationPublic {
  updatedAt?: string;
  cancellationReason?: string | null;
  cancellationNote?: string;
  cancelledBy?: string;
  id: string;
  bookingCode: string;
  manageToken: string;
  guestName: string;
  guestEmail: string | null;
  guestPhone: string | null;
  partySize: number;
  reservedAt: string;
  status: ReservationStatus;
  notes: string | null;
  eventType: string | null;
}

const MANAGEABLE_STATUSES: ReservationStatus[] = ["pending", "confirmed", "late"];

type ReservationGuestSettings = Pick<
  AppSettings,
  | "reservationTimeStep"
  | "reservationCapacityLimitsEnabled"
  | "reservationMaxGuestsPerSlot"
  | "reservationDurationMinutes"
  | "reservationBufferMinutes"
  | "reservationOperatingHours"
  | "reservationRequiredFields"
  | "reservationEventTypes"
>;

const DEFAULT_RESERVATION_SETTINGS: ReservationGuestSettings = {
  reservationTimeStep: 30,
  reservationCapacityLimitsEnabled: true,
  reservationMaxGuestsPerSlot: 20,
  reservationDurationMinutes: DEFAULT_RESERVATION_DURATION_MINUTES,
  reservationBufferMinutes: 0,
  reservationOperatingHours: DEFAULT_RESERVATION_OPERATING_HOURS,
  reservationRequiredFields: parseReservationRequiredFields(null),
  reservationEventTypes: parseReservationEventTypes(null),
};

function parseOperatingHours(value: unknown): ReservationOperatingHours {
  if (!value || typeof value !== "object") return DEFAULT_RESERVATION_OPERATING_HOURS;
  return {
    ...DEFAULT_RESERVATION_OPERATING_HOURS,
    ...(value as ReservationOperatingHours),
  };
}

export async function fetchReservationGuestSettings(): Promise<ReservationGuestSettings> {
  try {
    const admin = createSupabaseAdmin();
    const auth = await readAuthSession();
    const { data, error } = await admin
      .from("settings")
      .select("reservation_time_step, reservation_capacity_limits_enabled, reservation_max_guests_per_slot, reservation_duration_minutes, reservation_buffer_minutes, reservation_operating_hours, reservation_required_fields, reservation_event_types")
      .eq(auth ? "business_id" : "id", auth ? auth.businessId : 1)
      .maybeSingle();

    // Preserve saved settings while additive reservation migrations are pending.
    if (error && /reservation_duration_minutes|reservation_buffer_minutes|reservation_capacity_limits_enabled/i.test(error.message)) {
      const legacy = await admin
        .from("settings")
        .select("*")
        .eq(auth ? "business_id" : "id", auth ? auth.businessId : 1)
        .maybeSingle();
      if (!legacy.data) return DEFAULT_RESERVATION_SETTINGS;
      return {
        reservationCapacityLimitsEnabled: legacy.data.reservation_capacity_limits_enabled !== false,
        reservationTimeStep:
          legacy.data.reservation_time_step ?? DEFAULT_RESERVATION_SETTINGS.reservationTimeStep,
        reservationMaxGuestsPerSlot:
          legacy.data.reservation_max_guests_per_slot ??
          DEFAULT_RESERVATION_SETTINGS.reservationMaxGuestsPerSlot,
        reservationDurationMinutes: clampReservationDurationMinutes(legacy.data.reservation_duration_minutes ?? DEFAULT_RESERVATION_SETTINGS.reservationDurationMinutes),
        reservationBufferMinutes: clampReservationBufferMinutes(legacy.data.reservation_buffer_minutes),
        reservationOperatingHours: parseOperatingHours(legacy.data.reservation_operating_hours),
        reservationRequiredFields: parseReservationRequiredFields(
          legacy.data.reservation_required_fields,
        ),
        reservationEventTypes: parseReservationEventTypes(legacy.data.reservation_event_types),
      };
    }

    if (!data) return DEFAULT_RESERVATION_SETTINGS;

    return {
      reservationCapacityLimitsEnabled: data.reservation_capacity_limits_enabled !== false,
      reservationTimeStep:
        data.reservation_time_step ?? DEFAULT_RESERVATION_SETTINGS.reservationTimeStep,
      reservationMaxGuestsPerSlot:
        data.reservation_max_guests_per_slot ??
        DEFAULT_RESERVATION_SETTINGS.reservationMaxGuestsPerSlot,
      reservationDurationMinutes: clampReservationDurationMinutes(
        (data as { reservation_duration_minutes?: number | null }).reservation_duration_minutes ??
          DEFAULT_RESERVATION_SETTINGS.reservationDurationMinutes,
      ),
      reservationBufferMinutes: clampReservationBufferMinutes(data.reservation_buffer_minutes),
      reservationOperatingHours: parseOperatingHours(data.reservation_operating_hours),
      reservationRequiredFields: parseReservationRequiredFields(data.reservation_required_fields),
      reservationEventTypes: parseReservationEventTypes(data.reservation_event_types),
    };
  } catch {
    return DEFAULT_RESERVATION_SETTINGS;
  }
}

export function isGuestManageableStatus(status: ReservationStatus): boolean {
  return MANAGEABLE_STATUSES.includes(status);
}

function mapPublicRow(row: {
  updated_at?: string;
  id: string;
  booking_code: string | null;
  manage_token: string | null;
  guest_name: string;
  guest_email: string | null;
  guest_phone: string | null;
  party_size: number;
  reserved_at: string;
  status: ReservationStatus;
  notes: string | null;
  event_type?: string | null;
}): GuestReservationPublic | null {
  if (!row.booking_code || !row.manage_token) return null;
  return {
    id: row.id,
    bookingCode: row.booking_code,
    manageToken: row.manage_token,
    guestName: row.guest_name,
    guestEmail: row.guest_email,
    guestPhone: row.guest_phone,
    partySize: row.party_size,
    reservedAt: row.reserved_at,
    status: row.status,
    notes: row.notes,
    eventType: row.event_type ?? null,
    updatedAt: row.updated_at,
  };
}

export async function ensureReservationCodes(reservationId: string): Promise<{
  bookingCode: string;
  manageToken: string;
  error: Error | null;
}> {
  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .from("reservations")
    .select("booking_code, manage_token")
    .eq("id", reservationId)
    .single();

  if (error || !data) {
    return {
      bookingCode: "",
      manageToken: "",
      error: error ? new Error(error.message) : new Error("Reservation not found"),
    };
  }

  if (data.booking_code && data.manage_token) {
    return { bookingCode: data.booking_code, manageToken: data.manage_token, error: null };
  }

  const bookingCode = data.booking_code || generateBookingCode();
  const manageToken = data.manage_token || generateManageToken();
  const { error: updateError } = await admin
    .from("reservations")
    .update({
      booking_code: bookingCode,
      manage_token: manageToken,
      updated_at: new Date().toISOString(),
    })
    .eq("id", reservationId);

  return {
    bookingCode,
    manageToken,
    error: updateError ? new Error(updateError.message) : null,
  };
}

type DayCapacityContext = {
  settings: ReservationGuestSettings;
  reservations: CapacityReservationInput[];
  occupiedTables: OccupiedTableInput[];
};

/** Staff-closed start times per table label (empty when the SQL patch is missing). */
export async function loadTableSlotBlocks(): Promise<Map<string, string[]>> {
  const blocks = new Map<string, string[]>();
  try {
    const { data, error } = await createSupabaseAdmin().from("tables").select("label, blocked_slots");
    if (error) return blocks;
    for (const row of (data ?? []) as Array<{ label: string; blocked_slots?: string[] | null }>) {
      if (row.blocked_slots?.length) blocks.set(String(row.label).trim().toUpperCase(), row.blocked_slots);
    }
  } catch { /* column not installed yet */ }
  return blocks;
}

export async function loadDayCapacityContext(dateIso: string, savedSettings?: ReservationGuestSettings): Promise<DayCapacityContext> {
  const settings = savedSettings ?? await fetchReservationGuestSettings();
  const admin = createSupabaseAdmin();
  const { startIso, endExclusiveIso } = venueDayRangeUtc(dateIso);
  const today = todayIsoDateInVenue();
  if (dateIso >= today && new Date(startIso).getTime() < Date.now() + 48 * 60 * 60_000) {
    try {
      const auth = await readAuthSession();
      const { source } = await loadLiveTableAvailability(auth?.businessId ?? null);
      const slotBlocks = await loadTableSlotBlocks();
      return { settings: { ...settings, reservationDurationMinutes: source.durationMinutes,
        reservationBufferMinutes: source.bufferMinutes }, reservations: source.reservations,
        occupiedTables: availabilityOccupancyInputs(source).map((table) => ({
          ...table, blockedSlots: slotBlocks.get(table.label.trim().toUpperCase()) ?? null })) };
    } catch { /* Preserve existing booking behavior while the additive migration is being installed. */ }
  }

  type ExistingRow = {
    id: string;
    party_size: number;
    actual_party_size?: number | null;
    checked_in_at?: string | null;
    reserved_at: string;
    status: string;
    notes: string | null;
    wants_grill?: string | null;
    tables?: { label: string } | { label: string }[] | null;
    secondary_table?: { label: string } | { label: string }[] | null;
    tertiary_table?: { label: string } | { label: string }[] | null;
  };
  // Include overlapping visits from adjacent days and active check-ins, from
  // every booking source. Keep physical assignments even on older schemas.
  const padding = settings.reservationDurationMinutes * 60_000;
  const from = new Date(new Date(startIso).getTime() - padding).toISOString();
  const until = new Date(new Date(endExclusiveIso).getTime() + padding).toISOString();
  const readReservations = async (withVisitDetails: boolean): Promise<ExistingRow[]> => {
    const rows: ExistingRow[] = [];
    for (let offset = 0; ; offset += 500) {
      const { data, error } = await admin.from("reservations").select(
        `id, party_size, reserved_at, status, notes, ${withVisitDetails ? "actual_party_size, checked_in_at, wants_grill," : ""}
        tables!table_id(label), secondary_table:tables!secondary_table_id(label), tertiary_table:tables!tertiary_table_id(label)`,
      ).in("status", ["pending", "confirmed", "late", "checked_in"])
        .or(`and(reserved_at.gte.${from},reserved_at.lt.${until}),status.eq.checked_in`)
        .order("reserved_at").order("id").range(offset, offset + 499);
      if (error) throw error;
      const page = (data ?? []) as unknown as ExistingRow[];
      rows.push(...page);
      if (page.length < 500) return rows;
    }
  };
  let existingRows: ExistingRow[];
  try {
    existingRows = await readReservations(true);
  } catch (error) {
    const failure = error as { code?: string; message?: string };
    if (!["42703", "PGRST204"].includes(failure.code ?? "")
      || !/actual_party_size|checked_in_at|wants_grill/i.test(failure.message ?? "")) throw error;
    existingRows = await readReservations(false);
  }
  const labelOf = (join: ExistingRow["tables"]) => Array.isArray(join) ? join[0]?.label : join?.label;
  const reservations: CapacityReservationInput[] = existingRows.map((row) => ({
    id: row.id,
    partySize: row.party_size,
    actualPartySize: row.actual_party_size,
    checkedInAt: row.checked_in_at,
    reservedAt: row.reserved_at,
    status: row.status,
    notes: row.notes,
    wantsGrill: row.wants_grill === "yes" || row.wants_grill === "no" || row.wants_grill === "undecided"
      ? row.wants_grill : undefined,
    tableLabel: labelOf(row.tables),
    secondaryTableLabel: labelOf(row.secondary_table),
    tertiaryTableLabel: labelOf(row.tertiary_table),
  }));

  let occupiedTables: OccupiedTableInput[] = [];
  try {
    let floorResult = await admin
      .from("tables")
      .select("label, status, occupied_at, availability_blocked, blocked_slots");
    if (floorResult.error && /blocked_slots/i.test(floorResult.error.message)) {
      floorResult = await admin.from("tables").select("label, status, occupied_at, availability_blocked") as typeof floorResult;
    }
    let floorRows = floorResult.data;
    if (floorResult.error) {
      if (!/availability_blocked/i.test(floorResult.error.message)) throw floorResult.error;
      const legacy = await admin.from("tables").select("label, status, occupied_at");
      if (legacy.error) throw legacy.error;
      floorRows = (legacy.data ?? []).map((row) => ({ ...row, availability_blocked: false, blocked_slots: null }));
    }
    occupiedTables = (floorRows ?? []).map((row) => ({
      label: String(row.label),
      occupied: row.status === "waiting" || row.status === "ready",
      occupiedAt: (row as { occupied_at?: string | null }).occupied_at ?? null,
      blocked: row.availability_blocked === true || !["empty", "waiting", "ready"].includes(String(row.status)),
      blockedSlots: (row as { blocked_slots?: string[] | null }).blocked_slots ?? null,
    }));
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : "Could not read current floor availability.");
  }

  return { settings, reservations, occupiedTables };
}

/** Guest-facing slot availability (Available / Limited / Full) — no table labels. */
export async function evaluateGuestSlotAvailability(input: {
  date: string;
  partySize: number;
  grill?: GrillNeed;
  times?: string[];
  excludeReservationId?: string;
}): Promise<{
  slots: Array<{
    time: string;
    availability: CapacityEvaluateResult["availability"];
    guestStatus: CapacityEvaluateResult["guestStatus"];
  }>;
  settings: ReservationGuestSettings;
}> {
  const settings = await fetchReservationGuestSettings();
  const times =
    input.times ??
    buildTimeSlotsForDate(
      input.date,
      settings.reservationOperatingHours,
      settings.reservationTimeStep,
    );

  if (!settings.reservationCapacityLimitsEnabled) {
    return { settings, slots: times.map((time) => ({ time, availability: "available", guestStatus: "available" })) };
  }
  const holds = await loadActiveReservationHolds(input.date);
  const ctx = await loadDayCapacityContext(input.date, settings);

  const evaluated = evaluateSlotsForGuest({
    dateIso: input.date,
    times,
    partySize: Math.max(1, input.partySize),
    grill: input.grill ?? null,
    reservations: [...ctx.reservations, ...holds],
    occupiedTables: ctx.occupiedTables,
    maxGuestsPerSlot: ctx.settings.reservationMaxGuestsPerSlot,
    durationMinutes: ctx.settings.reservationDurationMinutes,
    bufferMinutes: ctx.settings.reservationBufferMinutes,
    excludeReservationId: input.excludeReservationId,
  });

  return {
    settings: ctx.settings,
    slots: evaluated.map(({ time, result }) => ({
      time,
      availability: result.availability,
      guestStatus: result.guestStatus,
    })),
  };
}

export type StaffCapacitySlotDetail = {
  time: string;
  availability: SlotAvailability;
  recommendationLabel: string | null;
  freeConfigurationCount: number;
  overlappingGuestCount: number;
  remainingSeatEstimate: number;
  heldGuests: number;
  warnings: string[];
  staffSummary: string;
  blockedLabels: string[];
};

export type StaffPartySizeSummary = {
  partySize: number;
  available: number;
  limited: number;
  full: number;
};

/** Staff-only day capacity — includes table labels, blocked sets, and seating counts. */
export async function evaluateStaffDayCapacity(input: {
  date: string;
  partySize: number;
  grill?: GrillNeed;
}): Promise<{
  date: string;
  partySize: number;
  grill: GrillNeed;
  maxGuestsPerSlot: number;
  slots: StaffCapacitySlotDetail[];
  summary: { available: number; limited: number; full: number; total: number };
  partySizeSummaries: StaffPartySizeSummary[];
}> {
  const partySize = Math.max(1, input.partySize);
  const grill: GrillNeed = input.grill ?? null;
  const holds = await loadActiveReservationHolds(input.date);
  const ctx = await loadDayCapacityContext(input.date);
  const reservations = [...ctx.reservations, ...holds];
  const placementCache = new Map<string, boolean>();
  const times = buildTimeSlotsForDate(
    input.date,
    ctx.settings.reservationOperatingHours,
    ctx.settings.reservationTimeStep,
  );

  const heldGuestsByTime = Object.fromEntries(times.map((time) => [time, holds.filter((hold) =>
    new Date(hold.reservedAt).getTime() === venueWallTimeToUtc(input.date, time).getTime()).reduce((sum, hold) => sum + hold.partySize, 0)]));

  const durationMinutes = ctx.settings.reservationDurationMinutes;

  const evaluated = evaluateSlotsForGuest({
    dateIso: input.date,
    times,
    partySize,
    grill,
    reservations,
    occupiedTables: ctx.occupiedTables,
    maxGuestsPerSlot: ctx.settings.reservationMaxGuestsPerSlot,
    durationMinutes,
    bufferMinutes: ctx.settings.reservationBufferMinutes,
    placementCache,
  });

  const slots: StaffCapacitySlotDetail[] = evaluated.map(({ time, result }) => {
    const blocked = blockedTableLabels({
      reservations,
      occupiedTables: ctx.occupiedTables,
      dateIso: input.date,
      time,
      durationMinutes,
      bufferMinutes: ctx.settings.reservationBufferMinutes,
    });
    return {
      time,
      availability: result.availability,
      recommendationLabel: result.recommendationLabel,
      freeConfigurationCount: result.freeConfigurationCount,
      overlappingGuestCount: result.overlappingGuestCount,
      remainingSeatEstimate: result.remainingSeatEstimate,
      heldGuests: heldGuestsByTime[time] ?? 0,
      warnings: result.warnings,
      staffSummary: result.staffSummary,
      blockedLabels: [...blocked].sort((a, b) => a.localeCompare(b)),
    };
  });

  const summary = {
    total: slots.length,
    available: slots.filter((row) => row.availability === "available").length,
    limited: slots.filter((row) => row.availability === "limited").length,
    full: slots.filter((row) => row.availability === "full").length,
  };

  const referenceSizes = [2, 4, 6, 8, 10, 12].filter(
    (size) => size <= ONLINE_SELF_SERVE_MAX_PARTY || size === partySize,
  );
  const uniqueSizes = [...new Set([partySize, ...referenceSizes])].sort((a, b) => a - b);

  const partySizeSummaries: StaffPartySizeSummary[] = uniqueSizes.map((size) => {
    const rows = evaluateSlotsForGuest({
      dateIso: input.date,
      times,
      partySize: size,
      grill,
      reservations,
      occupiedTables: ctx.occupiedTables,
      maxGuestsPerSlot: ctx.settings.reservationMaxGuestsPerSlot,
      durationMinutes,
      bufferMinutes: ctx.settings.reservationBufferMinutes,
      placementCache,
    });
    return {
      partySize: size,
      available: rows.filter((row) => row.result.availability === "available").length,
      limited: rows.filter((row) => row.result.availability === "limited").length,
      full: rows.filter((row) => row.result.availability === "full").length,
    };
  });

  return {
    date: input.date,
    partySize,
    grill,
    maxGuestsPerSlot: ctx.settings.reservationMaxGuestsPerSlot,
    slots,
    summary,
    partySizeSummaries,
  };
}

export async function patchReservationEmailStatus(
  reservationId: string,
  fields: {
    cancelEmailStatus?: string;
    cancelEmailError?: string | null;
    confirmEmailStatus?: string;
  },
): Promise<void> {
  try {
    const admin = createSupabaseAdmin();
    const payload: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (fields.cancelEmailStatus !== undefined) {
      payload.cancel_email_status = fields.cancelEmailStatus;
    }
    if (fields.cancelEmailError !== undefined) {
      payload.cancel_email_error = fields.cancelEmailError;
    }
    if (fields.confirmEmailStatus !== undefined) {
      payload.confirm_email_status = fields.confirmEmailStatus;
    }
    await admin.from("reservations").update(payload).eq("id", reservationId);
  } catch {
    /* columns may not exist yet */
  }
}

/** Settings message added to every confirmation email (null when off or empty). */
export async function readConfirmEmailMessage(): Promise<string | null> {
  try {
    const { data, error } = await createSupabaseAdmin().from("settings").select("reservation_guest_texts").limit(1).maybeSingle();
    if (error) return null;
    const config = parseReservationGuestTexts((data as { reservation_guest_texts?: unknown } | null)?.reservation_guest_texts).confirmEmail;
    return config.enabled && config.message.trim() ? config.message.trim() : null;
  } catch {
    return null;
  }
}

/** Staff message waiting for a pending reservation; emailed when staff confirm. */
export async function readPendingGuestMessage(reservationId: string): Promise<string | null> {
  try {
    const admin = createSupabaseAdmin();
    const { data, error } = await admin
      .from("reservations")
      .select("pending_guest_message")
      .eq("id", reservationId)
      .maybeSingle();
    if (error) return null;
    const value = (data as { pending_guest_message?: string | null } | null)?.pending_guest_message;
    return value?.trim() || null;
  } catch {
    return null;
  }
}

/** Queue (append) or clear the staff message for a pending reservation.
 * Returns false when the column is missing (SQL patch not run yet). */
export async function writePendingGuestMessage(reservationId: string, message: string | null): Promise<boolean> {
  try {
    const admin = createSupabaseAdmin();
    let next: string | null = null;
    if (message?.trim()) {
      const previous = await readPendingGuestMessage(reservationId);
      const add = message.trim();
      next = previous && previous !== add ? `${previous}\n\n${add}` : add;
      next = next.slice(-1000);
    }
    const { error } = await admin
      .from("reservations")
      .update({ pending_guest_message: next })
      .eq("id", reservationId);
    return !error;
  } catch {
    return false;
  }
}

async function validateSlotCapacity(params: {
  settings: ReservationGuestSettings;
  date: string;
  time: string;
  guestCount: number;
  excludeReservationId?: string;
  grill?: GrillNeed;
}): Promise<{ ok: true; guestCount: number } | { ok: false; error: string }> {
  const { settings, date, time, excludeReservationId } = params;
  const reservedAt = venueWallTimeToUtc(date, time);
  const dayKey = getWeekdayKeyForDateIso(date);
  const dayConfig = settings.reservationOperatingHours[dayKey];

  if (!dayConfig.enabled) {
    return { ok: false, error: "Reservations are not accepted on this day." };
  }

  const slots = buildTimeSlotsForDate(
    date,
    settings.reservationOperatingHours,
    settings.reservationTimeStep,
  );
  if (!slots.includes(time)) {
    return { ok: false, error: "Selected time is outside booking hours." };
  }
  if (reservedAt.getTime() <= Date.now()) return { ok: false, error: "Please choose a future reservation time." };

  const guestCount = Math.max(1, Math.floor(params.guestCount));
  if (!settings.reservationCapacityLimitsEnabled) return { ok: true, guestCount };
  const holds = await loadActiveReservationHolds(date);
  const ctx = await loadDayCapacityContext(date, settings);
  const result = evaluateReservationCapacity({ dateIso: date, time, partySize: guestCount, grill: params.grill ?? null,
    reservations: [...ctx.reservations, ...holds], occupiedTables: ctx.occupiedTables,
    durationMinutes: ctx.settings.reservationDurationMinutes, bufferMinutes: ctx.settings.reservationBufferMinutes,
    excludeReservationId });
  if (result.availability === "full") return { ok: false, error: "No available table fits this reservation. Please choose another time." };

  return { ok: true, guestCount };
}

function validateGuestInput(
  input: OnlineBookInput,
  settings: ReservationGuestSettings,
): string | null {
  const lang = parseGuestReservationLang(input.lang);
  const copy = guestReservationCopy(lang);
  const required = settings.reservationRequiredFields;
  const guestName = input.guestName.trim();
  const email = input.email.trim();
  const phone = input.phone.trim();
  const eventType = input.eventType?.trim() ?? "";

  if (input.wantsGrill !== "yes" && input.wantsGrill !== "no") return copy.errorBbq;

  if (required.name && !guestName) return copy.errorName;
  if (required.email && !email && !input.emailOptional) return copy.errorEmail;
  if (required.phone && !phone) return copy.errorPhone;
  if ((required.date || required.time) && (!input.date || !input.time)) {
    return copy.errorDateTime;
  }
  if (
    required.eventType &&
    settings.reservationEventTypes.length > 0 &&
    !eventType
  ) {
    return copy.errorEventType;
  }
  if (eventType) {
    const allowed = settings.reservationEventTypes.some((row) => row.id === eventType);
    if (!allowed) return copy.errorEventType;
  }
  if (!input.gdprConsent) return copy.errorGdpr;
  return null;
}

export async function createOnlineReservationServer(input: OnlineBookInput): Promise<{
  data: GuestReservationPublic | null;
  error: string | null;
}> {
  const settings = await fetchReservationGuestSettings();
  const validationError = validateGuestInput(input, settings);
  if (validationError) return { data: null, error: validationError };

  if (!input.date || !input.time) {
    const copy = guestReservationCopy(parseGuestReservationLang(input.lang));
    return { data: null, error: copy.errorDateTime };
  }

  if (
    !input.receptionDesk &&
    input.guestCount > ONLINE_SELF_SERVE_MAX_PARTY
  ) {
    const copy = guestReservationCopy(parseGuestReservationLang(input.lang));
    return { data: null, error: copy.largePartyMessage };
  }

  const guestCount = Math.max(1, Math.floor(input.guestCount));

  const holds = settings.reservationCapacityLimitsEnabled ? await loadActiveReservationHolds(input.date, input.holdToken) : [];
  const ctx = settings.reservationCapacityLimitsEnabled
    ? await loadDayCapacityContext(input.date, settings)
    : { settings, reservations: [], occupiedTables: [] };

  const evaluation = evaluateReservationCapacity({
    dateIso: input.date,
    time: input.time,
    partySize: guestCount,
    grill: input.wantsGrill ?? null,
    reservations: [...ctx.reservations, ...holds],
    occupiedTables: ctx.occupiedTables,
    maxGuestsPerSlot: ctx.settings.reservationMaxGuestsPerSlot,
    durationMinutes: ctx.settings.reservationDurationMinutes,
    bufferMinutes: ctx.settings.reservationBufferMinutes,
  });

  if (settings.reservationCapacityLimitsEnabled && evaluation.availability === "full") {
    return {
      data: null,
      error: "This time slot is fully booked. Please choose another time.",
    };
  }

  // Also enforce operating hours via legacy slot list.
  const dayKey = getWeekdayKeyForDateIso(input.date);
  const dayConfig = settings.reservationOperatingHours[dayKey];
  if (!dayConfig?.enabled) {
    return { data: null, error: "Selected date is outside booking hours." };
  }
  const slots = buildTimeSlotsForDate(
    input.date,
    settings.reservationOperatingHours,
    settings.reservationTimeStep,
  );
  if (!slots.includes(input.time)) {
    return { data: null, error: "Selected time is outside booking hours." };
  }
  if (venueWallTimeToUtc(input.date, input.time).getTime() <= Date.now()) return { data: null, error: "Please choose a future reservation time." };

  const guestName = input.guestName.trim();
  const email = input.email.trim();
  const phone = input.phone.trim();
  const eventType = input.eventType?.trim() || null;

  const bookingCode = generateBookingCode();
  const manageToken = generateManageToken();
  const reservedAt = venueWallTimeToUtc(input.date, input.time);
  const admin = createSupabaseAdmin();
  const nowIso = new Date().toISOString();

  let referralCode: string | undefined;
  if(input.referralCode?.trim()) {
    try { referralCode=await requireValidReferralForBooking(input.referralCode); }
    catch(error) { return {data:null,error:error instanceof Error?error.message:"Invalid referral code."}; }
  }
  const insertPayload: Record<string, unknown> = {
    ...(referralCode ? {referral_code:referralCode} : {}),
    guest_name: guestName,
    guest_phone: phone || null,
    guest_email: email || null,
    party_size: guestCount,
    reserved_at: reservedAt.toISOString(),
    notes: input.notes?.trim() || null,
    event_type: eventType,
    gdpr_consent_at: nowIso,
    source: input.receptionDesk ? "reservation" : "online",
    status: input.receptionDesk ? "confirmed" : "pending",
    booking_code: bookingCode,
    manage_token: manageToken,
    updated_at: nowIso,
    guest_submitted_at: nowIso,
    wants_grill: input.wantsGrill ?? null,
    suggested_seating: settings.reservationCapacityLimitsEnabled ? evaluation.recommendationLabel : null,
    suggested_capacity: settings.reservationCapacityLimitsEnabled ? evaluation.capacity : null,
    capacity_status: settings.reservationCapacityLimitsEnabled ? evaluation.availability : "available",
    capacity_warnings: settings.reservationCapacityLimitsEnabled ? evaluation.warnings.join(" · ") || null : null,
    staff_override_capacity: false,
  };

  let { data, error } = await admin
    .from("reservations")
    .insert(insertPayload)
    .select(
      "id, booking_code, manage_token, guest_name, guest_email, guest_phone, party_size, reserved_at, status, notes, event_type, updated_at",
    )
    .single();

  // Backward compatible if capacity columns are not migrated yet.
  if (error && !referralCode && /column .* does not exist/i.test(error.message)) {
    const legacy = await admin
      .from("reservations")
      .insert({
        guest_name: guestName,
        guest_phone: phone || null,
        guest_email: email || null,
        party_size: guestCount,
        reserved_at: reservedAt.toISOString(),
        notes: input.notes?.trim() || null,
        event_type: eventType,
        gdpr_consent_at: nowIso,
        source: input.receptionDesk ? "reservation" : "online",
        status: input.receptionDesk ? "confirmed" : "pending",
        booking_code: bookingCode,
        manage_token: manageToken,
        updated_at: nowIso,
      })
      .select(
        "id, booking_code, manage_token, guest_name, guest_email, guest_phone, party_size, reserved_at, status, notes, event_type, updated_at",
      )
      .single();
    data = legacy.data;
    error = legacy.error;
  }

  if (error || !data) {
    return { data: null, error: error?.message ?? "Failed to create reservation." };
  }

  return { data: mapPublicRow(data), error: null };
}

export async function fetchReservationByManageToken(
  token: string,
): Promise<{ data: GuestReservationPublic | null; error: string | null }> {
  const manageToken = token.trim();
  if (!manageToken) return { data: null, error: "Missing manage token." };

  const admin = createSupabaseAdmin();
  const { data, error } = await admin
    .from("reservations")
    .select(
      "id, booking_code, manage_token, guest_name, guest_email, guest_phone, party_size, reserved_at, status, notes, event_type, updated_at",
    )
    .eq("manage_token", manageToken)
    .maybeSingle();

  if (error) return { data: null, error: error.message };
  if (!data) return { data: null, error: "Reservation not found." };

  const mapped = mapPublicRow(data);
  if (!mapped) {
    return { data: null, error: "This reservation cannot be managed online." };
  }
  return { data: mapped, error: null };
}

export async function updateReservationByManageToken(input: {
  token: string;
  date: string;
  time: string;
  guestCount: number;
  notes?: string;
}): Promise<{ data: GuestReservationPublic | null; error: string | null; previous?: ReservationNotificationSnapshot }> {
  const { data: existing, error: fetchError } = await fetchReservationByManageToken(input.token);
  if (fetchError || !existing) return { data: null, error: fetchError ?? "Not found" };

  if (!isGuestManageableStatus(existing.status)) {
    return {
      data: null,
      error: "This reservation can no longer be changed.",
    };
  }

  const settings = await fetchReservationGuestSettings();
  const capacity = await validateSlotCapacity({
    settings,
    date: input.date,
    time: input.time,
    guestCount: input.guestCount,
    excludeReservationId: existing.id,
    grill: resolveGrill({ partySize: input.guestCount, reservedAt: existing.reservedAt, status: existing.status, notes: input.notes ?? existing.notes }),
  });
  if (!capacity.ok) return { data: null, error: capacity.error };

  const reservedAt = venueWallTimeToUtc(input.date, input.time);
  const admin = createSupabaseAdmin();
  const nowIso = new Date().toISOString();
  // A guest change must be re-confirmed by staff before any email goes out.
  const detailsChanged =
    capacity.guestCount !== existing.partySize ||
    reservedAt.getTime() !== new Date(existing.reservedAt).getTime() ||
    (input.notes?.trim() || null) !== (existing.notes?.trim() || null);
  const nextStatus = detailsChanged ? "pending" : existing.status === "late" ? "confirmed" : existing.status;
  let { data, error } = await admin
    .from("reservations")
    .update({
      party_size: capacity.guestCount,
      reserved_at: reservedAt.toISOString(),
      notes: input.notes?.trim() || null,
      status: nextStatus,
      updated_at: nowIso,
      guest_changed_at: nowIso,
    })
    .eq("id", existing.id)
    .eq("updated_at", existing.updatedAt ?? "")
    .in("status", MANAGEABLE_STATUSES)
    .select(
      "id, booking_code, manage_token, guest_name, guest_email, guest_phone, party_size, reserved_at, status, notes, event_type, updated_at",
    )
    .single();

  if (error && /guest_changed_at/i.test(error.message)) {
    const legacy = await admin
      .from("reservations")
      .update({
        party_size: capacity.guestCount,
        reserved_at: reservedAt.toISOString(),
        notes: input.notes?.trim() || null,
        status: nextStatus,
        updated_at: nowIso,
      })
      .eq("id", existing.id)
      .eq("updated_at", existing.updatedAt ?? "")
      .in("status", MANAGEABLE_STATUSES)
      .select(
        "id, booking_code, manage_token, guest_name, guest_email, guest_phone, party_size, reserved_at, status, notes, event_type, updated_at",
      )
      .single();
    data = legacy.data;
    error = legacy.error;
  }

  if (error || !data) {
    return { data: null, error: error?.code === "PGRST116" ? "This reservation changed. Reload it before trying again." : error?.message ?? "Failed to update reservation." };
  }

  return { data: mapPublicRow(data), error: null, previous: { partySize: existing.partySize, reservedAt: existing.reservedAt, notes: existing.notes,
    guestName: existing.guestName, guestPhone: existing.guestPhone, guestEmail: existing.guestEmail, eventType: existing.eventType } };
}

export async function cancelReservationByManageToken(
  token: string, options: { cancellationReason?: unknown; cancellationNote?: unknown },
): Promise<{ data: GuestReservationPublic | null; error: string | null }> {
  const reason = validateGuestCancellation(options.cancellationReason, options.cancellationNote);
  if ("error" in reason) return { data: null, error: reason.error };
  const { data: existing, error: fetchError } = await fetchReservationByManageToken(token);
  if (fetchError || !existing) return { data: null, error: fetchError ?? "Not found" };

  if (!isGuestManageableStatus(existing.status)) {
    return {
      data: null,
      error: "This reservation can no longer be cancelled online.",
    };
  }

  const admin = createSupabaseAdmin();
  const now = new Date().toISOString();
  let { data, error } = await admin
    .from("reservations")
    .update({
      status: "cancelled",
      updated_at: now,
      guest_changed_at: now,
      cancelled_at: now,
      cancelled_by: "guest",
      cancellation_reason: reason.reason,
      cancellation_note: reason.note || null,
    })
    .eq("id", existing.id)
    .eq("updated_at", existing.updatedAt ?? "")
    .in("status", MANAGEABLE_STATUSES)
    .select(
      "id, booking_code, manage_token, guest_name, guest_email, guest_phone, party_size, reserved_at, status, notes, event_type, updated_at",
    )
    .single();

  if (error && /guest_changed_at/i.test(error.message)) {
    const legacy = await admin
      .from("reservations")
      .update({
        status: "cancelled",
        updated_at: now,
        cancelled_at: now,
        cancelled_by: "guest",
        cancellation_reason: reason.reason,
        cancellation_note: reason.note || null,
      })
      .eq("id", existing.id)
      .eq("updated_at", existing.updatedAt ?? "")
      .in("status", MANAGEABLE_STATUSES)
      .select(
        "id, booking_code, manage_token, guest_name, guest_email, guest_phone, party_size, reserved_at, status, notes, event_type, updated_at",
      )
      .single();
    data = legacy.data;
    error = legacy.error;
  }

  if (error || !data) {
    return { data: null, error: error?.code === "PGRST116" ? "This reservation changed. Reload it before trying again." : error?.message ?? "Failed to cancel reservation." };
  }

  const mapped = mapPublicRow(data);
  return { data: mapped ? { ...mapped, cancellationReason: reason.reason, cancellationNote: reason.note, cancelledBy: "guest" } : null, error: null };
}

export async function confirmReservationServer(reservationId: string): Promise<{
  data: GuestReservationPublic | null;
  error: string | null;
  /** Guest changed an already-confirmed booking: staff re-confirms → "updated" email. */
  reconfirm?: boolean;
}> {
  const codes = await ensureReservationCodes(reservationId);
  if (codes.error) return { data: null, error: codes.error.message };

  const admin = createSupabaseAdmin();
  let { data: existing, error: fetchError } = await admin
    .from("reservations")
    .select("status, confirm_email_status")
    .eq("id", reservationId)
    .single() as { data: { status: string; confirm_email_status?: string | null } | null; error: { message: string } | null };
  if (fetchError && /confirm_email_status/i.test(fetchError.message)) {
    ({ data: existing, error: fetchError } = await admin
      .from("reservations")
      .select("status")
      .eq("id", reservationId)
      .single());
  }

  if (fetchError || !existing) {
    return { data: null, error: fetchError?.message ?? "Reservation not found." };
  }

  if (existing.status !== "pending") {
    return { data: null, error: "Only pending reservations can be confirmed." };
  }

  const { data, error } = await admin
    .from("reservations")
    .update({
      status: "confirmed",
      booking_code: codes.bookingCode,
      manage_token: codes.manageToken,
      updated_at: new Date().toISOString(),
    })
    .eq("id", reservationId)
    .select(
      "id, booking_code, manage_token, guest_name, guest_email, guest_phone, party_size, reserved_at, status, notes, event_type, updated_at",
    )
    .single();

  if (error || !data) {
    return { data: null, error: error?.message ?? "Failed to confirm reservation." };
  }

  return { data: mapPublicRow(data), error: null, reconfirm: existing.confirm_email_status === "sent" };
}

export async function fetchReservationEmailContext(reservationId: string): Promise<{
  data: (GuestReservationPublic & { cancellationReason?: string | null }) | null;
  error: string | null;
}> {
  const codes = await ensureReservationCodes(reservationId);
  if (codes.error) return { data: null, error: codes.error.message };

  const admin = createSupabaseAdmin();
  let { data, error } = await admin
    .from("reservations")
    .select(
      "id, booking_code, manage_token, guest_name, guest_email, guest_phone, party_size, reserved_at, status, notes, event_type, cancellation_reason",
    )
    .eq("id", reservationId)
    .single();

  if (error && /column .* does not exist/i.test(error.message)) {
    const legacy = await admin
      .from("reservations")
      .select(
        "id, booking_code, manage_token, guest_name, guest_email, guest_phone, party_size, reserved_at, status, notes, event_type, updated_at",
      )
      .eq("id", reservationId)
      .single();
    data = legacy.data as typeof data;
    error = legacy.error;
  }

  if (error || !data) {
    return { data: null, error: error?.message ?? "Reservation not found." };
  }

  const mapped = mapPublicRow(data);
  if (!mapped) return { data: null, error: "Reservation not found." };

  return {
    data: {
      ...mapped,
      cancellationReason:
        "cancellation_reason" in data
          ? ((data as { cancellation_reason?: string | null }).cancellation_reason ?? null)
          : null,
    },
    error: null,
  };
}

/** Guest page success popup copy (for API responses if needed). */
export async function fetchReservationGuestTexts() {
  try {
    const admin = createSupabaseAdmin();
    const { data } = await admin
      .from("settings")
      .select("reservation_guest_texts")
      .eq("id", 1)
      .maybeSingle();
    return parseReservationGuestTexts(data?.reservation_guest_texts);
  } catch {
    return parseReservationGuestTexts(null);
  }
}
