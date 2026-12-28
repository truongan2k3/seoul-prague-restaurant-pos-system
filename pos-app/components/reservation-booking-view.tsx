"use client";

import { ReservationTimePicker } from "@/components/reservation-time-picker";
import { useReservationAvailabilityRefresh } from "@/hooks/use-reservation-availability-refresh";

import { ReferralCodeField } from "@/components/referral-code-field";

import { useEffect, useId, useMemo, useState, type ReactNode } from "react";
import { Clock, Globe, Mail, MapPin, Phone, UtensilsCrossed } from "lucide-react";
import { Modal } from "@/components/modal";
import {
  formatOperatingHoursSummary,
  todayIsoDate,
} from "@/lib/reservation-slots";
import {
  GUEST_RESERVATION_LANGS,
  pickEventTypeLabel,
  pickLocalizedText,
  type GuestReservationLang,
} from "@/lib/reservation-guest-form";
import {
  GUEST_LANG_SESSION_KEY,
  guestReservationCopy,
  persistGuestReservationLang,
  resolveInitialGuestReservationLang,
} from "@/lib/i18n/guest-reservation";
import type { AppSettings } from "@/lib/types";
import { LandingImage } from "@/lib/website/landing-image";
import type { WebsiteContent } from "@/lib/website/types";
import { openGuestChat } from "@/lib/guest-chat-ui";
import {
  ONLINE_LARGE_PARTY_OPTION,
  ONLINE_SELF_SERVE_MAX_PARTY,
} from "@/lib/reservation-party-limits";
import { DEFAULT_APP_SETTINGS, fetchAppSettings } from "@/src/lib/settings-actions";
import { useSettings } from "@/contexts/settings-context";

type SlotStatus = "available" | "limited" | "full";

type AvailabilitySlot = {
  time: string;
  status: SlotStatus;
};

export type ReservationStaffDraft = {
  guestName:string;email:string;phone:string;guestCount:number;date:string;time:string;
  notes:string;eventType:string;referralCode:string;wantsBbq:"yes"|"no"|null;
};

type StaffBookingOptions = {
  settings:AppSettings;language:GuestReservationLang;submitLabel:string;fields?:ReactNode;
  onSubmit:(draft:ReservationStaffDraft)=>Promise<string|null>;
};

const GUEST_LANG_LABELS: Record<GuestReservationLang, string> = {
  en: "English",
  cs: "Čeština",
  vi: "Tiếng Việt",
  de: "Deutsch",
  ko: "한국어",
};

function RequiredMark({ show }: { show: boolean }) {
  if (!show) return null;
  return <span className="text-[#C9A88B]"> *</span>;
}

function slotStatusLabel(
  status: SlotStatus,
  copy: ReturnType<typeof guestReservationCopy>,
): string {
  if (status === "limited") return copy.slotLimited;
  if (status === "full") return copy.slotFull;
  return copy.slotAvailable;
}

export function ReservationBookingView({
  website,
  embedded = false,
  emailOptional = false,
  onBooked,
  staff,
}: {
  website?: WebsiteContent;
  /** Uses this same guest form with optional contact fields and the existing staff save flow. */
  staff?: StaffBookingOptions;
  /** Form-only layout for Client Screen panel. */
  embedded?: boolean;
  /** Force email optional (overrides admin required-fields for this form). */
  emailOptional?: boolean;
  /** When set (typically embedded), skip success modal and notify parent. */
  onBooked?: (info: { id: string; bookingCode: string }) => void;
}) {
  const isStaff=Boolean(staff);
  const bbqHintId = useId();
  const { settings: sharedSettings } = useSettings();
  const staffSettings=staff?.settings;
  const [appSettings, setAppSettings] = useState<AppSettings>(staffSettings??DEFAULT_APP_SETTINGS);
  const [availabilitySlots, setAvailabilitySlots] = useState<AvailabilitySlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);
  const [availabilityError, setAvailabilityError] = useState(false);
  const [loadedAvailabilityContext, setLoadedAvailabilityContext] = useState("");
  const [availabilityRetry, setAvailabilityRetry] = useState(0);
  const [settingsLoading, setSettingsLoading] = useState(!isStaff);
  const [lang, setLang] = useState<GuestReservationLang>(staff?.language??"en");
  const [guestName, setGuestName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [guestCount, setGuestCount] = useState(2);
  const [date, setDate] = useState(todayIsoDate());
  const [time, setTime] = useState("18:00");
  const [referralCode, setReferralCode] = useState("");
  const [notes, setNotes] = useState("");
  const [eventType, setEventType] = useState("");
  const [wantsBbq, setWantsBbq] = useState<"yes" | "no" | null>(null);
  const availabilityContext = `${date}:${guestCount}:${wantsBbq ?? ""}:${sharedSettings.reservationDurationMinutes}:${sharedSettings.reservationBufferMinutes}:${sharedSettings.reservationTimeStep}:${sharedSettings.reservationCapacityLimitsEnabled}`;
  const availabilityCurrent = !slotsLoading && !availabilityError && loadedAvailabilityContext === availabilityContext;
  const [gdprConsent, setGdprConsent] = useState(false);
  const [gdprError, setGdprError] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showSuccess, setShowSuccess] = useState(false);
  const [successBookingCode, setSuccessBookingCode] = useState<string | null>(null);
  const [successManageUrl, setSuccessManageUrl] = useState<string | null>(null);
  const [holdToken, setHoldToken] = useState<string | null>(null);
  /** Guests review date, time, party size and email once more before sending. */
  const [reviewOpen, setReviewOpen] = useState(false);

  const copy = guestReservationCopy(lang);
  const required = {
    ...appSettings.reservationRequiredFields,
    email: emailOptional ? false : appSettings.reservationRequiredFields.email,
    ...(isStaff?{name:false,email:false,phone:false,guestCount:true,date:true,time:true,notes:false,eventType:false}:{}),
  };
  const eventTypes = appSettings.reservationEventTypes;
  const guestTexts = appSettings.reservationGuestTexts;
  const showEventTypeField = eventTypes.length > 0;
  const venue = appSettings.reservationGuestVenue;
  const mapsQuery = website?.settings.address?.trim() || venue.address;
  const configuredMapsUrl = website?.settings.googleMapsUrl?.trim() ?? "";
  const mapsUrl =
    configuredMapsUrl && configuredMapsUrl !== "https://maps.google.com"
      ? configuredMapsUrl
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapsQuery)}`;
  const phoneHref = `tel:${(website?.settings.phone?.trim() || venue.phone).replace(/[^\d+]/g, "")}`;
  const emailHref = `mailto:${website?.settings.email?.trim() || venue.email}`;

  const minDate = useMemo(() => todayIsoDate(), []);

  useEffect(() => {
    if (isStaff || typeof window === "undefined") return;
    try {
      window.localStorage.removeItem("reservation-guest-lang");
    } catch {
      /* ignore */
    }
    const stored = sessionStorage.getItem(GUEST_LANG_SESSION_KEY);
    const navigatorLangs =
      typeof navigator !== "undefined"
        ? [
            ...(Array.isArray(navigator.languages) ? navigator.languages : []),
            navigator.language,
          ].filter(Boolean)
        : [];
    setLang(resolveInitialGuestReservationLang(stored, navigatorLangs));
  }, [isStaff]);

  useEffect(() => {
    if(!isStaff)persistGuestReservationLang(lang);
  }, [lang,isStaff]);

  useEffect(() => {
    if(staffSettings){setAppSettings(staffSettings);setSettingsLoading(false);return;}
    void fetchAppSettings().then(({ data }) => {
      setAppSettings(data);
      setSettingsLoading(false);
    });
  }, [staffSettings]);

  useEffect(() => {
    if (isStaff) return;
    if (embedded) {
      if (guestCount > appSettings.reservationMaxGuestsPerSlot) {
        setGuestCount(appSettings.reservationMaxGuestsPerSlot);
      }
      return;
    }
    // Online: individual-table capacities or the larger-party contact option.
    if (guestCount !== ONLINE_LARGE_PARTY_OPTION && guestCount > ONLINE_SELF_SERVE_MAX_PARTY) {
      setGuestCount(ONLINE_SELF_SERVE_MAX_PARTY);
    }
  }, [appSettings.reservationMaxGuestsPerSlot, embedded, guestCount,isStaff]);

  const requiresLargePartyContact = !isStaff && !embedded && guestCount === ONLINE_LARGE_PARTY_OPTION;
  const availabilityRefresh = useReservationAvailabilityRefresh(!isStaff && !settingsLoading
    && !requiresLargePartyContact && !!wantsBbq && !!date && !holdToken && !submitting && !showSuccess);

  // Release hold on unmount / abandon.
  useEffect(() => {
    return () => {
      if (!holdToken) return;
      void fetch("/api/reservations/hold", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ holdToken }),
        keepalive: true,
      }).catch(() => undefined);
    };
  }, [holdToken]);

  useEffect(() => {
    if(isStaff){setSlotsLoading(false);return;}
    if (requiresLargePartyContact || !wantsBbq || !date || settingsLoading) {
      setAvailabilitySlots([]);
      setSlotsLoading(false);
      return;
    }

    const controller = new AbortController();
    setSlotsLoading(true);
    setAvailabilityError(false);
    const params = new URLSearchParams({
      date,
      partySize: String(guestCount),
    });
    if (wantsBbq) params.set("grill", wantsBbq);

    const timer = window.setTimeout(() => { void fetch(`/api/reservations/availability?${params.toString()}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        const payload = (await response.json().catch(() => ({}))) as {
          slots?: AvailabilitySlot[];
        };
        if (controller.signal.aborted) return;
        if (!response.ok || !payload.slots) throw new Error("Availability unavailable");
        setAvailabilitySlots(payload.slots);
        setLoadedAvailabilityContext(availabilityContext);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setAvailabilitySlots([]);
        setAvailabilityError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setSlotsLoading(false);
      }); }, 200);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    appSettings.reservationOperatingHours,
    appSettings.reservationTimeStep,
    sharedSettings.reservationCapacityLimitsEnabled,
    sharedSettings.reservationDurationMinutes,
    sharedSettings.reservationBufferMinutes,
    sharedSettings.reservationTimeStep,
    availabilityRetry,
    availabilityRefresh,
    settingsLoading,
    date,
    guestCount,
    wantsBbq,
    requiresLargePartyContact,
    isStaff,
  ]);

  const guestOptions = useMemo(() => {
    if (isStaff) {
      return Array.from({ length: Math.max(50, appSettings.reservationMaxGuestsPerSlot) }, (_, index) => index + 1);
    }
    if (embedded) {
      return Array.from(
        { length: appSettings.reservationMaxGuestsPerSlot },
        (_, index) => index + 1,
      );
    }
    return Array.from({ length: ONLINE_SELF_SERVE_MAX_PARTY }, (_, index) => index + 1);
  }, [appSettings.reservationMaxGuestsPerSlot, embedded,isStaff]);

  /** Keep unavailable slots visible; only available slots can be submitted. */
  const availableTimeSlots = useMemo(
    () => availabilitySlots.filter((row) => row.status !== "full"),
    [availabilitySlots],
  );

  const selectedSlotStatus = useMemo(
    () => availabilityCurrent ? availabilitySlots.find((row) => row.time === time)?.status ?? null : null,
    [availabilitySlots, time, availabilityCurrent],
  );

  useEffect(() => {
    if (isStaff || !availabilityCurrent || availableTimeSlots.length === 0) return;
    if (!availabilitySlots.some((row) => row.time === time)) {
      setTime(availableTimeSlots[0].time);
    }
  }, [availableTimeSlots, availabilitySlots, availabilityCurrent, time,isStaff]);

  const openingHoursSummary = useMemo(
    () => formatOperatingHoursSummary(appSettings.reservationOperatingHours),
    [appSettings.reservationOperatingHours],
  );

  const resetForm = () => {
    setGuestName("");
    setEmail("");
    setPhone("");
    setGuestCount(2);
    setDate(todayIsoDate());
    setTime("18:00");
    setNotes("");
    setEventType("");
    setWantsBbq(null);
    setGdprConsent(false);
    setGdprError(false);
    setHoldToken(null);
  };

  const validateForm = (): string | null => {
    if (!isStaff && !wantsBbq) return copy.errorBbq;
    if (!isStaff && (!availabilityCurrent || selectedSlotStatus === null || selectedSlotStatus === "full")) return availabilityError ? copy.errorAvailability : copy.errorTimeUnavailable;
    if (required.name && !guestName.trim()) return copy.errorName;
    if (required.email && !email.trim()) return copy.errorEmail;
    if (required.phone && !phone.trim()) return copy.errorPhone;
    if ((required.date || required.time) && (!date || !time)) return copy.errorDateTime;
    if (required.eventType && showEventTypeField && !eventType.trim()) return copy.errorEventType;
    if (!isStaff && !gdprConsent) {
      setGdprError(true);
      return copy.errorGdpr;
    }
    return null;
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setGdprError(false);

    if (requiresLargePartyContact) {
      setError(copy.largePartyMessage);
      return;
    }

    const validationError = validateForm();
    if (validationError) {
      setError(validationError);
      return;
    }

    if (!staff) {
      setReviewOpen(true);
      return;
    }
    await submitBooking();
  };

  const submitBooking = async () => {
    setReviewOpen(false);
    setSubmitting(true);
    if(staff){
      try {
        const failure=await staff.onSubmit({guestName:guestName.trim(),email:email.trim(),phone:phone.trim(),guestCount,date,time,notes:notes.trim(),eventType,referralCode:referralCode.trim(),wantsBbq});
        if(failure)setError(failure);
      } catch {setError(copy.errorSubmitRetry);}
      finally {setSubmitting(false);}
      return;
    }
    let activeHold = holdToken;
    try {
      const holdResponse = await fetch("/api/reservations/hold", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date,
          time,
          partySize: guestCount,
          wantsGrill: wantsBbq,
        }),
      });
      const holdPayload = (await holdResponse.json().catch(() => ({}))) as {
        holdToken?: string;
        error?: string;
      };
      if (holdResponse.ok && holdPayload.holdToken) {
        activeHold = holdPayload.holdToken;
        setHoldToken(holdPayload.holdToken);
      }

      const response = await fetch("/api/reservations/book", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          referralCode: referralCode.trim() || undefined,
          guestName: guestName.trim(),
          email: email.trim(),
          phone: phone.trim(),
          guestCount,
          date,
          time,
          notes: (() => {
            const bbqTag =
              wantsBbq === "yes"
                ? "[BBQ: Yes]"
                : wantsBbq === "no"
                  ? "[BBQ: No]"
                  : "";
            const userNotes = notes.trim();
            return [bbqTag, userNotes].filter(Boolean).join(" ") || undefined;
          })(),
          eventType: eventType.trim() || undefined,
          gdprConsent: true,
          lang,
          emailOptional: emailOptional || undefined,
          receptionDesk: embedded || undefined,
          holdToken: activeHold || undefined,
          wantsGrill: wantsBbq,
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as {
        error?: string;
        reservation?: {
          id?: string;
          bookingCode: string;
          manageUrl: string;
          emailSent: boolean;
        };
      };
      if (!response.ok || !payload.reservation) {
        setError(payload.error || copy.errorSubmit);
        return;
      }

      setHoldToken(null);
      resetForm();
      if (onBooked) {
        onBooked({
          id: payload.reservation.id ?? "",
          bookingCode: payload.reservation.bookingCode,
        });
        return;
      }

      setSuccessBookingCode(payload.reservation.bookingCode);
      setSuccessManageUrl(payload.reservation.manageUrl);
      setShowSuccess(true);
    } catch {
      setError(copy.errorSubmitRetry);
    } finally {
      setSubmitting(false);
    }
  };

  // The floating "Chat with us" button must not cover the review / success dialogs.
  useEffect(() => {
    const root = document.documentElement;
    if (reviewOpen || showSuccess) root.dataset.guestDialog = "open";
    else delete root.dataset.guestDialog;
    return () => { delete root.dataset.guestDialog; };
  }, [reviewOpen, showSuccess]);

  const reviewDate = (() => {
    const parsed = new Date(`${date}T12:00:00Z`);
    if (!Number.isFinite(parsed.getTime())) return date;
    const locale = { en: "en-GB", cs: "cs-CZ", vi: "vi-VN", de: "de-DE", ko: "ko-KR" }[lang] ?? "en-GB";
    return new Intl.DateTimeFormat(locale, { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(parsed);
  })();

  const successTitle = pickLocalizedText(guestTexts.successTitle, lang);
  const successBody = pickLocalizedText(guestTexts.successBody, lang);
  const successManageLinkText = pickLocalizedText(guestTexts.successManageLink, lang);
  const emailHint = pickLocalizedText(guestTexts.emailHint, lang);
  const gdprText = pickLocalizedText(guestTexts.gdprConsent, lang);
  const holdPolicyText = pickLocalizedText(guestTexts.holdPolicy, lang);

  const restaurantName = website?.settings.restaurantName?.trim() || venue.restaurantName;
  const displayAddress = website?.settings.address?.trim() || venue.address;
  const displayPhone = website?.settings.phone?.trim() || venue.phone;
  const displayEmail = website?.settings.email?.trim() || venue.email;
  const logoUrl = website?.media.logo?.fileUrl;

  return (
    <div className={embedded ? "w-full" : "mx-auto max-w-6xl px-4 pb-16"}>
      {embedded ? null : (
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs uppercase tracking-[0.3em] text-[#C9A88B]">Reservations</p>
            <h1 className="landing-serif mt-3 text-3xl text-white lg:text-5xl">{copy.makeReservation}</h1>
            <p className="mt-2 max-w-xl text-sm text-white/55">{copy.reserveSubtitle}</p>
          </div>
          <label className="flex items-center gap-2 text-sm text-white/70">
            <Globe className="h-4 w-4 text-[#C9A88B]" />
            <span className="sr-only">{copy.languageLabel}</span>
            <select
              value={lang}
              onChange={(event) => setLang(event.target.value as GuestReservationLang)}
              className="rounded-none border border-white/15 bg-[#0B0B0C] px-3 py-2 text-white outline-none"
            >
              {GUEST_RESERVATION_LANGS.map((code) => (
                <option key={code} value={code}>
                  {GUEST_LANG_LABELS[code]}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      {embedded ? null : (
        <div className="mb-10 grid gap-6 lg:grid-cols-[1.1fr_0.9fr]">
          <div className="space-y-4 text-sm text-white/70">
            <div className="flex items-start gap-3">
              <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#C9A88B]" />
              <div>
                <p className="font-medium text-white">{copy.location}</p>
                <p>{displayAddress}</p>
                <a href={mapsUrl} target="_blank" rel="noreferrer" className="mt-1 inline-block text-[#C9A88B] hover:underline">
                  {copy.getDirections}
                </a>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Phone className="mt-0.5 h-4 w-4 shrink-0 text-[#C9A88B]" />
              <div>
                <p className="font-medium text-white">{copy.contact}</p>
                <a href={phoneHref} className="hover:text-[#C9A88B]">
                  {displayPhone}
                </a>
                <br />
                <a href={emailHref} className="hover:text-[#C9A88B]">
                  {displayEmail}
                </a>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <Clock className="mt-0.5 h-4 w-4 shrink-0 text-[#C9A88B]" />
              <div>
                <p className="font-medium text-white">{copy.openingHours}</p>
                <p className="whitespace-pre-line">{openingHoursSummary}</p>
              </div>
            </div>
          </div>
          {logoUrl ? (
            <div className="relative hidden min-h-[160px] overflow-hidden lg:block">
              <LandingImage src={logoUrl} alt={restaurantName} className="object-contain opacity-80" fill sizes="(max-width: 1024px) 0px, 40vw" />
            </div>
          ) : null}
        </div>
      )}

      <form onSubmit={handleSubmit} className={`space-y-5 border border-white/10 bg-[#111113]/80 p-5 backdrop-blur sm:p-8 ${isStaff?"rounded-2xl [&_input]:rounded-xl [&_select]:rounded-xl [&_textarea]:rounded-xl":"rounded-none"}`}>
        {embedded && !isStaff ? (
          <div className="mb-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-white">
              <UtensilsCrossed className="h-4 w-4 text-[#C9A88B]" />
              <span className="text-sm font-semibold tracking-wide">{copy.makeReservation}</span>
            </div>
            <select
              value={lang}
              onChange={(event) => setLang(event.target.value as GuestReservationLang)}
              className="rounded-none border border-white/15 bg-[#0B0B0C] px-2 py-1 text-xs text-white outline-none"
            >
              {GUEST_RESERVATION_LANGS.map((code) => (
                <option key={code} value={code}>
                  {GUEST_LANG_LABELS[code]}
                </option>
              ))}
            </select>
          </div>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm text-white/80">
            {copy.yourName}
            <RequiredMark show={required.name} />
            <input
              value={guestName}
              onChange={(event) => setGuestName(event.target.value)}
              className="mt-2 w-full rounded-none border border-white/15 bg-[#0B0B0C] px-4 py-3 text-white outline-none ring-[#C9A88B]/0 transition focus:border-[#C9A88B] focus:ring-2 focus:ring-[#C9A88B]/30"
              placeholder={copy.namePlaceholder}
              autoComplete="name"
            />
          </label>
          <label className="block text-sm text-white/80">
            {copy.numberOfGuests}
            <RequiredMark show />
            <select
              value={guestCount}
              onChange={(event) => setGuestCount(Number(event.target.value))}
              className="mt-2 w-full rounded-none border border-white/15 bg-[#0B0B0C] px-4 py-3 text-white outline-none transition focus:border-[#C9A88B] focus:ring-2 focus:ring-[#C9A88B]/30"
            >
              {guestOptions.map((count) => (
                <option key={count} value={count}>
                  {count} {count === 1 ? copy.guestSingular : copy.guestPlural}
                </option>
              ))}
              {!embedded && !isStaff ? (
                <option value={ONLINE_LARGE_PARTY_OPTION}>{copy.largePartyOption}</option>
              ) : null}
            </select>
          </label>
        </div>

        {requiresLargePartyContact ? (
          <div className="space-y-4 rounded-none border border-[#C9A88B]/35 bg-[#C9A88B]/10 px-4 py-5 text-sm text-[#F5EDE4]">
            <p className="landing-serif text-lg text-[#C9A88B]">{copy.largePartyTitle}</p>
            <p className="leading-relaxed text-white/80">{copy.largePartyMessage}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => openGuestChat()}
                className="rounded-none border border-[#C9A88B]/50 bg-[#0B0B0C] px-4 py-2.5 text-sm font-medium text-[#C9A88B] transition hover:border-[#C9A88B] hover:bg-[#141416]"
              >
                {copy.largePartyChatCta}
              </button>
              <a
                href={emailHref}
                className="inline-flex items-center gap-2 rounded-none border border-white/15 bg-[#0B0B0C] px-4 py-2.5 text-sm text-white/80 transition hover:border-white/30"
              >
                <Mail className="h-4 w-4 text-[#C9A88B]" />
                {displayEmail}
              </a>
              <a
                href={phoneHref}
                className="inline-flex items-center gap-2 rounded-none border border-white/15 bg-[#0B0B0C] px-4 py-2.5 text-sm text-white/80 transition hover:border-white/30"
              >
                <Phone className="h-4 w-4 text-[#C9A88B]" />
                {displayPhone}
              </a>
            </div>
          </div>
        ) : null}

        {requiresLargePartyContact ? null : (
        <>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm text-white/80">
            {copy.emailAddress}
            <RequiredMark show={required.email} />
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-2 w-full rounded-none border border-white/15 bg-[#0B0B0C] px-4 py-3 text-white outline-none transition focus:border-[#C9A88B] focus:ring-2 focus:ring-[#C9A88B]/30"
              placeholder={copy.emailPlaceholder}
              autoComplete="email"
            />
            {emailHint && !isStaff ? <p className="mt-1 text-xs text-white/40">{emailHint}</p> : null}
          </label>
          <label className="block text-sm text-white/80">
            {copy.phoneNumber}
            <RequiredMark show={required.phone} />
            <input
              type="tel"
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              className="mt-2 w-full rounded-none border border-white/15 bg-[#0B0B0C] px-4 py-3 text-white outline-none transition focus:border-[#C9A88B] focus:ring-2 focus:ring-[#C9A88B]/30"
              placeholder="+420 123 456 789"
              autoComplete="tel"
            />
          </label>
        </div>

        <fieldset className={`space-y-3 border p-4 transition duration-300 motion-reduce:transition-none ${!isStaff && !wantsBbq
          ? "border-[#D5AD78]/70 bg-gradient-to-br from-[#C9A88B]/15 to-amber-950/15 shadow-[0_0_24px_rgba(201,168,139,0.10)]"
          : "border-white/10 bg-white/[0.02]"}`} aria-describedby={bbqHintId}>
          <legend className="px-2 text-sm font-medium text-white/90">{copy.bbqQuestion}<RequiredMark show={!isStaff} /></legend>
          <p id={bbqHintId} className={`text-xs ${!isStaff && !wantsBbq ? "text-[#E4C6A3]" : "text-white/45"}`}>
            {!isStaff && !wantsBbq ? copy.errorBbq : copy.bbqHint}
          </p>
          <div className="flex flex-wrap gap-2">
            {(
              [
                { value: "yes" as const, label: `🔥 ${copy.bbqYes}` },
                { value: "no" as const, label: copy.bbqNo },
              ] as const
            ).map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={wantsBbq === option.value}
                onClick={() => setWantsBbq(option.value)}
                className={`min-h-11 flex-1 rounded-none border px-4 py-3 text-sm transition motion-reduce:transition-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C9A88B] ${
                  wantsBbq === option.value
                    ? "border-[#C9A88B] bg-[#C9A88B]/15 text-[#C9A88B]"
                    : !isStaff && !wantsBbq ? "border-[#C9A88B]/45 bg-[#0B0B0C] text-[#E4C6A3] hover:border-[#C9A88B] hover:bg-[#C9A88B]/10" : "border-white/15 bg-[#0B0B0C] text-white/70 hover:border-white/30"
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </fieldset>

        {showEventTypeField ? (
          <label className="block text-sm text-white/80">
            {copy.eventType}
            <RequiredMark show={required.eventType} />
            <select
              value={eventType}
              onChange={(event) => setEventType(event.target.value)}
              className="mt-2 w-full rounded-none border border-white/15 bg-[#0B0B0C] px-4 py-3 text-white outline-none transition focus:border-[#C9A88B] focus:ring-2 focus:ring-[#C9A88B]/30"
            >
              <option value="">{copy.selectEventType}</option>
              {eventTypes.map((option) => (
                <option key={option.id} value={option.id}>
                  {pickEventTypeLabel(option, lang)}
                </option>
              ))}
            </select>
          </label>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <label className="block text-sm text-white/80">
            {copy.selectDate}
            <RequiredMark show={required.date} />
            <input
              type="date"
              min={isStaff?undefined:minDate}
              value={date}
              onChange={(event) => setDate(event.target.value)}
              className="mt-2 w-full rounded-none border border-white/15 bg-[#0B0B0C] px-4 py-3 text-white outline-none transition focus:border-[#C9A88B] focus:ring-2 focus:ring-[#C9A88B]/30"
            />
          </label>
          <div className="block text-sm text-white/80">
            {copy.selectTime}
            <RequiredMark show={required.time} />
            <ReservationTimePicker value={time} onChange={setTime} label={copy.selectTime} dark
              disabled={settingsLoading || (!isStaff && !availabilityCurrent)}
              placeholder={!isStaff&&!wantsBbq?copy.errorBbq:availabilityError?copy.errorAvailability:slotsLoading?copy.loadingTimes:copy.noTimesAvailable}
              options={isStaff ? undefined : !availabilityCurrent ? [] : availabilitySlots.map((slot) => ({ time: slot.time, label: slotStatusLabel(slot.status, copy), disabled: slot.status === "full" }))} />
            {!isStaff&&availabilityError&&<p role="alert" className="mt-2 text-xs text-amber-200">{copy.errorAvailability} <button type="button" onClick={()=>setAvailabilityRetry(value=>value+1)} className="min-h-10 underline">{copy.retryAvailability}</button></p>}
            {!isStaff&&availabilityCurrent&&(selectedSlotStatus==="full"||availableTimeSlots.length===0)&&<p role="status" className="mt-2 text-xs text-amber-200">{copy.errorTimeUnavailable}</p>}
            {selectedSlotStatus === "limited" ? (
              <p className="mt-1 text-xs text-amber-300/90">{copy.slotLimited}</p>
            ) : null}
            {!isStaff && availabilityCurrent && (selectedSlotStatus === "available" || selectedSlotStatus === "limited") && (
              <p role="note" className="mt-3 border-l-2 border-[#C9A88B]/50 bg-[#C9A88B]/[0.06] px-3 py-2.5 text-xs leading-relaxed text-white/65">
                {copy.diningCourtesyNote}
              </p>
            )}
          </div>
        </div>


        <ReferralCodeField value={referralCode} onChange={setReferralCode} />

        <label className="block text-sm text-white/80">
          {copy.additionalNotes}
          <textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            rows={3}
            placeholder={copy.notesPlaceholder}
            className="mt-2 max-h-[50vh] min-h-[96px] w-full resize-y break-words [field-sizing:content] rounded-none border border-white/15 bg-[#0B0B0C] px-4 py-3 text-white outline-none transition focus:border-[#C9A88B] focus:ring-2 focus:ring-[#C9A88B]/30"
          />
        </label>

        {staff?.fields}
        {!isStaff && holdPolicyText ? (
          <p className="flex items-start gap-3 rounded-none border border-[#C9A88B]/35 bg-[#C9A88B]/10 px-3 py-3 text-sm leading-relaxed text-[#E8D5C4]">
            <span aria-hidden className="mt-0.5">⏱</span>
            <span>{holdPolicyText}</span>
          </p>
        ) : null}
        {!isStaff&&<label
          className={`flex cursor-pointer items-start gap-3 rounded-none border px-3 py-3 text-sm ${
            gdprError ? "border-red-500/60 bg-red-950/20 text-red-200" : "border-white/10 text-white/70"
          }`}
        >
          <input
            type="checkbox"
            checked={gdprConsent}
            onChange={(event) => {
              setGdprConsent(event.target.checked);
              if (event.target.checked) setGdprError(false);
            }}
            className="mt-1"
          />
          <span>{gdprText || copy.gdprRequired}</span>
        </label>}

        {error ? (
          <p className="rounded-none border border-red-500/40 bg-red-950/30 px-3 py-2 text-sm text-red-200">
            {error}
          </p>
        ) : null}

        <button
          type="submit"
          disabled={submitting || (!isStaff && (!availabilityCurrent || selectedSlotStatus === null || selectedSlotStatus === "full"))}
          className="w-full rounded-none bg-[#8B1E2D] py-4 text-base font-semibold text-white transition hover:bg-[#A02435] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? copy.submitting : staff?.submitLabel??copy.submitReservation}
        </button>
        </>
        )}
      </form>

      <Modal open={reviewOpen} onClose={() => setReviewOpen(false)} title={copy.reviewTitle}>
        <div className="space-y-4 text-sm text-gray-700 dark:text-gray-200">
          <p className="text-xs leading-relaxed text-gray-500 dark:text-gray-400">{copy.reviewHint}</p>
          <dl className="divide-y divide-stone-200 rounded-md border border-stone-200 dark:divide-stone-700 dark:border-stone-700">
            {[
              { label: copy.selectDate, value: reviewDate, strong: true },
              { label: copy.selectTime, value: time, strong: true },
              { label: copy.numberOfGuests, value: `${guestCount} ${guestCount === 1 ? copy.guestSingular : copy.guestPlural}`, strong: true },
              { label: copy.emailAddress, value: email.trim() || "—", strong: true },
              { label: copy.yourName, value: guestName.trim() || "—" },
              { label: copy.phoneNumber, value: phone.trim() || "—" },
              ...(wantsBbq ? [{ label: copy.bbqQuestion, value: wantsBbq === "yes" ? copy.bbqYes : copy.bbqNo }] : []),
              ...(eventType.trim() ? [{ label: copy.eventType, value: (() => { const option = eventTypes.find((row) => row.id === eventType); return option ? pickEventTypeLabel(option, lang) : eventType; })() }] : []),
              ...(notes.trim() ? [{ label: copy.additionalNotes, value: notes.trim() }] : []),
            ].map((row) => (
              <div key={row.label} className="grid grid-cols-[minmax(0,0.9fr)_minmax(0,1.4fr)] gap-3 px-3 py-2.5">
                <dt className="text-xs text-gray-500 dark:text-gray-400">{row.label}</dt>
                <dd className={`whitespace-pre-wrap break-words ${row.strong ? "font-semibold text-gray-900 dark:text-white" : ""}`}>{row.value}</dd>
              </div>
            ))}
          </dl>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setReviewOpen(false)} className="rounded-none border border-stone-300 py-3 text-sm font-semibold text-gray-800 dark:border-stone-600 dark:text-gray-100">
              {copy.reviewEdit}
            </button>
            <button type="button" disabled={submitting} onClick={() => void submitBooking()} className="rounded-none bg-[#8B1E2D] py-3 text-sm font-semibold text-white transition hover:bg-[#A02435] disabled:opacity-60">
              {submitting ? copy.submitting : copy.reviewConfirm}
            </button>
          </div>
        </div>
      </Modal>

      <Modal open={showSuccess} onClose={() => setShowSuccess(false)} title={successTitle || copy.makeReservation}>
        <div className="space-y-3 text-sm text-gray-700 dark:text-gray-200">
          <p>{successBody}</p>
          {successBookingCode ? (
            <p className="font-semibold">
              {copy.bookingCode}: {successBookingCode}
            </p>
          ) : null}
          <div className="flex items-start gap-2.5 rounded-md border border-stone-200 bg-stone-50 px-3 py-2.5 text-xs leading-relaxed text-gray-700 dark:border-stone-700 dark:bg-stone-900/60 dark:text-gray-200">
            <Mail className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#8B1E2D] dark:text-[#C9A88B]" />
            <span>{copy.emailAfterConfirmNote}</span>
          </div>
          <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-100">
            {copy.spamFolderReminder}
          </p>
          {successManageUrl ? (
            <a
              href={successManageUrl}
              className="inline-flex text-[#8B1E2D] underline dark:text-[#C9A88B]"
            >
              {successManageLinkText || copy.manageReservation}
            </a>
          ) : null}
          <button
            type="button"
            onClick={() => setShowSuccess(false)}
            className="w-full rounded-none bg-gray-900 py-3 text-sm font-semibold text-white dark:bg-gray-100 dark:text-gray-900"
          >
            {copy.close}
          </button>
        </div>
      </Modal>
    </div>
  );
}
