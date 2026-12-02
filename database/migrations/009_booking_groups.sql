-- 009_booking_groups.sql
-- One guest, more than one room. Rooms booked together share a group_id and, unless
-- pay_separately is set on a room, one bill. Safe to re-run.
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS group_id UUID;
ALTER TABLE reservations ADD COLUMN IF NOT EXISTS pay_separately BOOLEAN NOT NULL DEFAULT false;
CREATE INDEX IF NOT EXISTS idx_reservations_group ON reservations (group_id) WHERE group_id IS NOT NULL;
