-- 011: Every dirty room must have a cleaning task on the Housekeeping page.
-- New check-outs now create the task automatically; this adds one for rooms that were left
-- dirty by earlier check-outs and have no open task (pending, in progress, or awaiting inspection).
-- Safe to run more than once.

INSERT INTO housekeeping_tasks (org_id, room_id, task_type, priority, status, notes)
SELECT r.org_id, r.id, 'checkout_clean', 'normal', 'pending', 'Room is dirty — needs cleaning'
FROM rooms r
WHERE r.status = 'dirty'
  AND COALESCE(r.is_deleted, false) = false
  AND NOT EXISTS (
    SELECT 1 FROM housekeeping_tasks t
    WHERE t.room_id = r.id
      AND t.status IN ('pending', 'in_progress', 'done')
  );
