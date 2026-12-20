-- Start times staff closed per table ("YYYY-MM-DDTHH:MM", Prague time).
-- Guests cannot book that table at those times; staff reopen them from the floor map.
ALTER TABLE public.tables ADD COLUMN IF NOT EXISTS blocked_slots text[] NOT NULL DEFAULT '{}';
