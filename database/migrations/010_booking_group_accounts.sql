-- 010_booking_group_accounts.sql
-- Who is in charge of a booking group, and how the group is billed. Safe to re-run.
--
--   host        One person pays for the whole group (hosting guests). Every stay goes on the host's
--               account and invoice unless a stay is marked "pays separately".
--   introducer  One person brought the guests in, but each guest is on the system under their own
--               name and pays their own bill. A stay can still be moved onto the introducer's
--               account ("pay_separately" = false) when the introducer agrees to pay for it.
--
-- reservations.group_id (migration 009) points at booking_groups.id.
CREATE TABLE IF NOT EXISTS booking_groups (
  id              UUID PRIMARY KEY,
  org_id          UUID NOT NULL,
  kind            TEXT NOT NULL DEFAULT 'host' CHECK (kind IN ('host', 'introducer')),
  payer_guest_id  UUID REFERENCES guests(id) ON DELETE SET NULL,   -- the host / introducer
  created_by      UUID,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_booking_groups_org   ON booking_groups (org_id);
CREATE INDEX IF NOT EXISTS idx_booking_groups_payer ON booking_groups (payer_guest_id) WHERE payer_guest_id IS NOT NULL;

-- The backend uses the service role (bypasses RLS); enabling RLS keeps direct client access closed.
ALTER TABLE booking_groups ENABLE ROW LEVEL SECURITY;

-- Groups created by migration 009 (one guest, several rooms) become "host" groups led by that guest.
INSERT INTO booking_groups (id, org_id, kind, payer_guest_id)
SELECT DISTINCT ON (r.group_id) r.group_id, r.org_id, 'host', r.guest_id
FROM reservations r
WHERE r.group_id IS NOT NULL
ORDER BY r.group_id, r.check_in_date, r.created_at
ON CONFLICT (id) DO NOTHING;
