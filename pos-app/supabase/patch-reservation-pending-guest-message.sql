-- Staff message to the guest written while a reservation is still pending.
-- It is emailed together with the confirmation, then cleared.
ALTER TABLE public.reservations ADD COLUMN IF NOT EXISTS pending_guest_message text;
