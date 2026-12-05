// src/validators/reservationValidator.js

import Joi from 'joi';

export const createReservationSchema = Joi.object({
  guest_id:         Joi.string().uuid().required(),
  // Add this room to the booking group of an existing reservation (same guest)
  group_with:       Joi.string().uuid().optional().allow(null, ''),
  // When the stay is for a different guest than group_with's: which kind of group this is
  // ('host' = charged to the host's account, 'introducer' = each guest pays their own bill) and
  // whether this guest pays their own bill (default depends on the group's kind)
  group_kind:       Joi.string().valid('host', 'introducer').optional(),
  pay_separately:   Joi.boolean().optional(),
  room_id:          Joi.string().uuid().optional().allow(null),
  room_type_id:     Joi.string().uuid().optional().allow(null),
  check_in_date:    Joi.date().iso().required(),
  // Optional: leave blank for an open stay (no set check-out; nights are charged daily until the guest leaves)
  check_out_date:   Joi.date().iso().greater(Joi.ref('check_in_date')).optional().allow(null, '').messages({
    'date.greater': 'Check-out date must be after check-in date.',
  }),
  adults:           Joi.number().integer().min(1).default(1),
  children:         Joi.number().integer().min(0).default(0),
  rate_per_night:   Joi.number().integer().min(0).required(),
  deposit_amount:   Joi.number().integer().min(0).default(0),
  rate_plan_id:     Joi.string().uuid().optional().allow(null),
  discount_type:    Joi.string().valid('percent', 'fixed').optional().allow(null, ''),
  discount_value:   Joi.number().min(0).optional().allow(null, ''),
  discount_scope:   Joi.string().valid('per_night', 'total').optional().allow(null, ''),
  discount_reason:  Joi.string().trim().max(300).optional().allow('', null),
  // 'online' is excluded: staff-created reservations can't claim the website channel.
  // The public booking flow sets it itself and does not go through this schema.
  booking_source:   Joi.string()
    .valid('walk_in', 'phone', 'ota_booking_com', 'ota_expedia', 'corporate', 'referral')
    .default('walk_in'),
  special_requests: Joi.string().trim().optional().allow('', null),
  notes:            Joi.string().trim().optional().allow('', null),
});

export const updateReservationSchema = Joi.object({
  room_id:          Joi.string().uuid().optional().allow(null),
  room_type_id:     Joi.string().uuid().optional().allow(null),
  check_in_date:    Joi.date().iso().optional(),
  check_out_date:   Joi.date().iso().optional(),
  adults:           Joi.number().integer().min(1).optional(),
  children:         Joi.number().integer().min(0).optional(),
  rate_per_night:   Joi.number().integer().min(0).optional(),
  deposit_amount:   Joi.number().integer().min(0).optional(),
  booking_source:   Joi.string()
    .valid('walk_in', 'phone', 'online', 'ota_booking_com', 'ota_expedia', 'corporate', 'referral')
    .optional(),
  // Room in a booking group settled on its own instead of with the group bill
  pay_separately:   Joi.boolean().optional(),
  special_requests: Joi.string().trim().optional().allow('', null),
  notes:            Joi.string().trim().optional().allow('', null),
});

export const cancelReservationSchema = Joi.object({
  reason: Joi.string().trim().required().messages({
    'any.required': 'Cancellation reason is required.',
  }),
});

export const assignRoomSchema = Joi.object({
  room_id:         Joi.string().uuid().required(),
  // Room-change extras (used when moving a guest out of a faulty room)
  reason:          Joi.string().trim().optional().allow('', null),
  old_room_status: Joi.string().valid('dirty', 'maintenance', 'out_of_order').optional(),
  keep_rate:       Joi.boolean().default(true),
});

// Apply / change / remove a discount on a reservation (before or during the stay)
export const applyDiscountSchema = Joi.object({
  discount_type:  Joi.string().valid('none', 'percent', 'fixed').required(),
  discount_value: Joi.number().min(0).when('discount_type', { is: 'none', then: Joi.optional(), otherwise: Joi.required() }),
  discount_scope: Joi.string().valid('per_night', 'total').optional().allow(null, ''),
  reason:         Joi.string().trim().max(300).optional().allow('', null),
});

// One-off goodwill discount off the balance due, given to an in-house guest (usually at check-out)
export const goodwillDiscountSchema = Joi.object({
  discount_type:  Joi.string().valid('percent', 'fixed').required(),
  discount_value: Joi.number().min(0).required(),
  reason:         Joi.string().trim().min(1).max(300).required(),
});

// Back-dated entry (migrating an existing hotel): a stay whose check-in is in the past.
// Same fields as a normal reservation, plus what has already been paid.
export const backdatedReservationSchema = createReservationSchema.keys({
  room_id:        Joi.string().uuid().required(),
  paid_amount:    Joi.number().integer().min(0).default(0),          // kobo already received
  payment_method: Joi.string().valid('cash', 'card', 'bank_transfer', 'mobile_money', 'other').default('cash'),
});

// Owner / no-charge use: the room is blocked out as in use from today, nothing is billed.
export const ownerUseSchema = Joi.object({
  guest_id:       Joi.string().uuid().required(),
  room_id:        Joi.string().uuid().required(),
  check_out_date: Joi.date().iso().optional().allow(null, ''),
  adults:         Joi.number().integer().min(1).default(1),
  children:       Joi.number().integer().min(0).default(0),
  notes:          Joi.string().trim().max(500).optional().allow('', null),
});

// Group stays that already exist: the others to join with this one, and how the group is run
export const createGroupSchema = Joi.object({
  kind:           Joi.string().valid('host', 'introducer').default('host'),
  payer_guest_id: Joi.string().uuid().optional().allow(null, ''),
  with:           Joi.array().items(Joi.string().uuid()).min(1).max(50).required(),
});

// One payment for every room in a group (shared out across the rooms' folios)
export const groupPaymentSchema = Joi.object({
  amount: Joi.number().integer().min(1).required(),
  method: Joi.string().valid('cash', 'card', 'bank_transfer', 'mobile_money').required(),
  notes:  Joi.string().trim().optional().allow('', null),
  received_at: Joi.string().pattern(/^\d{4}-\d{2}-\d{2}$/).optional().allow('', null), // date the money was received
});