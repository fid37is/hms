// src/routes/reservationRoutes.js

import { Router }            from 'express';
import { authenticate }      from '../middleware/auth.js';
import { validate }          from '../middleware/validate.js';
import { requirePermission } from '../middleware/rbac.js';
import { PERMISSIONS }       from '../config/constants.js';
import {
  createReservationSchema,
  backdatedReservationSchema,
  ownerUseSchema,
  groupPaymentSchema,
  createGroupSchema,
  updateReservationSchema,
  cancelReservationSchema,
  assignRoomSchema,
  applyDiscountSchema,
  goodwillDiscountSchema,
} from '../validators/reservationValidator.js';
import {
  getAllReservations,
  getReservationById,
  createReservation,
  createBackdatedReservation,
  createOwnerUse,
  getReservationGroup,
  getReservationGroupCandidates,
  createReservationGroup,
  removeReservationFromGroup,
  payReservationGroup,
  updateReservation,
  checkIn,
  checkOut,
  cancelReservation,
  assignRoom,
  applyDiscount,
  applyGoodwillDiscount,
  getTodayArrivals,
  getTodayDepartures,
  extendStay,
  markPaymentReceived,
} from '../controllers/reservationController.js';

const router = Router();

router.use(authenticate);

// GET  /api/v1/reservations
router.get('/',
  requirePermission(PERMISSIONS.RESERVATIONS.READ),
  getAllReservations
);

// GET  /api/v1/reservations/arrivals/today
router.get('/arrivals/today',
  requirePermission(PERMISSIONS.RESERVATIONS.READ),
  getTodayArrivals
);

// GET  /api/v1/reservations/departures/today
router.get('/departures/today',
  requirePermission(PERMISSIONS.RESERVATIONS.READ),
  getTodayDepartures
);

// GET  /api/v1/reservations/:id/group
// The rooms booked together with this one, each room's folio balance, and the combined balance.
router.get('/:id/group',
  requirePermission(PERMISSIONS.RESERVATIONS.READ),
  getReservationGroup
);

// GET  /api/v1/reservations/:id/group-candidates?search=
// Stays that can be grouped with this one (not already in a group), same guest first.
router.get('/:id/group-candidates',
  requirePermission(PERMISSIONS.RESERVATIONS.READ),
  getReservationGroupCandidates
);

// POST /api/v1/reservations/:id/group
// Tie existing stays together under one person in charge (host pays for all / introducer's guests pay their own).
router.post('/:id/group',
  requirePermission(PERMISSIONS.RESERVATIONS.UPDATE),
  validate(createGroupSchema),
  createReservationGroup
);

// DELETE /api/v1/reservations/:id/group
// Take this stay out of its group.
router.delete('/:id/group',
  requirePermission(PERMISSIONS.RESERVATIONS.UPDATE),
  removeReservationFromGroup
);

// POST /api/v1/reservations/:id/group-payment
// One payment for the whole group, shared out across the rooms' folios.
router.post('/:id/group-payment',
  requirePermission(PERMISSIONS.BILLING.PAYMENT),
  validate(groupPaymentSchema),
  payReservationGroup
);

// GET  /api/v1/reservations/:id
router.get('/:id',
  requirePermission(PERMISSIONS.RESERVATIONS.READ),
  getReservationById
);

// POST /api/v1/reservations
router.post('/',
  requirePermission(PERMISSIONS.RESERVATIONS.CREATE),
  validate(createReservationSchema),
  createReservation
);

// POST /api/v1/reservations/backdate
// Record a stay that started (or finished) in the past — for migrating an existing hotel.
router.post('/backdate',
  requirePermission(PERMISSIONS.RESERVATIONS.CREATE),
  validate(backdatedReservationSchema),
  createBackdatedReservation
);

// POST /api/v1/reservations/owner-use
// Owner is not paying for the room: block it out as in use (checked in, zero rate, no billing).
router.post('/owner-use',
  requirePermission(PERMISSIONS.RESERVATIONS.CREATE),
  requirePermission(PERMISSIONS.RESERVATIONS.CHECKIN),
  validate(ownerUseSchema),
  createOwnerUse
);

// PATCH /api/v1/reservations/:id
router.patch('/:id',
  requirePermission(PERMISSIONS.RESERVATIONS.UPDATE),
  validate(updateReservationSchema),
  updateReservation
);

// PATCH /api/v1/reservations/:id/assign-room
router.patch('/:id/assign-room',
  requirePermission(PERMISSIONS.RESERVATIONS.UPDATE),
  validate(assignRoomSchema),
  assignRoom
);

// PATCH /api/v1/reservations/:id/discount
// Apply, change or remove (discount_type: 'none') a discount. Needs billing:discount.
router.patch('/:id/discount',
  requirePermission(PERMISSIONS.BILLING.DISCOUNT),
  validate(applyDiscountSchema),
  applyDiscount
);

// PATCH /api/v1/reservations/:id/goodwill-discount
// One-off discount off the balance due for an in-house guest (e.g. at check-out). Needs billing:discount.
router.patch('/:id/goodwill-discount',
  requirePermission(PERMISSIONS.BILLING.DISCOUNT),
  validate(goodwillDiscountSchema),
  applyGoodwillDiscount
);

// PATCH /api/v1/reservations/:id/check-in
router.patch('/:id/check-in',
  requirePermission(PERMISSIONS.RESERVATIONS.CHECKIN),
  checkIn
);

// PATCH /api/v1/reservations/:id/check-out
router.patch('/:id/check-out',
  requirePermission(PERMISSIONS.RESERVATIONS.CHECKOUT),
  checkOut
);

// PATCH /api/v1/reservations/:id/extend
router.patch('/:id/extend',
  requirePermission(PERMISSIONS.RESERVATIONS.UPDATE),
  extendStay
);

// PATCH /api/v1/reservations/:id/mark-paid
router.patch('/:id/mark-paid',
  requirePermission(PERMISSIONS.RESERVATIONS.UPDATE),
  markPaymentReceived
);

// PATCH /api/v1/reservations/:id/cancel
router.patch('/:id/cancel',
  requirePermission(PERMISSIONS.RESERVATIONS.UPDATE),
  validate(cancelReservationSchema),
  cancelReservation
);

export default router;