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

type SlotChange = { tableId: string; date: string; time: string; blocked: boolean };

function parseChange(value: unknown): SlotChange | null {
  const row = value as Partial<SlotChange> | null;
  if (!row || typeof row.tableId !== "string" || typeof row.date !== "string" || !DATE_RE.test(row.date)
    || typeof row.time !== "string" || !TIME_RE.test(row.time) || typeof row.blocked !== "boolean") return null;
  return { tableId: row.tableId, date: row.date, time: row.time, blocked: row.blocked };
}

/** Close or reopen start times: one change, or several ({ changes: [...] }) saved at once. */
export async function POST(request: Request) {
  const auth = await readAuthSession();
  if (!auth) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null) as { changes?: unknown } | null;
  const raw = Array.isArray(body?.changes) ? body.changes : [body];
  const changes = raw.map(parseChange);
  if (!changes.length || changes.length > 500 || changes.some((change) => !change)) {
    return NextResponse.json({ error: "Invalid request." }, { status: 400 });
  }
  const today = todayIsoDateInVenue();
  if ((changes as SlotChange[]).some((change) => change.date < today)) {
    return NextResponse.json({ error: "This day has passed." }, { status: 400 });
  }
  const byTable = new Map<string, SlotChange[]>();
  for (const change of changes as SlotChange[]) byTable.set(change.tableId, [...(byTable.get(change.tableId) ?? []), change]);
  const db = createSupabaseAdmin();
  const saved: Record<string, string[]> = {};
  for (const [tableId, tableChanges] of byTable) {
    const { data, error } = await db.from("tables").select("id, blocked_slots").eq("id", tableId).maybeSingle();
    if (error) {
      if (/blocked_slots/i.test(error.message)) return NextResponse.json({ error: SETUP_ERROR, code: "SETUP_REQUIRED" }, { status: 503 });
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (!data) return NextResponse.json({ error: "Table not found." }, { status: 404 });
    let next = (data as { blocked_slots?: string[] | null }).blocked_slots ?? [];
    for (const change of tableChanges) next = toggleTableSlotBlock(next, tableSlotKey(change.date, change.time), change.blocked, today);
    const update = await db.from("tables").update({ blocked_slots: next }).eq("id", tableId);
    if (update.error) return NextResponse.json({ error: update.error.message }, { status: 400 });
    saved[tableId] = next;
  }
  const single = byTable.size === 1 ? Object.values(saved)[0] : undefined;
  return NextResponse.json({ ok: true, saved, ...(single ? { blockedSlots: single } : {}) });
}
