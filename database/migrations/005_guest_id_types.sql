-- Allow the ID types the app already offers (NIN, residence permit).
-- The original CHECK only allowed 5 values, so picking NIN / Residence Permit
-- would fail at the database even after passing API validation.
ALTER TABLE guests DROP CONSTRAINT IF EXISTS guests_id_type_check;
ALTER TABLE guests
  ADD CONSTRAINT guests_id_type_check
  CHECK (id_type IS NULL OR id_type IN (
    'passport','national_id','nin','drivers_license','voters_card','residence_permit','other'
  ));
