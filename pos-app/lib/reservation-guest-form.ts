export type GuestReservationLang = "en" | "cs" | "vi" | "de" | "ko";

export const GUEST_RESERVATION_LANGS: GuestReservationLang[] = ["en", "cs", "vi", "de", "ko"];

export type ReservationFormFieldKey =
  | "name"
  | "email"
  | "phone"
  | "guestCount"
  | "date"
  | "time"
  | "notes"
  | "eventType";

export type ReservationRequiredFields = Record<ReservationFormFieldKey, boolean>;

export type LocalizedGuestText = Record<GuestReservationLang, string>;

export type ReservationEventTypeOption = {
  id: string;
  labels: LocalizedGuestText;
};

export type ReservationGuestTexts = {
  emailHint: LocalizedGuestText;
  successTitle: LocalizedGuestText;
  successBody: LocalizedGuestText;
  successEmailSent: LocalizedGuestText;
  successManageLink: LocalizedGuestText;
  /** Shown above the GDPR consent and in guest emails. */
  holdPolicy: LocalizedGuestText;
  gdprConsent: LocalizedGuestText;
  /** Optional message added to every confirmation email when enabled. */
  confirmEmail: ReservationConfirmEmailMessage;
};

export type ReservationConfirmEmailMessage = { enabled: boolean; message: string };

export const DEFAULT_RESERVATION_CONFIRM_EMAIL: ReservationConfirmEmailMessage = { enabled: false, message: "" };

export function parseReservationConfirmEmail(value: unknown): ReservationConfirmEmailMessage {
  if (!value || typeof value !== "object") return { ...DEFAULT_RESERVATION_CONFIRM_EMAIL };
  const row = value as Record<string, unknown>;
  return {
    enabled: row.enabled === true,
    message: typeof row.message === "string" ? row.message.slice(0, 1000) : "",
  };
}

export type ReservationGuestFormConfig = {
  requiredFields: ReservationRequiredFields;
  eventTypes: ReservationEventTypeOption[];
  texts: ReservationGuestTexts;
  venue: ReservationGuestVenue;
};

export type ReservationGuestVenue = {
  restaurantName: string;
  address: string;
  phone: string;
  email: string;
};

export const DEFAULT_RESERVATION_GUEST_VENUE: ReservationGuestVenue = {
  restaurantName: "SEOUL PRAGUE Korean BBQ",
  address: "Václavské nám. 819/43, 110 00 Praha",
  phone: "+420 123 456 789",
  email: "info@seoulprague.cz",
};

export const RESERVATION_FORM_FIELD_KEYS: ReservationFormFieldKey[] = [
  "name",
  "email",
  "phone",
  "guestCount",
  "date",
  "time",
  "notes",
  "eventType",
];

function emptyLocalizedText(): LocalizedGuestText {
  return { en: "", cs: "", vi: "", de: "", ko: "" };
}

function parseLocalizedText(value: unknown, fallback: LocalizedGuestText): LocalizedGuestText {
  if (!value || typeof value !== "object") return { ...fallback };
  const row = value as Record<string, unknown>;
  const next = { ...fallback };
  for (const lang of GUEST_RESERVATION_LANGS) {
    const text = row[lang];
    if (typeof text === "string") next[lang] = text;
  }
  return next;
}

export const DEFAULT_RESERVATION_REQUIRED_FIELDS: ReservationRequiredFields = {
  name: true,
  email: true,
  phone: true,
  guestCount: true,
  date: true,
  time: true,
  notes: false,
  eventType: false,
};

export const DEFAULT_RESERVATION_EVENT_TYPES: ReservationEventTypeOption[] = [
  {
    id: "casual",
    labels: {
      en: "Casual dining",
      cs: "Neformální večeře",
      vi: "Ăn uống thông thường",
      de: "Lockeres Essen",
      ko: "일반 식사",
    },
  },
  {
    id: "birthday",
    labels: {
      en: "Birthday",
      cs: "Narozeniny",
      vi: "Sinh nhật",
      de: "Geburtstag",
      ko: "생일",
    },
  },
  {
    id: "anniversary",
    labels: {
      en: "Anniversary",
      cs: "Výročí",
      vi: "Kỷ niệm",
      de: "Jubiläum",
      ko: "기념일",
    },
  },
  {
    id: "meeting",
    labels: {
      en: "Meeting",
      cs: "Schůzka",
      vi: "Họp mặt",
      de: "Meeting",
      ko: "모임",
    },
  },
];

export const DEFAULT_RESERVATION_GUEST_TEXTS: ReservationGuestTexts = {
  emailHint: {
    en: "Enter your email so we can send a confirmation.",
    cs: "Zadejte e-mail, abychom vám mohli poslat potvrzení.",
    vi: "Nhập email để chúng tôi gửi mail xác nhận.",
    de: "Geben Sie Ihre E-Mail ein, damit wir eine Bestätigung senden können.",
    ko: "확인 메일을 받으실 이메일을 입력해 주세요.",
  },
  successTitle: {
    en: "Reservation Received",
    cs: "Rezervace přijata",
    vi: "Đã nhận đặt bàn",
    de: "Reservierung erhalten",
    ko: "예약 접수 완료",
  },
  successBody: {
    en: "Thank you! Your reservation request has been submitted. Our team will confirm your booking shortly.",
    cs: "Děkujeme! Vaše rezervace byla odeslána. Náš tým ji brzy potvrdí.",
    vi: "Cảm ơn bạn! Yêu cầu đặt bàn đã được gửi. Nhân viên sẽ xác nhận sớm.",
    de: "Vielen Dank! Ihre Reservierungsanfrage wurde übermittelt. Unser Team bestätigt Ihre Buchung in Kürze.",
    ko: "감사합니다! 예약 요청이 접수되었습니다. 곧 예약을 확인해 드리겠습니다.",
  },
  successEmailSent: {
    en: "Our staff will confirm your reservation as soon as possible. Once confirmed, you will receive a confirmation email (please also check your Spam / Junk folder).",
    cs: "Náš personál vaši rezervaci potvrdí co nejdříve. Jakmile bude potvrzena, obdržíte potvrzovací e-mail (zkontrolujte prosím i složku Spam / Nevyžádaná).",
    vi: "Nhân viên sẽ xác nhận đặt bàn của bạn sớm nhất có thể. Khi đó bạn sẽ nhận được email xác nhận đã đặt bàn (vui lòng kiểm tra thêm thư mục Spam / Thư rác).",
    de: "Unser Team wird Ihre Reservierung so schnell wie möglich bestätigen. Sobald sie bestätigt ist, erhalten Sie eine Bestätigungs-E-Mail (bitte prüfen Sie auch Ihren Spam- / Junk-Ordner).",
    ko: "직원이 가능한 한 빨리 예약을 확인해 드립니다. 예약이 확정되면 확인 메일이 발송됩니다 (스팸/정크 메일함도 확인해 주세요).",
  },
  successManageLink: {
    en: "Save this link to manage your booking:",
    cs: "Uložte si tento odkaz pro správu rezervace:",
    vi: "Lưu liên kết này để quản lý đặt bàn:",
    de: "Speichern Sie diesen Link zur Verwaltung Ihrer Buchung:",
    ko: "예약 관리를 위해 이 링크를 저장해 주세요:",
  },
  holdPolicy: {
    en: "Your table will be held for a maximum of 10 minutes. If your plans change, please let the restaurant know through any of our contact channels, or update your reservation using the link in the email we send you.",
    cs: "Stůl vám podržíme maximálně 10 minut. Pokud se vaše plány změní, dejte prosím restauraci vědět přes některý z našich kontaktů, nebo upravte rezervaci pomocí odkazu v e-mailu, který vám zašleme.",
    vi: "Bàn của bạn sẽ được giữ tối đa 10 phút. Trong trường hợp bạn thay đổi kế hoạch, vui lòng chủ động thông báo cho nhà hàng qua các kênh liên hệ, hoặc cập nhật đặt bàn qua đường link trong email được gửi tới bạn.",
    de: "Ihr Tisch wird maximal 10 Minuten für Sie freigehalten. Falls sich Ihre Pläne ändern, informieren Sie das Restaurant bitte über einen unserer Kontaktkanäle oder ändern Sie Ihre Reservierung über den Link in der E-Mail, die wir Ihnen senden.",
    ko: "예약하신 테이블은 최대 10분간 유지됩니다. 일정이 변경되면 연락 채널을 통해 레스토랑에 미리 알려 주시거나, 보내드린 이메일의 링크로 예약을 변경해 주세요.",
  },
  gdprConsent: {
    en: "By submitting this reservation, I agree that the restaurant may process the personal data I provide to prepare and manage my table booking.",
    cs: "Odesláním rezervace souhlasím se zpracováním poskytnutých osobních údajů za účelem přípravy a správy mé rezervace.",
    vi: "Bằng việc gửi đặt bàn, tôi đồng ý cho nhà hàng xử lý dữ liệu cá nhân tôi cung cấp nhằm chuẩn bị và quản lý bàn đặt.",
    de: "Mit dem Absenden stimme ich zu, dass das Restaurant meine personenbezogenen Daten zur Vorbereitung und Verwaltung meiner Reservierung verarbeiten darf.",
    ko: "예약을 제출함으로써, 제공한 개인정보를 예약 준비 및 관리 목적으로 처리하는 것에 동의합니다.",
  },
  confirmEmail: { enabled: false, message: "" },
};

export function parseReservationRequiredFields(value: unknown): ReservationRequiredFields {
  if (!value || typeof value !== "object") {
    return { ...DEFAULT_RESERVATION_REQUIRED_FIELDS };
  }
  const row = value as Record<string, unknown>;
  const next = { ...DEFAULT_RESERVATION_REQUIRED_FIELDS };
  for (const key of RESERVATION_FORM_FIELD_KEYS) {
    if (typeof row[key] === "boolean") next[key] = row[key];
  }
  return next;
}

function parseEventTypeOption(value: unknown, index: number): ReservationEventTypeOption | null {
  if (!value || typeof value !== "object") return null;
  const row = value as Record<string, unknown>;
  const id =
    typeof row.id === "string" && row.id.trim()
      ? row.id.trim()
      : `event-${index + 1}`;
  const fallback = DEFAULT_RESERVATION_EVENT_TYPES.find((item) => item.id === id);
  const labels = parseLocalizedText(
    row.labels,
    fallback?.labels ?? {
      ...emptyLocalizedText(),
      en: id,
    },
  );
  if (
    !labels.en.trim() &&
    !labels.cs.trim() &&
    !labels.vi.trim() &&
    !labels.de.trim() &&
    !labels.ko.trim()
  ) {
    return null;
  }
  return { id, labels };
}

export function parseReservationEventTypes(value: unknown): ReservationEventTypeOption[] {
  if (!Array.isArray(value)) return [...DEFAULT_RESERVATION_EVENT_TYPES];
  const parsed = value
    .map((row, index) => parseEventTypeOption(row, index))
    .filter((row): row is ReservationEventTypeOption => Boolean(row));
  return parsed.length > 0 ? parsed : [...DEFAULT_RESERVATION_EVENT_TYPES];
}

export function parseReservationGuestTexts(value: unknown): ReservationGuestTexts {
  if (!value || typeof value !== "object") {
    return {
      emailHint: { ...DEFAULT_RESERVATION_GUEST_TEXTS.emailHint },
      successTitle: { ...DEFAULT_RESERVATION_GUEST_TEXTS.successTitle },
      successBody: { ...DEFAULT_RESERVATION_GUEST_TEXTS.successBody },
      successEmailSent: { ...DEFAULT_RESERVATION_GUEST_TEXTS.successEmailSent },
      successManageLink: { ...DEFAULT_RESERVATION_GUEST_TEXTS.successManageLink },
      holdPolicy: { ...DEFAULT_RESERVATION_GUEST_TEXTS.holdPolicy },
      gdprConsent: { ...DEFAULT_RESERVATION_GUEST_TEXTS.gdprConsent },
      confirmEmail: { ...DEFAULT_RESERVATION_CONFIRM_EMAIL },
    };
  }
  const row = value as Record<string, unknown>;
  return {
    emailHint: parseLocalizedText(row.emailHint, DEFAULT_RESERVATION_GUEST_TEXTS.emailHint),
    successTitle: parseLocalizedText(row.successTitle, DEFAULT_RESERVATION_GUEST_TEXTS.successTitle),
    successBody: parseLocalizedText(row.successBody, DEFAULT_RESERVATION_GUEST_TEXTS.successBody),
    successEmailSent: parseLocalizedText(
      row.successEmailSent,
      DEFAULT_RESERVATION_GUEST_TEXTS.successEmailSent,
    ),
    successManageLink: parseLocalizedText(
      row.successManageLink,
      DEFAULT_RESERVATION_GUEST_TEXTS.successManageLink,
    ),
    holdPolicy: parseLocalizedText(row.holdPolicy, DEFAULT_RESERVATION_GUEST_TEXTS.holdPolicy),
    gdprConsent: parseLocalizedText(row.gdprConsent, DEFAULT_RESERVATION_GUEST_TEXTS.gdprConsent),
    confirmEmail: parseReservationConfirmEmail(row.confirmEmail),
  };
}

export function parseReservationGuestVenue(value: unknown): ReservationGuestVenue {
  if (!value || typeof value !== "object") {
    return { ...DEFAULT_RESERVATION_GUEST_VENUE };
  }
  const row = value as Record<string, unknown>;
  return {
    restaurantName:
      typeof row.restaurantName === "string" && row.restaurantName.trim()
        ? row.restaurantName.trim()
        : DEFAULT_RESERVATION_GUEST_VENUE.restaurantName,
    address:
      typeof row.address === "string" && row.address.trim()
        ? row.address.trim()
        : DEFAULT_RESERVATION_GUEST_VENUE.address,
    phone:
      typeof row.phone === "string" && row.phone.trim()
        ? row.phone.trim()
        : DEFAULT_RESERVATION_GUEST_VENUE.phone,
    email:
      typeof row.email === "string" && row.email.trim()
        ? row.email.trim()
        : DEFAULT_RESERVATION_GUEST_VENUE.email,
  };
}

export function getGuestFormConfig(settings: {
  reservationRequiredFields: ReservationRequiredFields;
  reservationEventTypes: ReservationEventTypeOption[];
  reservationGuestTexts: ReservationGuestTexts;
  reservationGuestVenue: ReservationGuestVenue;
}): ReservationGuestFormConfig {
  return {
    requiredFields: settings.reservationRequiredFields,
    eventTypes: settings.reservationEventTypes,
    texts: settings.reservationGuestTexts,
    venue: settings.reservationGuestVenue,
  };
}

export function pickLocalizedText(text: LocalizedGuestText, lang: GuestReservationLang): string {
  const preferred = text[lang]?.trim();
  if (preferred) return preferred;
  for (const fallbackLang of GUEST_RESERVATION_LANGS) {
    const fallback = text[fallbackLang]?.trim();
    if (fallback) return fallback;
  }
  return "";
}

export function pickEventTypeLabel(
  option: ReservationEventTypeOption,
  lang: GuestReservationLang,
): string {
  return pickLocalizedText(option.labels, lang) || option.id;
}

/** BBQ preference stored as a prefix tag inside reservation.notes from the guest form. */
export type ReservationBbqPreference = "yes" | "no" | "undecided";

const BBQ_NOTE_TAG_RE = /\[BBQ:\s*(Yes|No|Undecided)\]/i;

export function parseReservationBbqNotes(notes?: string | null): {
  bbq: ReservationBbqPreference | null;
  /** Guest note with the BBQ tag removed. */
  noteText: string;
} {
  const raw = (notes ?? "").trim();
  if (!raw) return { bbq: null, noteText: "" };

  const match = raw.match(BBQ_NOTE_TAG_RE);
  let bbq: ReservationBbqPreference | null = null;
  if (match) {
    const value = match[1].toLowerCase();
    if (value === "yes" || value === "no" || value === "undecided") {
      bbq = value;
    }
  }

  // Collapse spaces left by the tag, but keep the guest's line breaks.
  const noteText = raw.replace(BBQ_NOTE_TAG_RE, "").replace(/[ \t]{2,}/g, " ").trim();
  return { bbq, noteText };
}
