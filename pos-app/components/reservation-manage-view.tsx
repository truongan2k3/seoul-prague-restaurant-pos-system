"use client";

import { ReservationTimePicker } from "@/components/reservation-time-picker";
import { useReservationAvailabilityRefresh } from "@/hooks/use-reservation-availability-refresh";

import { useEffect, useMemo, useRef, useState } from "react";
import { GUEST_RESERVATION_CANCEL_REASONS, validateGuestCancellation } from "@/lib/reservation-cancel-reasons";
import { useSearchParams } from "next/navigation";
import { CalendarClock, Loader2, UtensilsCrossed } from "lucide-react";
import { todayIsoDate } from "@/lib/reservation-slots";
import type { AppSettings, ReservationStatus } from "@/lib/types";
import { LandingImage } from "@/lib/website/landing-image";
import type { WebsiteContent } from "@/lib/website/types";
import { formatInVenueTz, splitVenueWallTime } from "@/lib/venue-timezone";
import { DEFAULT_APP_SETTINGS, fetchAppSettings } from "@/src/lib/settings-actions";
import { useSettings } from "@/contexts/settings-context";

interface ManagedReservation {
  bookingCode: string;
  guestName: string;
  guestEmail: string | null;
  guestPhone: string | null;
  partySize: number;
  reservedAt: string;
  status: ReservationStatus;
  notes: string | null;
  manageUrl: string;
}

const MANAGEABLE: ReservationStatus[] = ["pending", "confirmed", "late"];

function splitReservedAt(iso: string): { date: string; time: string } {
  return splitVenueWallTime(iso);
}

function formatWhen(iso: string): string {
  return formatInVenueTz(iso, "en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function ReservationManageView({ website }: { website?: WebsiteContent }) {
  const { settings: sharedSettings } = useSettings();
  const searchParams = useSearchParams();
  const token = searchParams.get("token")?.trim() ?? "";

  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS);
  const [timeSlots, setTimeSlots] = useState<{ time: string; status: string }[]>([]);
  const availableTimeSlots = useMemo(() => timeSlots.filter((slot) => slot.status !== "full").map((slot) => slot.time), [timeSlots]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [reservation, setReservation] = useState<ManagedReservation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [showCancelReasons, setShowCancelReasons] = useState(false);
  const [cancellationReason, setCancellationReason] = useState("");
  const [cancellationNote, setCancellationNote] = useState("");
  const mutationInFlight = useRef(false);

  const [guestCount, setGuestCount] = useState(2);
  const [date, setDate] = useState(todayIsoDate());
  const [time, setTime] = useState("18:00");
  const [notes, setNotes] = useState("");

  const minDate = useMemo(() => todayIsoDate(), []);
  const canEdit = reservation ? MANAGEABLE.includes(reservation.status) : false;
  const availabilityRefresh = useReservationAvailabilityRefresh(!!token && canEdit && !loading && !saving && !cancelling);

  useEffect(() => {
    void fetchAppSettings().then(({ data }) => setAppSettings(data));
  }, []);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setError("Missing manage link. Open the link from your email.");
      return;
    }

    let cancelled = false;
    setLoading(true);
    void fetch(`/api/reservations/manage?token=${encodeURIComponent(token)}`)
      .then(async (response) => {
        const payload = (await response.json().catch(() => ({}))) as {
          error?: string;
          reservation?: ManagedReservation;
        };
        if (cancelled) return;
        if (!response.ok || !payload.reservation) {
          setError(payload.error || "Reservation not found.");
          setReservation(null);
          return;
        }
        const row = payload.reservation;
        setReservation(row);
        const parts = splitReservedAt(row.reservedAt);
        setDate(parts.date);
        setTime(parts.time);
        setGuestCount(row.partySize);
        setNotes(row.notes ?? "");
        setError(null);
      })
      .catch(() => {
        if (!cancelled) setError("Failed to load reservation.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  useEffect(() => {
    if (!token || !reservation || !MANAGEABLE.includes(reservation.status)) return;
    const controller = new AbortController();
    setSlotsLoading(true);
    const params = new URLSearchParams({ date, partySize: String(guestCount), manageToken: token });
    const timer = window.setTimeout(() => {
      void fetch(`/api/reservations/availability?${params}`, { signal: controller.signal, cache: "no-store" })
        .then(async (response) => {
          const payload = await response.json();
          if (controller.signal.aborted) return;
          if (!response.ok) throw new Error(payload.error || "Could not load availability.");
          setTimeSlots(payload.slots as { time: string; status: string }[]);
        }).catch(() => { if (!controller.signal.aborted) setTimeSlots([]); })
        .finally(() => { if (!controller.signal.aborted) setSlotsLoading(false); });
    }, 200);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [date, guestCount, token, reservation, availabilityRefresh, sharedSettings.reservationCapacityLimitsEnabled, sharedSettings.reservationBufferMinutes, sharedSettings.reservationDurationMinutes, sharedSettings.reservationTimeStep]);

  const guestOptions = useMemo(
    () =>
      Array.from({ length: appSettings.reservationMaxGuestsPerSlot }, (_, index) => index + 1),
    [appSettings.reservationMaxGuestsPerSlot],
  );

  useEffect(() => {
    if (availableTimeSlots.length === 0) return;
    if (!timeSlots.some((slot) => slot.time === time)) {
      setTime(availableTimeSlots[0]);
    }
  }, [availableTimeSlots, timeSlots, time]);

  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!token || !canEdit || mutationInFlight.current) return;
    if (slotsLoading || !availableTimeSlots.includes(time)) { setError("Choose an available time."); return; }
    mutationInFlight.current = true;
    setSaving(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/reservations/manage", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          date,
          time,
          guestCount,
          notes: notes.trim() || undefined,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        reservation?: ManagedReservation;
        emailSent?: boolean;
      };
      if (!response.ok || !payload.reservation) {
        setError(payload.error || "Could not update reservation.");
        return;
      }
      setReservation(payload.reservation);
      setMessage(
        payload.emailSent
          ? "Reservation updated. We sent you an email with the new details."
          : payload.reservation.status === "pending"
            ? "Change request sent. Our staff will review it, and you will receive an email once it is confirmed."
            : "Reservation updated.",
      );
    } catch {
      setError("Could not update reservation.");
    } finally {
      mutationInFlight.current = false;
      setSaving(false);
    }
  };

  const handleCancel = async () => {
    if (!token || !canEdit || mutationInFlight.current) return;
    const reason = validateGuestCancellation(cancellationReason, cancellationNote);
    if ("error" in reason) { setError(reason.error); return; }
    mutationInFlight.current = true;
    setCancelling(true);
    setError(null);
    setMessage(null);
    try {
      const response = await fetch("/api/reservations/manage", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, cancellationReason: reason.reason, cancellationNote: reason.note }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        reservation?: ManagedReservation;
        emailSent?: boolean;
      };
      if (!response.ok || !payload.reservation) {
        setError(payload.error || "Could not cancel reservation.");
        return;
      }
      setReservation(payload.reservation);
      setShowCancelReasons(false);
      setMessage(
        payload.emailSent
          ? "Reservation cancelled. A confirmation email was sent."
          : "Reservation cancelled.",
      );
    } catch {
      setError("Could not cancel reservation.");
    } finally {
      mutationInFlight.current = false;
      setCancelling(false);
    }
  };

  const restaurantName = website?.settings.restaurantName?.trim() || "SEOUL PRAGUE";
  const logoUrl = website?.media.logo?.fileUrl;

  return (
    <div className="mx-auto max-w-xl px-4 pb-16">
        <div className="mb-8 flex items-center gap-3">
          {logoUrl ? (
            <LandingImage
              src={logoUrl}
              alt=""
              width={48}
              height={48}
              sizes="48px"
              quality={80}
              className="h-12 w-12 object-contain"
            />
          ) : (
            <div className="inline-flex bg-[#8B1E2D]/25 p-3 text-[#C9A88B]">
              <UtensilsCrossed className="h-5 w-5" />
            </div>
          )}
          <div>
            <p className="text-xs uppercase tracking-[0.28em] text-[#C9A88B]">{restaurantName}</p>
            <h1 className="landing-serif text-3xl text-white">Manage reservation</h1>
          </div>
        </div>

        {loading ? (
          <div className="flex items-center gap-2 rounded-none border border-white/10 bg-[#121214]/90 px-5 py-8 text-sm text-white/55">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading…
          </div>
        ) : error && !reservation ? (
          <div className="rounded-none border border-[#8B1E2D]/50 bg-[#8B1E2D]/20 px-5 py-6 text-sm text-[#E8D5C4]">
            {error}
          </div>
        ) : reservation ? (
          <div className="space-y-5 rounded-none border border-white/10 bg-[#121214]/95 p-6 shadow-2xl">
            <div className="flex items-start gap-3 rounded-none border border-white/10 bg-[#0B0B0C]/60 px-4 py-3">
              <CalendarClock className="mt-0.5 h-5 w-5 shrink-0 text-[#C9A88B]" />
              <div className="text-sm">
                <p className="font-semibold text-white">
                  {reservation.bookingCode} · {reservation.status.replace("_", " ")}
                </p>
                <p className="mt-1 text-white/70">
                  {reservation.guestName} · {reservation.partySize} guests
                </p>
                <p className="mt-1 text-white/55">{formatWhen(reservation.reservedAt)}</p>
              </div>
            </div>

            {message && (
              <p className="rounded-none bg-emerald-950/50 px-4 py-3 text-sm text-emerald-200">
                {message}
              </p>
            )}
            {error && (
              <p className="rounded-none bg-red-950/60 px-4 py-3 text-sm text-red-300">{error}</p>
            )}

            {canEdit ? (
              <form onSubmit={(event) => void handleSave(event)} className="space-y-4">
                <div className="grid gap-4 sm:grid-cols-3">
                  <label className="block text-sm sm:col-span-1">
                    <span className="font-medium text-white/90">Guests</span>
                    <select
                      value={guestCount}
                      onChange={(event) => setGuestCount(Number(event.target.value))}
                      className="mt-2 w-full rounded-none border border-white/15 bg-[#0B0B0C] px-3 py-3 text-white"
                    >
                      {guestOptions.map((count) => (
                        <option key={count} value={count}>
                          {count}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-sm sm:col-span-1">
                    <span className="font-medium text-white/90">Date</span>
                    <input
                      type="date"
                      value={date}
                      min={minDate}
                      onChange={(event) => setDate(event.target.value)}
                      className="mt-2 w-full rounded-none border border-white/15 bg-[#0B0B0C] px-3 py-3 text-white"
                      required
                    />
                  </label>
                  <div className="block text-sm sm:col-span-1">
                    <span className="font-medium text-white/90">Time</span>
                    <ReservationTimePicker value={time} onChange={setTime} label="Time" options={timeSlots.map((slot) => ({ time: slot.time,
                      label: slot.status === "full" ? "Unavailable" : slot.status === "limited" ? "Limited — available" : "Available", disabled: slot.status === "full" }))} disabled={slotsLoading} dark />
                  </div>
                </div>

                <label className="block text-sm">
                  <span className="font-medium text-white/90">Notes</span>
                  <textarea
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    rows={3}
                    className="mt-2 max-h-[50vh] min-h-[96px] w-full resize-y break-words [field-sizing:content] rounded-none border border-white/15 bg-[#0B0B0C] px-3 py-3 text-white"
                  />
                </label>

                <button
                  type="submit"
                  disabled={saving || cancelling || slotsLoading || !availableTimeSlots.includes(time)}
                  className="w-full rounded-none bg-[#8B1E2D] py-3.5 text-sm font-semibold text-white hover:bg-[#A02435] disabled:opacity-60"
                >
                  {saving ? "Saving…" : "Save changes"}
                </button>

                <button
                  type="button"
                  disabled={cancelling || saving}
                  onClick={() => setShowCancelReasons(true)}
                  className="w-full rounded-none border border-white/15 py-3 text-sm font-semibold text-white/90 hover:bg-white/10 disabled:opacity-60"
                >
                  {cancelling ? "Cancelling…" : "Cancel reservation"}
                </button>
                {showCancelReasons && <section aria-label="Cancellation reason" className="space-y-4 border border-[#8B1E2D]/60 bg-[#8B1E2D]/10 p-4">
                  <h2 className="font-semibold text-white">Why are you cancelling?</h2>
                  <label className="block text-sm text-white/90">Reason<select value={cancellationReason} disabled={cancelling || saving} onChange={event => setCancellationReason(event.target.value)} className="mt-2 w-full border border-white/15 bg-[#0B0B0C] px-3 py-3 text-white"><option value="">Choose a reason</option>{GUEST_RESERVATION_CANCEL_REASONS.map(reason => <option key={reason.id} value={reason.id}>{reason.label}</option>)}</select></label>
                  <label className="block text-sm text-white/90">{cancellationReason === "other" ? "Please tell us why (required)" : "Additional details (optional)"}<textarea value={cancellationNote} maxLength={300} disabled={cancelling || saving} onChange={event => setCancellationNote(event.target.value)} rows={2} className="mt-2 w-full border border-white/15 bg-[#0B0B0C] px-3 py-3 text-white"/></label>
                  <div className="flex gap-3"><button type="button" disabled={cancelling || saving} onClick={() => setShowCancelReasons(false)} className="flex-1 border border-white/15 px-3 py-3 text-sm text-white">Keep reservation</button><button type="button" disabled={cancelling || saving || !cancellationReason || (cancellationReason === "other" && !cancellationNote.trim())} onClick={() => void handleCancel()} className="flex-1 bg-[#8B1E2D] px-3 py-3 text-sm font-semibold text-white disabled:opacity-50">{cancelling ? "Cancelling…" : "Confirm cancellation"}</button></div>
                </section>}
              </form>
            ) : (
              <p className="text-sm text-white/55">
                This reservation can no longer be changed online ({reservation.status}).
                Contact the restaurant if you need help.
              </p>
            )}
          </div>
        ) : null}

        <p className="mt-6 text-center text-xs text-white/45">
          <a href="/reservation" className="text-[#C9A88B] hover:text-[#E8D5C4]">
            ← Book a new table
          </a>
        </p>
    </div>
  );
}
