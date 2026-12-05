-- 013: Second level under an inventory item's category (e.g. Food & Beverage > Soft Drinks).
-- Free text, so each hotel names its own; the Stock page filter lists the ones in use.
-- Safe to run more than once.

ALTER TABLE inventory_items ADD COLUMN IF NOT EXISTS subcategory TEXT;
