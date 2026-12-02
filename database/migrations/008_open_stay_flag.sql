-- 008_open_stay_flag.sql
-- Remembers that a stay started with no check-out date. Such a stay is charged nightly (no
-- up-front total), and any discount on it is agreed per night and shown as its own folio line
-- beside the full-rate charge. Safe to re-run.
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS open_stay BOOLEAN NOT NULL DEFAULT false;
UPDATE reservations SET open_stay = true WHERE check_out_date IS NULL AND open_stay = false;
