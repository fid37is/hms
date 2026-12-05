-- 012: One open cleaning task per room, and no user ids in task notes.
-- Safe to run more than once.

-- 1. A room could collect one pending daily clean per day when earlier ones were never started.
--    Keep the oldest open task for the room and mark the newer untouched daily cleans 'skipped'
--    (kept for history, not shown on the board).
UPDATE housekeeping_tasks t
SET status = 'skipped', updated_at = NOW()
WHERE t.status = 'pending'
  AND t.task_type = 'stayover_clean'
  AND EXISTS (
    SELECT 1 FROM housekeeping_tasks o
    WHERE o.room_id = t.room_id
      AND o.id <> t.id
      AND o.status IN ('pending', 'in_progress', 'done')
      AND (o.created_at < t.created_at OR (o.created_at = t.created_at AND o.id < t.id))
  );

-- 2. Completing a task used to save the staff member's user id as the task note. Restore the note.
UPDATE housekeeping_tasks
SET notes = CASE
      WHEN task_type = 'stayover_clean' AND task_date IS NOT NULL THEN 'Daily clean — ' || task_date::text
      ELSE NULL
    END
WHERE notes ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
