"use client";

import { useMemo } from "react";
import { CalendarClock, LayoutGrid, Users, X } from "lucide-react";
import { isDeliveryPlatformTable } from "@/lib/delivery-platform";
import { floorTableByLabel } from "@/lib/reservation-floor-plan";
import { TABLE_CARD_WIDTH, resolveFloorCardOverlaps } from "@/lib/table-layout";
import { inferServiceChannel } from "@/lib/tax-summary";
import type { LanguageCode, ReservationRecord, RestaurantTable } from "@/lib/types";
import { formatInVenueTz } from "@/lib/venue-timezone";

const COPY = {
  en: { title: "Floor map", free: "Free", seated: "Seated", next: "Next", close: "Close", button: "Floor map" },
  cs: { title: "Plánek stolů", free: "Volno", seated: "Obsazeno", next: "Další", close: "Zavřít", button: "Plánek" },
  vi: { title: "Sơ đồ bàn", free: "Trống", seated: "Có khách", next: "Sắp tới", close: "Đóng", button: "Sơ đồ bàn" },
} as const;

export const cfdFloorCopy = (language: LanguageCode) => (language === "cs" || language === "vi" ? COPY[language] : COPY.en);

const CARD_HEIGHT = 128;
const UPCOMING = new Set(["pending", "confirmed", "late"]);

/** Dine-in tables only: takeaway and delivery (Wolt/Bolt) tables are left out. */
export function isCfdFloorTable(table: Pick<RestaurantTable, "label">): boolean {
  return inferServiceChannel(table.label) === "dine_in" && !isDeliveryPlatformTable(table.label);
}

/** Read-only floor plan for the reception display: who sits where, and the next booking per table. */
export function CfdFloorMapView({ tables, reservations, language, onClose }: {
  tables: RestaurantTable[];
  reservations: ReservationRecord[];
  language: LanguageCode;
  onClose: () => void;
}) {
  const copy = cfdFloorCopy(language);
  const locale = language === "cs" ? "cs-CZ" : language === "vi" ? "vi-VN" : "en-GB";
  const dineIn = useMemo(() => tables.filter(isCfdFloorTable), [tables]);
  const floor = useMemo(() => {
    const positions = resolveFloorCardOverlaps(dineIn.map((table) => ({ id: table.id, x: table.posX, y: table.posY })));
    const points = Object.values(positions);
    const left = Math.min(0, ...points.map((point) => point.x));
    const top = Math.min(0, ...points.map((point) => point.y));
    return {
      positions, left, top,
      width: Math.max(560, ...points.map((point) => point.x - left + TABLE_CARD_WIDTH + 24)),
      height: Math.max(220, ...points.map((point) => point.y - top + CARD_HEIGHT + 24)),
    };
  }, [dineIn]);
  const bookingFor = useMemo(() => {
    const map = new Map<string, { seated?: ReservationRecord; next?: ReservationRecord }>();
    const sorted = [...reservations].sort((a, b) => a.reservedAt.getTime() - b.reservedAt.getTime());
    for (const row of sorted) {
      for (const id of [row.tableId, row.secondaryTableId, row.tertiaryTableId]) {
        if (!id) continue;
        const entry = map.get(id) ?? {};
        if (row.status === "checked_in") entry.seated = row;
        else if (UPCOMING.has(row.status) && !entry.next) entry.next = row;
        map.set(id, entry);
      }
    }
    return map;
  }, [reservations]);
  const time = (date: Date) => formatInVenueTz(date, locale, { hour: "2-digit", minute: "2-digit", hour12: false });

  return (
    <div className="cfd-fade-enter absolute inset-0 z-50 flex flex-col bg-[#0B0B0C]">
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
        <h3 className="landing-serif inline-flex items-center gap-2 text-2xl text-[#F5EDE4]"><LayoutGrid className="h-5 w-5 text-[#C9A88B]" />{copy.title}</h3>
        <div className="flex items-center gap-3 text-xs text-white/60">
          <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-emerald-300" />{copy.free}</span>
          <span className="inline-flex items-center gap-1.5"><span className="h-2 w-2 rounded-full bg-amber-300" />{copy.seated}</span>
          <button type="button" onClick={onClose} aria-label={copy.close}
            className="rounded-full border border-white/15 p-2.5 text-white/70 transition hover:bg-white/10 hover:text-white"><X className="h-5 w-5" /></button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3 [color-scheme:dark]">
        <svg viewBox={`0 0 ${floor.width} ${floor.height}`} className="block w-full" style={{ minWidth: Math.max(520, Math.ceil(floor.width * 0.45)) }} role="img" aria-label={copy.title}>
          {dineIn.map((table) => {
            const pos = floor.positions[table.id];
            if (!pos) return null;
            const occupied = table.status !== "empty";
            const booking = bookingFor.get(table.id);
            const capacity = floorTableByLabel(table.label)?.capacity;
            const guests = booking?.seated?.actualPartySize ?? booking?.seated?.partySize ?? table.guestCount ?? null;
            return (
              <foreignObject key={table.id} x={pos.x - floor.left} y={pos.y - floor.top} width={TABLE_CARD_WIDTH} height={CARD_HEIGHT}>
                <div className={`flex h-full w-full flex-col items-center justify-center gap-1 rounded-2xl border px-2 text-center text-white ${
                  occupied ? "border-amber-300/50 bg-amber-300/10" : "border-emerald-300/35 bg-[#19191E]"}`}>
                  <span className="text-3xl font-bold tracking-wide">{table.label}</span>
                  <span className="flex items-center gap-1.5 text-[11px] text-white/70">
                    <span className={`h-1.5 w-1.5 rounded-full ${occupied ? "bg-amber-300" : "bg-emerald-300"}`} />
                    {occupied ? copy.seated : copy.free}
                    {occupied && guests ? <><Users className="ml-1 h-3 w-3" />{guests}</> : capacity ? <><Users className="ml-1 h-3 w-3 opacity-60" />{capacity}</> : null}
                  </span>
                  {occupied && booking?.seated ? <span className="max-w-full truncate text-[11px] text-white/80">{booking.seated.guestName}</span> : null}
                  {booking?.next ? (
                    <span className="inline-flex max-w-full items-center gap-1 truncate rounded-md bg-[#C9A88B]/15 px-1.5 py-0.5 text-[10px] text-[#E8D5C4]">
                      <CalendarClock className="h-3 w-3 shrink-0" />{time(booking.next.reservedAt)} · {booking.next.guestName} · {booking.next.partySize}
                    </span>
                  ) : null}
                </div>
              </foreignObject>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
