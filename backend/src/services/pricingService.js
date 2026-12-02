// src/services/pricingService.js
//
// Rate + discount maths in one place.
//
// All money is integer kobo.
//   rate plans:  rate_plans.base_rate (per night) belongs to a room type and is
//                chosen at booking time (e.g. "Flexible Rate", "Non-refundable").
//   discounts:   applied to the whole stay, stored on the reservation.

import { supabase } from '../config/supabase.js';
import { AppError } from '../middleware/errorHandler.js';

export const DISCOUNT_TYPES  = ['percent', 'fixed'];
// per_night: comes off every night.  total: one discount off the whole bill.
export const DISCOUNT_SCOPES = ['per_night', 'total'];

/**
 * Discount in kobo for a gross amount.
 *   percent → value is 0-100 (decimals allowed, e.g. 7.5)
 *   fixed   → value is kobo
 * Never exceeds the gross amount, never negative.
 */
export const calcDiscount = (gross, type, value) => {
  const g = Number(gross) || 0;
  const v = Number(value) || 0;
  if (!type || v <= 0 || g <= 0) return 0;
  // Round percentage discounts to whole naira (100 kobo) so cash amounts stay clean
  if (type === 'percent') return Math.min(g, Math.round((g * Math.min(v, 100)) / 100 / 100) * 100);
  if (type === 'fixed')   return Math.min(g, Math.round(v));
  return 0;
};

/**
 * Price a stay: gross → discount → net.
 * `discount` may be { discount_type, discount_value }; for 'fixed' discounts the
 * stored amount is honoured (capped at gross) so edits to dates never inflate it.
 */
/** Short label for a discount, used on folio lines: "10%" / "fixed", plus the reason. */
export const discountLabel = (type, value, reason) =>
  `${type === 'percent' ? `${value}%` : 'fixed'}${reason ? `: ${String(reason).trim()}` : ''}`;

/**
 * Discount for a whole stay, honouring its scope.
 *   per_night + fixed → value is kobo off EACH night (never more than the stay total)
 *   anything else      → value is applied once to the gross (percent is the same either way)
 * Legacy rows with no scope behave as 'total'.
 */
export const stayDiscount = ({ gross, nights, type, value, scope = null }) => {
  if (scope === 'per_night' && type === 'fixed') {
    const g = Number(gross) || 0;
    const v = Math.round(Number(value) || 0);
    const n = Math.max(0, Number(nights) || 0);
    if (g <= 0 || v <= 0 || n <= 0) return 0;
    return Math.min(g, v * n);
  }
  return calcDiscount(gross, type, value);
};

export const priceStay = ({ rate, nights, discount_type = null, discount_value = null, discount_scope = null }) => {
  const n      = Math.max(0, Number(nights) || 0);
  const gross  = (Number(rate) || 0) * n;
  // A per-night discount can't take more than the rate off any single night
  const value  = (discount_scope === 'per_night' && discount_type === 'fixed')
    ? Math.min(Number(rate) || 0, Number(discount_value) || 0) : discount_value;
  const amount = stayDiscount({ gross, nights: n, type: discount_type, value, scope: discount_scope });
  return { gross, discount_amount: amount, net: gross - amount };
};

/**
 * Load + validate a rate plan for a room type. Returns null when no plan given.
 * Throws when the plan doesn't exist, is inactive, or belongs to another room type.
 */
export const resolveRatePlan = async (orgId, roomTypeId, ratePlanId) => {
  if (!ratePlanId) return null;

  const { data: plan, error } = await supabase
    .from('rate_plans')
    .select('id, name, base_rate, room_type_id, is_active, valid_from, valid_to, is_refundable, cancellation_hours, prepayment_required, prepayment_percent')
    .eq('org_id', orgId)
    .eq('id', ratePlanId)
    .single();

  if (error || !plan)  throw new AppError('Rate plan not found.', 404);
  if (!plan.is_active) throw new AppError('This rate plan is no longer available.', 409);
  if (roomTypeId && plan.room_type_id !== roomTypeId)
    throw new AppError('This rate plan does not belong to the selected room type.', 422);

  return plan;
};

/**
 * Get the applicable nightly rate for a room type on a specific date.
 * Priority: active rate_plan matching date + day-of-week > base_rate fallback.
 * (Not used for bookings — a booking uses the plan the guest/staff picked.)
 */
export const getRateForDate = async (roomTypeId, date) => {
  const d         = new Date(date);
  const dayOfWeek = d.getDay();
  const dateStr   = d.toISOString().split('T')[0];

  const { data: plans, error } = await supabase
    .from('rate_plans')
    .select('id, name, base_rate, valid_from, valid_to, days_of_week')
    .eq('room_type_id', roomTypeId)
    .eq('is_active', true);

  if (error) throw new AppError(`Failed to fetch rate plans: ${error.message}`, 500);

  const matching = (plans || []).filter((plan) => {
    const afterFrom  = !plan.valid_from || dateStr >= plan.valid_from;
    const beforeTo   = !plan.valid_to   || dateStr <= plan.valid_to;
    const dayMatches = !plan.days_of_week || plan.days_of_week.includes(dayOfWeek);
    return afterFrom && beforeTo && dayMatches;
  });

  if (matching.length > 0) {
    const best = matching.reduce((a, b) => (a.base_rate > b.base_rate ? a : b));
    return { rate: best.base_rate, source: 'rate_plan', plan_name: best.name };
  }

  const { data: roomType } = await supabase
    .from('room_types').select('base_rate').eq('id', roomTypeId).single();

  return { rate: roomType?.base_rate || 0, source: 'base_rate', plan_name: null };
};

export const getBaseRate = async (roomTypeId) => {
  const { data, error } = await supabase
    .from('room_types').select('base_rate').eq('id', roomTypeId).single();

  if (error || !data) throw new AppError('Room type not found.', 404);
  return data.base_rate;
};