-- Guest count asked when staff open a table without a reservation check-in.
-- Saved on the sale (party_size) at checkout and used for the KDS served-guest total.
ALTER TABLE public.tables ADD COLUMN IF NOT EXISTS guest_count integer;
