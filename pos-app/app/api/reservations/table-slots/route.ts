import { NextResponse } from "next/server";
import { readAuthSession } from "@/src/lib/auth/session";
import { createSupabaseAdmin } from "@/src/lib/supabase-admin";
import { fetchReservationGuestSettings, loadDayCapacityContext } from "@/src/lib/reservation-guest-server";
import { buildTimeSlotsForDate } from "@/lib/reservation-slots";
import { tableSlotKey } from "@/lib/reservation-capacity-engine";
import { buildTableSlotGrid, toggleTableSlotBlock } from "@/lib/table-slot-availability";
import { todayIsoDateInVenue } from "@/lib/venue-timezone";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const SETUP_ERROR = "Run supabase/patch-table-slot-blocks.sql in Supabase to enable closing time slots.";

/** Per-table start-time availability for staff (POS floor map + reception display). */
export async function GET(request: Request) {
  const auth = await readAuthSession();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const date = new URL(request.url).searchParams.get("date") ?? todayIsoDateInVenue();
  if (!DATE_RE.test(date)) return NextResponse.json({ error: "Invalid date." }, { status: 400 });
  try {
    const settings = await fetchReservationGuestSettings();
    const times = buildTimeSlotsForDate(date, settings.reservationOperatingHours, settings.reservationTimeStep);
    const ctx = await loadDayCapacityContext(date, settings);
    const probe = await createSupabaseAdmin().from("tables").select("id, label, blocked_slots");
    const setupRequired = Boolean(probe.error && /blocked_slots/i.test(probe.error.message));
    const idRows = setupRequired
      ? (await createSupabaseAdmin().from("tables").select("id, label")).data ?? []
      : probe.data ?? [];
    const ids = new Map(idRows.map((row) => [String(row.label).trim().toUpperCase(), String(row.id)]));
    const rows = buildTableSlotGrid({ dateIso: date, times, reservations: ctx.reservations,
      occupiedTables: ctx.occupiedTables, durationMinutes: ctx.settings.reservationDurationMinutes });
    return NextResponse.json({
      date, times, setupRequired,
      capacityLimitsEnabled: settings.reservationCapacityLimitsEnabled,
      tables: rows.map((row) => ({ ...row, id: ids.get(row.label.toUpperCase()) ?? null })),
    }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not load time slots." }, { status: 500 });
  }
}

/** Close or reopen one start time for one table. */
export async function POST(request: Request) {
  const auth = await readAuthSession();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null) as { tableId?: unknown; date?: unknown; time?: unknown; blocked?: unknown } | null;
  if (!body || typeof body.tableId !== "string" || typeof body.date !== "string" || !DATE_RE.test(body.date)
    || typeof body.time !== "string" || !TIME_RE.test(body.time) || typeof body.blocked !== "boolean") {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const today = todayIsoDateInVenue();
  if (body.date < today) return NextResponse.json({ error: "This day has passed." }, { status: 400 });
  const db = createSupabaseAdmin();
  const { data, error } = await db.from("tables").select("id, blocked_slots").eq("id", body.tableId).maybeSingle();
  if (error) {
    if (/blocked_slots/i.test(error.message)) return NextResponse.json({ error: SETUP_ERROR, code: "SETUP_REQUIRED" }, { status: 503 });
    return NextResponse.json({ error: error.message }, { status: 400 });
  }
  if (!data) return NextResponse.json({ error: "Table not found." }, { status: 404 });
  const next = toggleTableSlotBlock((data as { blocked_slots?: string[] | null }).blocked_slots,
    tableSlotKey(body.date, body.time), body.blocked, today);
  const update = await db.from("tables").update({ blocked_slots: next }).eq("id", body.tableId);
  if (update.error) return NextResponse.json({ error: update.error.message }, { status: 400 });
  return NextResponse.json({ ok: true, blockedSlots: next });
}
