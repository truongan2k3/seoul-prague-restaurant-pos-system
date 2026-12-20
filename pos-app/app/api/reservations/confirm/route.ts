import { NextResponse } from "next/server";
import { readAuthSession } from "@/src/lib/auth/session";
import { readStaffSession } from "@/src/lib/auth/staff-session";
import {
  buildManageUrl,
  sendReservationEmail,
} from "@/src/lib/reservation-email";
import {
  confirmReservationServer,
  patchReservationEmailStatus,
  readConfirmEmailMessage,
  readPendingGuestMessage,
  writePendingGuestMessage,
} from "@/src/lib/reservation-guest-server";

export async function POST(request: Request) {
  // Main POS uses staff session; Customer Display (/client) is a station with
  // business login only — accept either so Confirm sync works on both screens.
  const staff = await readStaffSession();
  const business = staff ? null : await readAuthSession();
  if (!staff && !business) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { id?: string };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const id = body.id?.trim();
  if (!id) {
    return NextResponse.json({ error: "Missing reservation id." }, { status: 400 });
  }

  const { data, error, reconfirm } = await confirmReservationServer(id);
  if (error || !data) {
    return NextResponse.json({ error: error ?? "Confirm failed." }, { status: 400 });
  }

  let emailSent = false;
  let emailError: string | null = null;
  const [pendingMessage, settingsMessage] = await Promise.all([readPendingGuestMessage(id), readConfirmEmailMessage()]);
  const staffNote = [settingsMessage, pendingMessage].filter(Boolean).join("\n\n") || undefined;
  if (data.guestEmail) {
    // Re-confirming a guest change → guest gets the "Reservation updated" email.
    const emailResult = await sendReservationEmail(reconfirm ? "updated" : "confirmed", {
      guestName: data.guestName,
      guestEmail: data.guestEmail,
      partySize: data.partySize,
      reservedAt: new Date(data.reservedAt),
      bookingCode: data.bookingCode,
      manageUrl: buildManageUrl(data.manageToken),
      notes: data.notes ?? undefined,
      status: data.status,
      staffNote,
    });
    emailSent = emailResult.sent;
    emailError = emailResult.error ?? null;
    await patchReservationEmailStatus(id, {
      confirmEmailStatus: emailSent ? "sent" : "failed",
    });
  } else {
    await patchReservationEmailStatus(id, { confirmEmailStatus: "skipped_no_email" });
  }

  if (pendingMessage && (emailSent || !data.guestEmail)) {
    await writePendingGuestMessage(id, null);
  }

  // No staff push on confirm — already notified as "New reservation".

  return NextResponse.json({
    ok: true,
    emailSent,
    emailError,
    bookingCode: data.bookingCode,
  });
}
