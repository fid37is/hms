// Rate-plan + discount helpers shared by every booking form.
// Money is integer kobo everywhere (₦1 = 100 kobo), matching the backend.

/** Discount in kobo. Mirrors backend calcDiscount (percent rounds to whole naira). */
export const calcDiscount = (gross, type, value) => {
  const g = Number(gross) || 0;
  const v = Number(value) || 0;
  if (!type || v <= 0 || g <= 0) return 0;
  if (type === 'percent') return Math.min(g, Math.round((g * Math.min(v, 100)) / 100 / 100) * 100);
  if (type === 'fixed')   return Math.min(g, Math.round(v));
  return 0;
};

/** Empty discount form state. `value` is % for percent, ₦ (not kobo) for fixed. */
export const NO_DISCOUNT = { type: '', value: '', reason: '' };

/** Kobo value the API expects, from the form's display value. */
export const discountValueKobo = (d) =>
  d.type === 'fixed' ? Math.round((Number(d.value) || 0) * 100) : Number(d.value) || 0;

/** Discount (kobo) for a gross amount, from form state. */
export const discountFromForm = (gross, d) =>
  calcDiscount(gross, d?.type, discountValueKobo(d || NO_DISCOUNT));

/** Fields to spread into a create-reservation payload (empty when no discount). */
export const discountPayload = (d) =>
  d?.type && Number(d.value) > 0
    ? { discount_type: d.type, discount_value: discountValueKobo(d), discount_reason: (d.reason || '').trim() }
    : {};

/** Rebuild form state from a stored reservation. */
export const discountFormFromReservation = (res) =>
  res?.discount_type && res.discount_amount > 0
    ? {
        type:   res.discount_type,
        value:  String(res.discount_type === 'fixed' ? (res.discount_value || 0) / 100 : res.discount_value ?? ''),
        reason: res.discount_reason || '',
      }
    : { ...NO_DISCOUNT };

/** Nightly rate actually booked: the chosen rate plan, else the room type's base rate. */
export const effectiveRate = (room, plan) =>
  plan?.rate_per_night ?? plan?.base_rate ?? room?.room_types?.base_rate ?? 0;

/** Human summary of a rate plan's terms. */
export const planTerms = (plan) => {
  if (!plan) return 'Standard rate';
  const cancel = plan.is_refundable === false
    ? 'Non-refundable'
    : plan.cancellation_hours > 0
      ? `Free cancellation up to ${plan.cancellation_hours}h before`
      : 'Refundable';
  const pay = plan.prepayment_required
    ? `pay ${plan.prepayment_percent ?? 100}% upfront`
    : 'pay at property';
  return `${cancel} · ${pay}`;
};
