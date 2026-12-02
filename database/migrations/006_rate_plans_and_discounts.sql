-- 006: record which rate plan a booking used + support discounts on reservations
-- Safe to re-run (IF NOT EXISTS everywhere).
--
-- Money columns are in kobo, like the rest of the schema.
--   rate_per_night = the rate actually booked (rate plan rate, or the room type's base rate)
--   discount_amount = total discount for the stay, in kobo
--   total_amount    = NET payable (rate_per_night * nights - discount_amount)

ALTER TABLE reservations
  ADD COLUMN IF NOT EXISTS rate_plan_id     UUID REFERENCES rate_plans(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rate_plan_name   TEXT,            -- snapshot: plans can be renamed/deactivated later
  ADD COLUMN IF NOT EXISTS discount_type    TEXT,
  ADD COLUMN IF NOT EXISTS discount_value   BIGINT,          -- percent (0-100) or fixed kobo, depending on type
  ADD COLUMN IF NOT EXISTS discount_amount  BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS discount_reason  TEXT,
  ADD COLUMN IF NOT EXISTS discount_by      UUID;

ALTER TABLE reservations DROP CONSTRAINT IF EXISTS reservations_discount_type_check;
ALTER TABLE reservations
  ADD CONSTRAINT reservations_discount_type_check
  CHECK (discount_type IS NULL OR discount_type IN ('percent', 'fixed'));

ALTER TABLE reservations DROP CONSTRAINT IF EXISTS reservations_discount_amount_check;
ALTER TABLE reservations
  ADD CONSTRAINT reservations_discount_amount_check CHECK (discount_amount >= 0);

CREATE INDEX IF NOT EXISTS idx_reservations_rate_plan_id ON reservations(rate_plan_id);
