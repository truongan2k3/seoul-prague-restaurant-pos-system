"use client";

import { useEffect, useState } from "react";
import { TicketPercent, User, Users } from "lucide-react";
import { useApp } from "@/contexts/app-context";
import { fetchTableGuestInfo } from "@/src/lib/reservation-actions";

type GuestInfo = Awaited<ReturnType<typeof fetchTableGuestInfo>>;

/** Guest name, headcount and discount code next to the table title in the order screen. */
export function TableGuestBadge({ tableId, fallbackGuests }: { tableId?: string; fallbackGuests?: number }) {
  const { translate } = useApp();
  const [info, setInfo] = useState<GuestInfo | null>(null);
  useEffect(() => {
    if (!tableId) return;
    let cancelled = false;
    void fetchTableGuestInfo(tableId).then((next) => { if (!cancelled) setInfo(next); }, () => { /* optional */ });
    return () => { cancelled = true; };
  }, [tableId]);
  const guests = info?.partySize ?? fallbackGuests ?? null;
  if (!info?.guestName && !guests && !info?.referralCode) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs font-semibold">
      {info?.guestName && (
        <span className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-md bg-[#C9A88B]/15 px-2 py-0.5 text-[#8a6a4f] dark:text-[#E8D5C4]">
          <User className="h-3.5 w-3.5 shrink-0" aria-hidden /><span className="truncate">{info.guestName}</span>
        </span>
      )}
      {guests ? (
        <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/15 px-2 py-0.5 tabular-nums text-sky-700 dark:text-sky-200">
          <Users className="h-3.5 w-3.5" aria-hidden />{guests} {translate("guestCountUnit")}
        </span>
      ) : null}
      {info?.referralCode && (
        <span title={translate("notificationReferralCode")} className="inline-flex items-center gap-1 rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono tracking-wide text-emerald-700 dark:text-emerald-200">
          <TicketPercent className="h-3.5 w-3.5" aria-hidden />{info.referralCode}
        </span>
      )}
    </div>
  );
}
