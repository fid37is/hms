// src/controllers/publicReservationController.js
//
// Handles guest-facing reservation actions from the public website.
// Key difference from staff controller: guest may or may not have an account.
// We create/find a guest record first, then create the reservation.

import { supabase }           from '../config/supabase.js';
import * as reservationService from '../services/reservationService.js';
import { notify }              from '../services/notificationService.js';
import { AppError }           from '../middleware/errorHandler.js';
import { sendCreated, sendSuccess }  from '../utils/response.js';
import * as emailService             from '../services/emailService.js';
import { issueGuestToken }           from '../middleware/guestAuth.js';

// ─── Helper: find or create guest record ─────────────────────────────────────
const resolveGuestId = async (req) => {
  if (req.guest?.sub) return req.guest.sub;

  const { first_name, last_name, email, phone } = req.body.guest || {};
  if (!email) throw new AppError('Guest email is required.', 422);

  const orgId = req.orgId;

  const { data: existing, error: lookupError } = await supabase
    .from('guests')
    .select('id')
    .eq('org_id', orgId)
    .eq('email', email)
    .eq('is_deleted', false)
    .limit(1)
    .maybeSingle();

  if (lookupError) throw new AppError('Failed to process guest details.', 500);
  if (existing) return existing.id;

  const { data: newGuest, error } = await supabase
    .from('guests')
    .insert({
      org_id:         orgId,
      full_name:      `${first_name || ''} ${last_name || ''}`.trim() || email,
      email,
      phone:          phone || null,
      category:       'regular',
      is_web_account: false,
    })
    .select('id')
    .single();

  if (error) {
    console.error('[resolveGuestId] insert error:', error.message, error.details);
    throw new AppError('Failed to process guest details.', 500);
  }

  return newGuest.id;
};

// ─── POST /api/v1/public/reservations/lookup ─────────────────────────────────
// Allows any guest to retrieve their booking by reservation_no + email.
// Returns the reservation and a short-lived booking token for further actions.
export const lookupReservation = async (req, res, next) => {
  try {
    const { reservation_no, email } = req.body;

    if (!reservation_no || !email) {
      throw new AppError('Booking reference and email are required.', 422);
    }

    const { data: reservation, error } = await supabase
      .from('reservations')
      .select(`
        *,
        room_type:room_type_id ( id, name, description ),
        rooms:room_id ( id, number, floor )
      `)
      .eq('org_id', req.orgId)
      .ilike('reservation_no', reservation_no.trim())
      .single();

    if (error || !reservation) {
      throw new AppError('Booking not found. Please check your reference number.', 404);
    }

    const { data: guest } = await supabase
      .from('guests')
      .select('id, email, full_name')
      .eq('id', reservation.guest_id)
      .single();

    if (!guest || guest.email.toLowerCase() !== email.trim().toLowerCase()) {
      throw new AppError('The email address does not match this booking.', 403);
    }

    const bookingToken = issueGuestToken({
      sub:            guest.id,
      reservation_id: reservation.id,
      guest_email:    guest.email,
      guest_name:     guest.full_name,
    });

    return sendSuccess(res, { reservation, token: bookingToken }, 'Booking found.');
  } catch (err) { next(err); }
};

// ─── POST /api/v1/public/reservations ────────────────────────────────────────
export const publicCreateReservation = async (req, res, next) => {
  try {
    const guest_id = await resolveGuestId(req);

    const {
      check_in, check_out,
      check_in_date, check_out_date,
      room_type_id, rate_plan_id,
      adults, children,
      special_requests,
      payment_method,
    } = req.body;

    const checkIn  = check_in_date  || check_in;
    const checkOut = check_out_date || check_out;

    if (!checkIn || !checkOut) {
      throw new AppError('Check-in and check-out dates are required.', 422);
    }

    if (room_type_id) {
      const { data: bookableRooms } = await supabase
        .from('rooms')
        .select('id')
        .eq('org_id', req.orgId)
        .eq('type_id', room_type_id)
        .eq('is_blocked', false)
        .not('status', 'in', '("out_of_order","maintenance")');

      const totalCount = bookableRooms?.length || 0;

      const { data: confirmedOverlap } = await supabase
        .from('reservations')
        .select('id')
        .eq('org_id', req.orgId)
        .eq('room_type_id', room_type_id)
        .eq('status', 'confirmed')
        .lt('check_in_date', checkOut)
        .or(`check_out_date.is.null,check_out_date.gt.${checkIn}`);   // open stays hold the room too

      const { data: checkedInOverlap } = await supabase
        .from('reservations')
        .select('room_id')
        .eq('org_id', req.orgId)
        .eq('status', 'checked_in')
        .lt('check_in_date', checkOut)
        .or(`check_out_date.is.null,check_out_date.gt.${checkIn}`)
        .not('room_id', 'is', null);

      const checkedInRoomIds = (checkedInOverlap || []).map(r => r.room_id);
      let checkedInCount = 0;
      if (checkedInRoomIds.length > 0 && bookableRooms?.length > 0) {
        const bookableIds = new Set(bookableRooms.map(r => r.id));
        checkedInCount = checkedInRoomIds.filter(id => bookableIds.has(id)).length;
      }

      const bookedCount = (confirmedOverlap?.length || 0) + checkedInCount;

      if (bookedCount >= totalCount) {
        throw new AppError(
          'Sorry, no rooms of this type are available for your selected dates. Please try different dates or contact us directly.',
          409
        );
      }
    }

    if (room_type_id && adults) {
      const { data: roomType } = await supabase
        .from('room_types')
        .select('max_occupancy')
        .eq('id', room_type_id)
        .single();

      if (roomType?.max_occupancy && (adults + (children || 0)) > roomType.max_occupancy) {
        throw new AppError(
          `This room type accommodates a maximum of ${roomType.max_occupancy} guests.`, 422
        );
      }
    }

    // Rate: never trust a client-sent price. Use the chosen rate plan's rate when
    // one was picked, otherwise the room type's base rate.
    let nightRate  = null;
    let ratePlanId = null;

    if (rate_plan_id) {
      const { data: ratePlan } = await supabase
        .from('rate_plans')
        .select('id, base_rate, room_type_id, is_active')
        .eq('org_id', req.orgId)
        .eq('id', rate_plan_id)
        .single();

      if (!ratePlan || !ratePlan.is_active)
        throw new AppError('The selected rate is no longer available.', 409);
      if (room_type_id && ratePlan.room_type_id !== room_type_id)
        throw new AppError('The selected rate does not belong to this room type.', 422);

      nightRate  = ratePlan.base_rate;
      ratePlanId = ratePlan.id;
    }

    if (!nightRate && room_type_id) {
      const { data: roomType } = await supabase
        .from('room_types')
        .select('base_rate')
        .eq('id', room_type_id)
        .single();
      if (roomType) nightRate = roomType.base_rate;
    }

    if (!nightRate) throw new AppError('Could not determine room rate.', 422);

    const data = await reservationService.createReservation(req.orgId, {
      guest_id,
      room_id:          null,
      room_type_id,
      rate_plan_id:     ratePlanId,
      check_in_date:    checkIn,
      check_out_date:   checkOut,
      adults:           adults   || 1,
      children:         children || 0,
      booking_source:   'online',
      rate_per_night:   nightRate,
      deposit_amount:   0,
      special_requests: special_requests || null,
      payment_method:   ['on_arrival','bank_transfer','paystack'].includes(payment_method) ? payment_method : 'on_arrival',
      payment_status:   payment_method === 'on_arrival' ? 'pending' : 'pending_transfer',
    }, null);

    try {
      const { data: guestData } = await supabase
        .from('guests')
        .select('full_name, email')
        .eq('id', guest_id)
        .single();

      const { data: roomTypeData } = room_type_id ? await supabase
        .from('room_types').select('name').eq('id', room_type_id).single()
        : { data: null };

      const { data: ratePlanData } = rate_plan_id ? await supabase
        .from('rate_plans').select('name').eq('id', rate_plan_id).single()
        : { data: null };

      if (guestData?.email) {
        emailService.sendBookingConfirmation({
          reservation:  data,
          guest:        guestData,
          roomTypeName: roomTypeData?.name,
          ratePlanName: ratePlanData?.name,
        }).catch(e => console.error('[email] booking confirmation failed:', e));
      }

      notify(req.app, {
        orgId:  req.orgId,
        type:   'reservation',
        title:  '🌐 New Online Booking',
        body:   `${guestData?.full_name || 'A guest'} booked ${roomTypeData?.name || 'a room'} · ${checkIn} → ${checkOut}`,
        link:   '/reservations',
      });
    } catch (e) {
      console.error('[email] pre-send lookup failed:', e);
    }

    return sendCreated(res, { reservation: data, guest_id }, 'Your booking is confirmed!');
  } catch (err) { next(err); }
};

// ─── PATCH /api/v1/public/reservations/:id/cancel ────────────────────────────
export const publicCancelReservation = async (req, res, next) => {
  try {
    const { data: reservation } = await supabase
      .from('reservations')
      .select('id, guest_id')
      .eq('id', req.params.id)
      .single();

    if (!reservation) throw new AppError('Reservation not found.', 404);
    if (reservation.guest_id !== req.guest.sub)
      throw new AppError('You are not authorised to cancel this reservation.', 403);

    const data = await reservationService.cancelReservation(
      req.orgId,
      req.params.id,
      req.body.reason || 'Cancelled by guest via website.'
    );
    notify(req.app, {
      orgId:  req.orgId,
      type:   'reservation',
      title:  'Online Booking Cancelled',
      body:   `Reservation ${data.reservation_number || req.params.id.slice(0,8)} was cancelled by the guest`,
      link:   '/reservations',
    });
    return sendSuccess(res, data, 'Your reservation has been cancelled.');
  } catch (err) { next(err); }
};
// ─── POST /api/v1/public/reservations/:id/confirm-payment ────────────────────
// Called after a successful Paystack charge.
// Verifies the payment with Paystack using the hotel's own secret key,
// then marks the reservation as paid.
export const publicConfirmPayment = async (req, res, next) => {
  try {
    const { reference } = req.body;
    if (!reference) throw new AppError('Payment reference is required.', 422);

    // 1. Fetch reservation
    const { data: reservation, error: resError } = await supabase
      .from('reservations')
      .select('id, guest_id, total_amount, org_id')
      .eq('id', req.params.id)
      .eq('org_id', req.orgId)
      .single();

    if (resError || !reservation) throw new AppError('Reservation not found.', 404);

    // 2. Fetch hotel's Paystack secret key from hotel_config
    const { data: config } = await supabase
      .from('hotel_config')
      .select('paystack_secret_key')
      .eq('org_id', req.orgId)
      .maybeSingle();

    const secretKey = config?.paystack_secret_key;
    if (!secretKey) throw new AppError('Paystack is not configured for this hotel.', 400);

    // 3. Verify payment with Paystack API
    const verifyRes = await fetch(`https://api.paystack.co/transaction/verify/${reference}`, {
      headers: { Authorization: `Bearer ${secretKey}` },
    });

    const verifyJson = await verifyRes.json();

    if (!verifyRes.ok || verifyJson?.data?.status !== 'success') {
      throw new AppError(
        `Payment verification failed: ${verifyJson?.data?.gateway_response || 'Payment not successful'}`,
        402
      );
    }

    // 4. Mark reservation as paid
    await supabase
      .from('reservations')
      .update({
        payment_status:    'paid',
        payment_reference: reference,
      })
      .eq('id', reservation.id);

    notify(req.app, {
      orgId:  req.orgId,
      type:   'payment',
      title:  'Online Payment Received',
      body:   `Paystack payment verified — ref: ${reference}`,
      link:   '/reservations',
    });

    return sendSuccess(res, { reference, verified: true }, 'Payment verified and confirmed.');
  } catch (err) { next(err); }
};