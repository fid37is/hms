// src/controllers/reservationController.js

import * as reservationService from '../services/reservationService.js';
import { notify }              from '../services/notificationService.js';
import {
  notifyGuestCheckedIn,
  notifyGuestCheckedOut,
  notifyGuestCancelled,
} from '../services/guestNotificationService.js';
import { sendSuccess, sendCreated, sendPaginated, sendForbidden } from '../utils/response.js';

export const getAllReservations = async (req, res, next) => {
  try {
    const { status, guest_id, room_id, date_from, date_to,
            arrivals_today, departures_today, page = 1, limit = 20 } = req.query;
    const { data, total } = await reservationService.getAllReservations(
      req.orgId,
      { status, guest_id, room_id, date_from, date_to, arrivals_today, departures_today },
      Number(page), Number(limit)
    );
    return sendPaginated(res, data, total, page, limit, 'Reservations retrieved.');
  } catch (err) { next(err); }
};

export const getReservationById = async (req, res, next) => {
  try {
    const data = await reservationService.getReservationById(req.orgId, req.params.id);
    return sendSuccess(res, data, 'Reservation retrieved.');
  } catch (err) { next(err); }
};

// Admins / '*' / billing:discount may grant discounts
const canDiscount = (user) =>
  user?.role?.toLowerCase() === 'admin' ||
  (user?.permissions || []).includes('*') ||
  (user?.permissions || []).includes('billing:discount');

export const createReservation = async (req, res, next) => {
  try {
    if (req.body.discount_type && Number(req.body.discount_value) > 0 && !canDiscount(req.user))
      return sendForbidden(res, 'You do not have permission to apply discounts. Required: billing:discount');
    const data = await reservationService.createReservation(req.orgId, req.body, req.user.sub);
    notify(req.app, {
      orgId: req.orgId,
      type:  'reservation',
      title: 'New Reservation',
      body:  `Reservation ${data.reservation_number || data.id?.slice(0,8)} created for ${data.guests?.full_name || 'a guest'}`,
      link:  '/reservations',
    });
    return sendCreated(res, data, 'Reservation created.');
  } catch (err) { next(err); }
};

export const createBackdatedReservation = async (req, res, next) => {
  try {
    if (req.body.discount_type && Number(req.body.discount_value) > 0 && !canDiscount(req.user))
      return sendForbidden(res, 'You do not have permission to apply discounts. Required: billing:discount');
    const data = await reservationService.createBackdatedReservation(req.orgId, req.body, req.user.sub);
    return sendCreated(res, data, data.backdated === 'completed'
      ? 'Past stay recorded.' : 'Back-dated stay recorded and guest checked in.');
  } catch (err) { next(err); }
};

export const createOwnerUse = async (req, res, next) => {
  try {
    const data = await reservationService.createOwnerUse(req.orgId, req.body, req.user.sub);
    notify(req.app, {
      orgId: req.orgId,
      type:  'checkin',
      title: 'Room Marked In Use',
      body:  `Room ${data.room_number || '—'} marked in use (no charge) for ${data.guest_name || 'guest'}`,
      link:  '/reservations',
    });
    return sendCreated(res, data, 'Room marked in use — no charge.');
  } catch (err) { next(err); }
};

export const getReservationGroup = async (req, res, next) => {
  try {
    const data = await reservationService.getGroup(req.orgId, req.params.id);
    return sendSuccess(res, data, 'Booking group retrieved.');
  } catch (err) { next(err); }
};

export const getReservationGroupCandidates = async (req, res, next) => {
  try {
    const data = await reservationService.getGroupCandidates(req.orgId, req.params.id, req.query.search);
    return sendSuccess(res, data, 'Stays that can be grouped retrieved.');
  } catch (err) { next(err); }
};

export const createReservationGroup = async (req, res, next) => {
  try {
    const data = await reservationService.createGroup(req.orgId, req.params.id, req.body, req.user.sub);
    return sendSuccess(res, data, 'Stays grouped.');
  } catch (err) { next(err); }
};

export const removeReservationFromGroup = async (req, res, next) => {
  try {
    const data = await reservationService.removeFromGroup(req.orgId, req.params.id, req.user.sub);
    return sendSuccess(res, data, 'Removed from the group.');
  } catch (err) { next(err); }
};

export const payReservationGroup = async (req, res, next) => {
  try {
    const data = await reservationService.payGroup(req.orgId, req.params.id, req.body, req.user.sub);
    return sendSuccess(res, data, 'Group payment recorded.');
  } catch (err) { next(err); }
};

export const updateReservation = async (req, res, next) => {
  try {
    const data = await reservationService.updateReservation(req.orgId, req.params.id, req.body);
    return sendSuccess(res, data, 'Reservation updated.');
  } catch (err) { next(err); }
};

export const checkIn = async (req, res, next) => {
  try {
    const { payment_mode, paid_amount, payment_method, payment_notes } = req.body;
    const data = await reservationService.checkIn(
      req.orgId, req.params.id, req.user.sub,
      { payment_mode, paid_amount: Number(paid_amount || 0), payment_method, payment_notes }
    );

    // Notify HMS staff
    notify(req.app, {
      orgId: req.orgId,
      type:  'checkin',
      title: 'Guest Checked In',
      body:  `${data.guest_name || 'Guest'} checked into Room ${data.room_number || '—'}`,
      link:  '/reservations',
    });

    // Notify guest via socket
    notifyGuestCheckedIn(req.app, data);

    return sendSuccess(res, data, 'Guest checked in successfully.');
  } catch (err) { next(err); }
};

export const checkOut = async (req, res, next) => {
  try {
    const data = await reservationService.checkOut(req.orgId, req.params.id, req.user.sub);

    // Notify HMS staff
    notify(req.app, {
      orgId: req.orgId,
      type:  'checkout',
      title: 'Guest Checked Out',
      body:  `${data.guest_name || 'Guest'} checked out of Room ${data.room_number || '—'}`,
      link:  '/reservations',
    });

    // Notify guest via socket
    notifyGuestCheckedOut(req.app, data);

    return sendSuccess(res, data, 'Guest checked out successfully.');
  } catch (err) { next(err); }
};

export const applyDiscount = async (req, res, next) => {
  try {
    const { discount_type, discount_value, discount_scope, reason } = req.body;
    const data = await reservationService.applyDiscount(
      req.orgId, req.params.id, { discount_type, discount_value, discount_scope, reason }, req.user.sub
    );
    return sendSuccess(res, data, discount_type === 'none' ? 'Discount removed.' : 'Discount applied.');
  } catch (err) { next(err); }
};

export const applyGoodwillDiscount = async (req, res, next) => {
  try {
    const { discount_type, discount_value, reason } = req.body;
    const data = await reservationService.applyGoodwillDiscount(
      req.orgId, req.params.id, { discount_type, discount_value, reason }, req.user.sub
    );
    return sendSuccess(res, data, 'Goodwill discount applied.');
  } catch (err) { next(err); }
};

export const extendStay = async (req, res, next) => {
  try {
    const { new_check_out_date, paid_amount, payment_method, payment_notes } = req.body;
    const data = await reservationService.extendStay(
      req.orgId, req.params.id,
      { new_check_out_date, paid_amount: Number(paid_amount || 0), payment_method, payment_notes },
      req.user.sub
    );
    return sendSuccess(res, data, 'Stay extended successfully.');
  } catch (err) { next(err); }
};

export const cancelReservation = async (req, res, next) => {
  try {
    const data = await reservationService.cancelReservation(req.orgId, req.params.id, req.body.reason);

    // Notify HMS staff
    notify(req.app, {
      orgId: req.orgId,
      type:  'reservation',
      title: 'Reservation Cancelled',
      body:  `Reservation ${data.reservation_number || data.id?.slice(0,8)} has been cancelled`,
      link:  '/reservations',
    });

    // Notify guest via socket
    notifyGuestCancelled(req.app, data);

    return sendSuccess(res, data, 'Reservation cancelled.');
  } catch (err) { next(err); }
};

export const assignRoom = async (req, res, next) => {
  try {
    const { room_id, reason, old_room_status, keep_rate } = req.body;
    const data = await reservationService.assignRoom(
      req.orgId, req.params.id, room_id, { reason, old_room_status, keep_rate }, req.user?.sub
    );
    return sendSuccess(res, data, 'Room updated.');
  } catch (err) { next(err); }
};

export const getTodayArrivals = async (req, res, next) => {
  try {
    const data = await reservationService.getTodayArrivals(req.orgId);
    return sendSuccess(res, data, 'Today arrivals retrieved.');
  } catch (err) { next(err); }
};

export const getTodayDepartures = async (req, res, next) => {
  try {
    const data = await reservationService.getTodayDepartures(req.orgId);
    return sendSuccess(res, data, 'Today departures retrieved.');
  } catch (err) { next(err); }
};

export const markPaymentReceived = async (req, res, next) => {
  try {
    const { payment_status, payment_ref, received_at } = req.body;
    const data = await reservationService.markPaymentReceived(
      req.orgId, req.params.id, { payment_status, payment_ref, received_at }, req.user?.sub || null
    );
    return sendSuccess(res, data, 'Payment status updated.');
  } catch (err) { next(err); }
};