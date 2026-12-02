-- 007_open_stays_owner_use_daily_clean.sql
-- 1. Open stays: reservations may have no check-out date.
-- 2. Owner (no-charge) use: new booking source 'owner_use'.
-- 3. Daily cleaning of occupied rooms: housekeeping_tasks.task_date + one daily task per room.
-- Safe to re-run.

-- 1 ─ check-out date becomes optional ------------------------------------------------------
ALTER TABLE reservations ALTER COLUMN check_out_date DROP NOT NULL;

-- Drop whichever CHECK constraints currently reference check_out_date or booking_source
-- (names differ between environments), then re-create them below.
DO $$
DECLARE c RECORD;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'reservations'::regclass
      AND contype  = 'c'
      AND (pg_get_constraintdef(oid) ILIKE '%check_out_date%'
        OR pg_get_constraintdef(oid) ILIKE '%booking_source%')
  LOOP
    EXECUTE format('ALTER TABLE reservations DROP CONSTRAINT %I', c.conname);
  END LOOP;
END $$;

-- NULL = open stay. >= (not >) so an open stay that checks out the day it arrived
-- records that day as its departure; new bookings still need check-out after check-in
-- (enforced by the API validators).
ALTER TABLE reservations
  ADD CONSTRAINT valid_dates CHECK (check_out_date IS NULL OR check_out_date >= check_in_date);

-- 2 ─ booking source: add owner_use ---------------------------------------------------------
ALTER TABLE reservations
  ADD CONSTRAINT reservations_booking_source_check
  CHECK (booking_source IN ('walk_in','phone','online','ota_booking_com','ota_expedia','corporate','referral','owner_use'));

-- 3 ─ daily cleaning ------------------------------------------------------------------------
ALTER TABLE housekeeping_tasks ADD COLUMN IF NOT EXISTS task_date DATE;

-- At most one auto-generated daily task per room per date (manual tasks leave task_date NULL,
-- and NULLs never collide).
CREATE UNIQUE INDEX IF NOT EXISTS uq_hk_tasks_room_task_date
  ON housekeeping_tasks (room_id, task_date);
