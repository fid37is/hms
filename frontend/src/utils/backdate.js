// Helpers for back-dated entries (migrating an existing hotel into the app).

const z = (n) => String(n).padStart(2, '0');

/** Local calendar date (YYYY-MM-DD) — avoids "yesterday" after midnight in Lagos. */
export const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
};

/**
 * How a stay with these dates will be recorded:
 *   'future'    – normal reservation (check-in today or later)
 *   'in_house'  – checked in in the past, still staying (check-out after today)
 *   'completed' – stay already over (check-out today or earlier) → checked-out history
 *   null        – dates incomplete / invalid
 * A blank check-out is an open stay: from a future check-in it is a normal reservation,
 * from a past check-in the guest is in-house now.
 */
export const classifyStay = (checkIn, checkOut) => {
  if (!checkIn) return null;
  if (checkOut && checkOut <= checkIn) return null;
  const today = localToday();
  if (checkIn >= today) return 'future';
  if (!checkOut) return 'in_house';
  return checkOut > today ? 'in_house' : 'completed';
};
