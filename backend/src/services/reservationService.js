  // src/services/reservationService.js

  import { supabase }             from '../config/supabase.js';
  import { auditCreate, auditUpdate } from './auditService.js';
  import { AppError }             from '../middleware/errorHandler.js';
  import { RESERVATION_STATUS, ROOM_STATUS } from '../config/constants.js';
  import { calcDiscount, priceStay, resolveRatePlan } from './pricingService.js';

  const getNightCount = (checkIn, checkOut) =>
    Math.ceil((new Date(checkOut) - new Date(checkIn)) / (1000 * 60 * 60 * 24));

  const checkRoomAvailability = async (orgId, roomId, checkIn, checkOut, excludeId = null) => {
    let q = supabase
      .from('reservations')
      .select('id')
      .eq('org_id', orgId)
      .eq('room_id', roomId)
      .in('status', [RESERVATION_STATUS.CONFIRMED, RESERVATION_STATUS.CHECKED_IN])
      .lt('check_in_date', checkOut)
      .gt('check_out_date', checkIn);

    if (excludeId) q = q.neq('id', excludeId);
    const { data } = await q;
    return !data || data.length === 0;
  };

  export const getAllReservations = async (orgId, filters = {}, page = 1, limit = 20) => {
    const from = (page - 1) * limit;

    let q = supabase
      .from('reservations')
      .select(`id, reservation_no, check_in_date, check_out_date, actual_check_in, actual_check_out,
        status, booking_source, rate_per_night, total_amount, deposit_amount, deposit_paid,
        payment_status, payment_method, payment_ref, amount_paid, room_type_id,
        rate_plan_id, rate_plan_name, discount_type, discount_value, discount_amount, discount_reason,
        adults, children, special_requests, created_at,
        guests!guest_id ( id, full_name, email, phone, category ),
        rooms!room_id ( id, number, floor, room_types ( id, name ) )`,
        { count: 'exact' })
      .eq('org_id', orgId)
      .order('created_at', { ascending: false });

    if (filters.status)           q = q.eq('status', filters.status);
    if (filters.guest_id)         q = q.eq('guest_id', filters.guest_id);
    if (filters.room_id)          q = q.eq('room_id', filters.room_id);
    if (filters.date_from)        q = q.gte('check_in_date', filters.date_from);
    if (filters.date_to)          q = q.lte('check_in_date', filters.date_to);

    if (filters.arrivals_today) {
      const today = new Date().toISOString().split('T')[0];
      q = q.eq('check_in_date', today).eq('status', RESERVATION_STATUS.CONFIRMED);
    }
    if (filters.departures_today) {
      const today = new Date().toISOString().split('T')[0];
      q = q.eq('check_out_date', today).eq('status', RESERVATION_STATUS.CHECKED_IN);
    }

    const { data, error, count } = await q.range(from, from + limit - 1);
    if (error) throw new AppError(`Failed to fetch reservations: ${error.message}`, 500);
    return { data, total: count };
  };

  export const getReservationById = async (orgId, id) => {
    const { data, error } = await supabase
      .from('reservations')
      .select(`id, reservation_no, check_in_date, check_out_date, actual_check_in, actual_check_out,
        status, booking_source, rate_per_night, total_amount, deposit_amount, deposit_paid,
        payment_status, payment_method, payment_ref, amount_paid, room_type_id,
        rate_plan_id, rate_plan_name, discount_type, discount_value, discount_amount, discount_reason,
        adults, children, special_requests, notes, cancel_reason, cancelled_at, created_at, updated_at,
        guests!guest_id ( id, full_name, email, phone, nationality, id_type, id_number, category, loyalty_points ),
        rooms!room_id ( id, number, floor, room_types ( id, name, base_rate, amenities ) )`)
      .eq('org_id', orgId)
      .eq('id', id)
      .single();

    if (error || !data) throw new AppError('Reservation not found.', 404);
    return data;
  };

  export const createReservation = async (orgId, payload, createdBy) => {
    const { guest_id, room_id, check_in_date, check_out_date,
            adults, children, booking_source, deposit_amount,
            special_requests, notes } = payload;
    let { rate_per_night } = payload;

    const { data: guest } = await supabase
      .from('guests').select('id, category').eq('org_id', orgId).eq('id', guest_id).single();

    if (!guest) throw new AppError('Guest not found.', 404);
    if (guest.category === 'blacklisted') throw new AppError('Guest is blacklisted.', 403);

    if (room_id) {
      const { data: dup } = await supabase
        .from('reservations')
        .select('id, reservation_no')
        .eq('org_id', orgId)
        .eq('guest_id', guest_id)
        .eq('room_id', room_id)
        .in('status', ['confirmed', 'checked_in'])
        .lt('check_in_date', check_out_date)
        .gt('check_out_date', check_in_date)
        .limit(1);

      if (dup?.length > 0) throw new AppError(`Reservation already exists: ${dup[0].reservation_no}`, 409);
    }

    let resolvedRoomTypeId = payload.room_type_id || null;

    if (room_id) {
      const { data: room } = await supabase
        .from('rooms').select('id, type_id, is_blocked')
        .eq('org_id', orgId).eq('id', room_id).single();

      if (!room) throw new AppError('Room not found.', 404);
      if (room.is_blocked) throw new AppError('Room is blocked.', 409);
      resolvedRoomTypeId = room.type_id;

      const available = await checkRoomAvailability(orgId, room_id, check_in_date, check_out_date);
      if (!available) throw new AppError('Room not available for selected dates.', 409);
    }

    const nights = getNightCount(check_in_date, check_out_date);

    // Rate plan: when chosen, the plan's rate is authoritative (never trust a client-sent rate)
    const ratePlan = await resolveRatePlan(orgId, resolvedRoomTypeId, payload.rate_plan_id);
    if (ratePlan) rate_per_night = ratePlan.base_rate;

    // Optional discount (permission is enforced in the controller)
    const discountType  = payload.discount_type  || null;
    const discountValue = discountType ? Number(payload.discount_value) || 0 : null;
    const { gross, discount_amount, net } = priceStay({
      rate: rate_per_night, nights, discount_type: discountType, discount_value: discountValue,
    });
    if (discount_amount > 0 && !String(payload.discount_reason || '').trim())
      throw new AppError('A reason is required when applying a discount.', 422);

    const { data, error } = await supabase
      .from('reservations')
      .insert({
        org_id:          orgId,
        guest_id,
        room_id:         room_id || null,
        room_type_id:    resolvedRoomTypeId,
        check_in_date,
        check_out_date,
        adults:          adults   || 1,
        children:        children || 0,
        status:          RESERVATION_STATUS.CONFIRMED,
        booking_source:  booking_source || 'walk_in',
        rate_per_night,
        rate_plan_id:    ratePlan?.id   || null,
        rate_plan_name:  ratePlan?.name || null,
        discount_type:   discount_amount > 0 ? discountType  : null,
        discount_value:  discount_amount > 0 ? discountValue : null,
        discount_amount,
        discount_reason: discount_amount > 0 ? String(payload.discount_reason).trim() : null,
        discount_by:     discount_amount > 0 ? (createdBy || null) : null,
        total_amount:    net,
        deposit_amount:  deposit_amount || 0,
        deposit_paid:    (deposit_amount || 0) > 0,
        special_requests: special_requests || null,
        notes:           notes   || null,
        payment_method:  payload.payment_method  || 'on_arrival',
        payment_status:  payload.payment_status  || 'pending',
        created_by:      createdBy,
      })
      .select().single();

    if (error) {
      if (error.code === '23505') throw new AppError('Duplicate reservation.', 409);
      throw new AppError('Failed to create reservation.', 500);
    }
    auditCreate(orgId, createdBy, 'reservations', data.id, {
      reservation_no: data.reservation_no, guest_id, check_in_date, check_out_date,
      rate_plan: ratePlan?.name || null, gross, discount_amount, discount_reason: payload.discount_reason || null,
    });
    return data;
  };

  export const updateReservation = async (orgId, id, payload) => {
    const reservation = await getReservationById(orgId, id);

    if ([RESERVATION_STATUS.CHECKED_OUT, RESERVATION_STATUS.CANCELLED].includes(reservation.status)) {
      throw new AppError('Cannot modify a completed or cancelled reservation.', 409);
    }

    if (payload.room_id || payload.check_in_date || payload.check_out_date) {
      const roomId   = payload.room_id       || reservation.rooms?.id;
      const checkIn  = payload.check_in_date  || reservation.check_in_date;
      const checkOut = payload.check_out_date || reservation.check_out_date;

      if (roomId) {
        const available = await checkRoomAvailability(orgId, roomId, checkIn, checkOut, id);
        if (!available) throw new AppError('Room not available for selected dates.', 409);
      }

      if (payload.check_in_date || payload.check_out_date || payload.rate_per_night) {
        const nights = getNightCount(checkIn, checkOut);
        const rate   = payload.rate_per_night || reservation.rate_per_night;
        // keep the discount (percent re-derived, fixed capped) when dates change
        const { discount_amount, net } = priceStay({
          rate, nights,
          discount_type:  reservation.discount_type,
          discount_value: reservation.discount_value,
        });
        payload.total_amount     = net;
        payload.discount_amount  = discount_amount;
      }
    }

    const { data, error } = await supabase
      .from('reservations').update(payload).eq('org_id', orgId).eq('id', id).select().single();

    if (error) throw new AppError('Failed to update reservation.', 500);
    return data;
  };

  // ── Check-in ─────────────────────────────────────────────────────────────────
  // payment_mode: 'full' | 'partial' | 'pay_later'
  // paid_amount:  amount collected at check-in (for full or partial)
  export const checkIn = async (orgId, id, checkedInBy, { payment_mode = 'pay_later', paid_amount = 0, payment_method = 'cash', payment_notes = '' } = {}) => {
    const reservation = await getReservationById(orgId, id);

    if (reservation.status !== RESERVATION_STATUS.CONFIRMED)
      throw new AppError(`Cannot check in reservation with status: ${reservation.status}.`, 409);
    if (!reservation.rooms?.id)
      throw new AppError('No room assigned. Assign a room before check-in.', 409);

    const nights = getNightCount(reservation.check_in_date, reservation.check_out_date);
    // Net of any discount: this is what the guest actually owes for the room
    const { gross: grossDue, discount_amount: discountAmt, net: totalDue } = priceStay({
      rate: reservation.rate_per_night, nights,
      discount_type:  reservation.discount_type,
      discount_value: reservation.discount_value,
    });
    const depositCredit = reservation.deposit_paid ? (reservation.deposit_amount || 0) : 0;

    // Deposit already counts toward the bill, so 'full' = net total minus deposit
    if (payment_mode === 'full' && paid_amount + depositCredit < totalDue)
      throw new AppError(`Full payment requires ${Math.max(0, totalDue - depositCredit)}. Received ${paid_amount}.`, 400);

    // Determine payment_status from what was collected
    const newAmountPaid = paid_amount + depositCredit;
    const newPaymentStatus =
      payment_mode === 'pay_later' ? 'pending' :
      newAmountPaid >= totalDue   ? 'paid'    : 'pending';

    // Update reservation status + payment fields
    const { data, error } = await supabase
      .from('reservations')
      .update({
        status:          RESERVATION_STATUS.CHECKED_IN,
        actual_check_in: new Date().toISOString(),
        amount_paid:     newAmountPaid,
        payment_status:  newPaymentStatus,
        total_amount:    totalDue,
        discount_amount: discountAmt,
        ...(payment_method && payment_method !== 'on_arrival' ? { payment_method } : {}),
      })
      .eq('org_id', orgId).eq('id', id).select().single();

    if (error) throw new AppError('Failed to process check-in.', 500);

    // Mark room occupied
    await supabase.from('rooms').update({ status: ROOM_STATUS.OCCUPIED })
      .eq('org_id', orgId).eq('id', reservation.rooms.id);

    // Create folio
    const { data: folio, error: folioErr } = await supabase
      .from('folios')
      .insert({ org_id: orgId, reservation_id: id, guest_id: reservation.guests.id, status: 'open' })
      .select().single();

    if (folioErr) throw new AppError('Check-in succeeded but failed to create folio.', 500);

    // Post room charge for full stay (net of discount — the discount is spelled out in the description)
    await supabase.from('folio_items').insert({
      org_id:      orgId,
      folio_id:    folio.id,
      department:  'room',
      description: `Room ${reservation.rooms.number} — ${nights} night${nights > 1 ? 's' : ''} @ ${reservation.rate_per_night}`
        + (reservation.rate_plan_name ? ` [${reservation.rate_plan_name}]` : '')
        + (discountAmt > 0 ? ` less discount ${discountAmt}${reservation.discount_reason ? ` (${reservation.discount_reason})` : ''}` : ''),
      quantity:    nights,
      unit_price:  reservation.rate_per_night,
      amount:      totalDue,
      tax_amount:  0,
      is_voided:   false,
      posted_by:   checkedInBy,
      posted_at:   new Date().toISOString(),
      reference_id: id,
    });

    // Record deposit if one was paid at booking
    if (reservation.deposit_paid && reservation.deposit_amount > 0) {
      await supabase.from('payments').insert({
        org_id: orgId, folio_id: folio.id,
        amount: reservation.deposit_amount,
        method: 'other',
        status: 'completed',
        notes:  'Deposit paid at booking',
        received_by: checkedInBy,
        received_at: new Date().toISOString(),
      });
    }

    // Record check-in payment if collected now
    if ((payment_mode === 'full' || payment_mode === 'partial') && paid_amount > 0) {
      await supabase.from('payments').insert({
        org_id: orgId, folio_id: folio.id,
        amount: paid_amount,
        method: payment_method,
        status: 'completed',
        notes:  payment_notes || `Payment at check-in (${payment_mode})`,
        received_by: checkedInBy,
        received_at: new Date().toISOString(),
      });
    }

    auditUpdate(orgId, checkedInBy, 'reservations', id, { status: 'confirmed' }, { status: 'checked_in', payment_mode });
    return {
      ...data,
      folio_id:    folio.id,
      guest_name:  reservation.guests?.full_name,
      room_number: reservation.rooms?.number,
    };
  };

  // ── Extend Stay ───────────────────────────────────────────────────────────────
  // Moves checkout date forward, adds extra night charges to the folio,
  // optionally records an additional payment collected for the extension.
  export const extendStay = async (orgId, id, { new_check_out_date, paid_amount = 0, payment_method = 'cash', payment_notes = '' }, staffId) => {
    const reservation = await getReservationById(orgId, id);

    if (reservation.status !== RESERVATION_STATUS.CHECKED_IN)
      throw new AppError('Can only extend a checked-in reservation.', 409);

    const oldCheckOut = reservation.check_out_date;
    if (new Date(new_check_out_date) <= new Date(oldCheckOut))
      throw new AppError('New check-out date must be after current check-out date.', 400);

    // Check room availability for the extension period
    const available = await checkRoomAvailability(orgId, reservation.rooms.id, oldCheckOut, new_check_out_date, id);
    if (!available) throw new AppError('Room not available for the extension period.', 409);

    const extraNights  = getNightCount(oldCheckOut, new_check_out_date);
    const grossExtra   = extraNights * reservation.rate_per_night;
    // A percentage discount carries over to the extra nights; a fixed one doesn't
    const extraDiscount = reservation.discount_type === 'percent'
      ? calcDiscount(grossExtra, 'percent', reservation.discount_value) : 0;
    const extraAmount  = grossExtra - extraDiscount;
    const newTotal     = reservation.total_amount + extraAmount;

    // Update reservation dates and total
    const { data, error } = await supabase
      .from('reservations')
      .update({
        check_out_date:  new_check_out_date,
        total_amount:    newTotal,
        discount_amount: (reservation.discount_amount || 0) + extraDiscount,
      })
      .eq('org_id', orgId).eq('id', id).select().single();

    if (error) throw new AppError('Failed to extend stay.', 500);

    // Find the open folio and add extra room charge
    const { data: folio } = await supabase
      .from('folios').select('id').eq('org_id', orgId).eq('reservation_id', id).eq('status', 'open').single();

    if (folio) {
      await supabase.from('folio_items').insert({
        org_id:      orgId,
        folio_id:    folio.id,
        department:  'room',
        description: `Stay extension — ${extraNights} night${extraNights > 1 ? 's' : ''} @ ${reservation.rate_per_night}`
          + (extraDiscount > 0 ? ` less discount ${extraDiscount}` : ''),
        quantity:    extraNights,
        unit_price:  reservation.rate_per_night,
        amount:      extraAmount,
        tax_amount:  0,
        is_voided:   false,
        posted_by:   staffId,
        posted_at:   new Date().toISOString(),
        reference_id: id,
      });

      // Record payment for extension if collected
      if (paid_amount > 0) {
        await supabase.from('payments').insert({
          org_id: orgId, folio_id: folio.id,
          amount: paid_amount,
          method: payment_method,
          status: 'completed',
          notes:  payment_notes || `Payment for ${extraNights}-night extension`,
          received_by: staffId,
          received_at: new Date().toISOString(),
        });
      }
    }

    return {
      ...data,
      extension: { extra_nights: extraNights, extra_amount: extraAmount, extra_discount: extraDiscount, paid_amount },
    };
  };

  export const checkOut = async (orgId, id, checkedOutBy) => {
    const reservation = await getReservationById(orgId, id);

    if (reservation.status !== RESERVATION_STATUS.CHECKED_IN)
      throw new AppError(`Cannot check out reservation with status: ${reservation.status}.`, 409);

    const { data: folio } = await supabase
      .from('folios').select('id, balance, status')
      .eq('org_id', orgId).eq('reservation_id', id).eq('status', 'open').single();

    if (folio?.balance > 0)
      throw new AppError(`Outstanding balance of ${folio.balance} must be settled before check-out.`, 409);

    const { data, error } = await supabase
      .from('reservations')
      .update({ status: RESERVATION_STATUS.CHECKED_OUT, actual_check_out: new Date().toISOString(), payment_status: 'paid' })
      .eq('org_id', orgId).eq('id', id).select().single();

    if (error) throw new AppError('Failed to process check-out.', 500);

    if (reservation.rooms?.id)
      await supabase.from('rooms').update({ status: ROOM_STATUS.DIRTY })
        .eq('org_id', orgId).eq('id', reservation.rooms.id);

    if (folio)
      await supabase.from('folios')
        .update({ status: 'closed', closed_at: new Date().toISOString(), closed_by: checkedOutBy })
        .eq('org_id', orgId).eq('id', folio.id);

    auditUpdate(orgId, checkedOutBy, 'reservations', id, { status: 'checked_in' }, { status: 'checked_out' });
    return {
      ...data,
      guest_name:  reservation.guests?.full_name,
      room_number: reservation.rooms?.number,
    };
  };

  export const cancelReservation = async (orgId, id, reason) => {
    const reservation = await getReservationById(orgId, id);

    if ([RESERVATION_STATUS.CHECKED_OUT, RESERVATION_STATUS.CANCELLED].includes(reservation.status))
      throw new AppError('Reservation already completed or cancelled.', 409);
    if (reservation.status === RESERVATION_STATUS.CHECKED_IN)
      throw new AppError('Cannot cancel a checked-in reservation. Process check-out instead.', 409);

    const { data, error } = await supabase
      .from('reservations')
      .update({ status: RESERVATION_STATUS.CANCELLED, cancel_reason: reason, cancelled_at: new Date().toISOString() })
      .eq('org_id', orgId).eq('id', id).select().single();

    if (error) throw new AppError('Failed to cancel reservation.', 500);
    auditUpdate(orgId, null, 'reservations', id, { status: reservation.status }, { status: 'cancelled', reason });
    return data;
  };

  // ── Assign / change room ─────────────────────────────────────────────────────
  // Works for confirmed reservations (assign or swap before arrival) and for
  // checked-in stays (move a guest mid-stay, e.g. when a room goes bad).
  //   options.reason          – why the room is being changed (audit trail)
  //   options.old_room_status – status to put the vacated room in when the guest
  //                             is already in-house (default 'dirty')
  //   options.keep_rate       – keep the booked rate (default true). When false the
  //                             new room type's base rate is applied to the
  //                             remaining nights.
  export const assignRoom = async (orgId, reservationId, roomId, options = {}, changedBy = null) => {
    const { reason = null, old_room_status = ROOM_STATUS.DIRTY, keep_rate = true } = options;
    const reservation = await getReservationById(orgId, reservationId);

    if (![RESERVATION_STATUS.CONFIRMED, RESERVATION_STATUS.CHECKED_IN].includes(reservation.status))
      throw new AppError('Cannot assign room to this reservation.', 409);

    const oldRoom = reservation.rooms || null;
    if (oldRoom?.id === roomId)
      throw new AppError('Guest is already assigned to this room.', 409);

    const { data: newRoom } = await supabase
      .from('rooms')
      .select('id, number, type_id, status, is_blocked, room_types ( id, name, base_rate )')
      .eq('org_id', orgId).eq('id', roomId).single();

    if (!newRoom) throw new AppError('Room not found.', 404);
    if (newRoom.is_blocked) throw new AppError('Room is blocked.', 409);
    if ([ROOM_STATUS.OUT_OF_ORDER, ROOM_STATUS.MAINTENANCE].includes(newRoom.status))
      throw new AppError(`Room ${newRoom.number} is ${newRoom.status.replace(/_/g, ' ')} and cannot be assigned.`, 409);

    const isInHouse = reservation.status === RESERVATION_STATUS.CHECKED_IN;
    // For an in-house guest only the remaining nights matter
    const today     = new Date().toISOString().split('T')[0];
    const fromDate  = isInHouse && today > reservation.check_in_date ? today : reservation.check_in_date;

    const available = await checkRoomAvailability(
      orgId, roomId, fromDate, reservation.check_out_date, reservationId);
    if (!available) throw new AppError('Room not available for reservation dates.', 409);

    if (isInHouse && newRoom.status === ROOM_STATUS.OCCUPIED)
      throw new AppError(`Room ${newRoom.number} is currently occupied.`, 409);

    const update = { room_id: roomId, room_type_id: newRoom.type_id };

    if (!keep_rate && newRoom.room_types?.base_rate != null) {
      const newRate = newRoom.room_types.base_rate;
      update.rate_per_night = newRate;
      let gross;
      if (isInHouse) {
        // Already-consumed nights keep the old rate; remaining nights use the new one
        const usedNights      = Math.max(0, getNightCount(reservation.check_in_date, fromDate));
        const remainingNights = getNightCount(fromDate, reservation.check_out_date);
        gross = reservation.rate_per_night * usedNights + newRate * remainingNights;
      } else {
        gross = newRate * getNightCount(reservation.check_in_date, reservation.check_out_date);
      }
      // keep any discount (percent re-derived, fixed capped)
      const d = priceStay({ rate: 1, nights: gross, discount_type: reservation.discount_type, discount_value: reservation.discount_value });
      update.total_amount    = d.net;
      update.discount_amount = d.discount_amount;
      update.rate_plan_id    = null;
      update.rate_plan_name  = null;
    }

    const { data, error } = await supabase
      .from('reservations').update(update)
      .eq('org_id', orgId).eq('id', reservationId).select().single();

    if (error) throw new AppError('Failed to assign room.', 500);

    if (isInHouse) {
      // Occupy the new room, release the old one in the requested state
      await supabase.from('rooms').update({ status: ROOM_STATUS.OCCUPIED })
        .eq('org_id', orgId).eq('id', roomId);

      if (oldRoom?.id) {
        await supabase.from('rooms').update({ status: old_room_status })
          .eq('org_id', orgId).eq('id', oldRoom.id);
      }

      // Keep the folio's room-charge description accurate
      if (oldRoom?.number) {
        const { data: items } = await supabase
          .from('folio_items').select('id, description')
          .eq('org_id', orgId).eq('reference_id', reservationId).eq('department', 'room');
        for (const item of items || []) {
          if (item.description?.includes(`Room ${oldRoom.number}`)) {
            await supabase.from('folio_items')
              .update({ description: item.description.replace(`Room ${oldRoom.number}`, `Room ${newRoom.number}`) })
              .eq('id', item.id);
          }
        }
      }
    }

    auditUpdate(orgId, changedBy, 'reservations', reservationId,
      { room_id: oldRoom?.id || null, room_number: oldRoom?.number || null },
      { room_id: roomId, room_number: newRoom.number, reason, old_room_status: oldRoom ? old_room_status : null });

    return { ...data, room_number: newRoom.number, previous_room_number: oldRoom?.number || null };
  };

  // ── Back-dated entry ─────────────────────────────────────────────────────────
  // For migrating a hotel that already has guests / history:
  //   • stay already over  (check-out <= today) → recorded as CHECKED OUT, with a closed
  //     folio (room charge + payment) dated to the stay. Room status is NOT touched.
  //   • stay under way     (check-in in the past, check-out after today) → created and
  //     checked in; the guest is in-house now, with the check-in dated to the stay.
  export const createBackdatedReservation = async (orgId, payload, userId) => {
    const today = new Date().toISOString().split('T')[0];
    const { check_in_date, check_out_date, paid_amount = 0, payment_method = 'cash' } = payload;

    if (String(check_in_date).slice(0, 10) >= today)
      throw new AppError('Back-dated entries need a check-in date in the past. Use a normal reservation instead.', 422);
    if (!payload.room_id)
      throw new AppError('Select the room the guest stayed in.', 422);

    const completed = String(check_out_date).slice(0, 10) <= today;

    // Reuse normal creation (guest/room checks, availability, rate plan, discount maths)
    const created = await createReservation(orgId, payload, userId);
    const stamp = (d, hour) => `${String(d).slice(0, 10)}T${hour}:00:00.000Z`;

    try {
      if (!completed) {
        // In-house right now: check in as usual, then date the check-in to the stay
        const mode = paid_amount > 0 ? 'partial' : 'pay_later';
        const result = await checkIn(orgId, created.id, userId,
          { payment_mode: mode === 'partial' ? 'partial' : 'pay_later', paid_amount, payment_method });
        const inAt = stamp(check_in_date, '12');
        await supabase.from('reservations').update({ actual_check_in: inAt }).eq('org_id', orgId).eq('id', created.id);
        if (result.folio_id) {
          await supabase.from('folio_items').update({ posted_at: inAt })
            .eq('org_id', orgId).eq('folio_id', result.folio_id).eq('department', 'room');
        }
        auditUpdate(orgId, userId, 'reservations', created.id, null, { backdated: true, check_in_date, in_house: true });
        return { ...result, backdated: 'in_house' };
      }

      // Completed stay → checked-out history
      const nights = getNightCount(check_in_date, check_out_date);
      const { net, discount_amount } = priceStay({
        rate: created.rate_per_night, nights,
        discount_type: created.discount_type, discount_value: created.discount_value,
      });
      const paid   = Math.min(paid_amount, net);
      const inAt   = stamp(check_in_date, '12');
      const outAt  = stamp(check_out_date, '11');

      const { data: room } = await supabase.from('rooms').select('number').eq('id', created.room_id).single();

      const { data: folio, error: folioErr } = await supabase
        .from('folios')
        .insert({ org_id: orgId, reservation_id: created.id, guest_id: created.guest_id,
                  status: 'closed', closed_at: outAt, closed_by: userId })
        .select().single();
      if (folioErr) throw new AppError('Failed to create folio for historical stay.', 500);

      await supabase.from('folio_items').insert({
        org_id: orgId, folio_id: folio.id, department: 'room',
        description: `Room ${room?.number || ''} — ${nights} night${nights > 1 ? 's' : ''} @ ${created.rate_per_night}`
          + (created.rate_plan_name ? ` [${created.rate_plan_name}]` : '')
          + (discount_amount > 0 ? ` less discount ${discount_amount}${created.discount_reason ? ` (${created.discount_reason})` : ''}` : '')
          + ' (back-dated)',
        quantity: nights, unit_price: created.rate_per_night, amount: net, tax_amount: 0,
        is_voided: false, posted_by: userId, posted_at: inAt, reference_id: created.id,
      });

      if (paid > 0) {
        await supabase.from('payments').insert({
          org_id: orgId, folio_id: folio.id, amount: paid, method: payment_method,
          status: 'completed', notes: 'Back-dated entry', received_by: userId, received_at: outAt,
        });
      }
      await recalcFolioTotals(orgId, folio.id);

      const { data, error } = await supabase
        .from('reservations')
        .update({
          status:          RESERVATION_STATUS.CHECKED_OUT,
          actual_check_in: inAt,
          actual_check_out: outAt,
          amount_paid:     paid,
          total_amount:    net,
          payment_status:  paid >= net ? 'paid' : 'pending',
          ...(paid > 0 ? { payment_method } : {}),
        })
        .eq('org_id', orgId).eq('id', created.id).select().single();
      if (error) throw new AppError('Failed to record historical stay.', 500);

      auditUpdate(orgId, userId, 'reservations', created.id, null, { backdated: true, check_in_date, check_out_date, paid });
      return { ...data, folio_id: folio.id, backdated: 'completed' };
    } catch (err) {
      // don't leave a half-made booking behind
      await supabase.from('reservations')
        .update({ status: RESERVATION_STATUS.CANCELLED, cancel_reason: 'Back-dated entry failed', cancelled_at: new Date().toISOString() })
        .eq('org_id', orgId).eq('id', created.id).eq('status', RESERVATION_STATUS.CONFIRMED);
      throw err;
    }
  };

  // ── Folio totals ─────────────────────────────────────────────────────────────
  // Recompute stored totals from the line items/payments so balance is right
  // whether or not a DB trigger also maintains it.
  const recalcFolioTotals = async (orgId, folioId) => {
    const [{ data: items }, { data: pays }] = await Promise.all([
      supabase.from('folio_items').select('amount, is_voided').eq('org_id', orgId).eq('folio_id', folioId),
      supabase.from('payments').select('amount, status').eq('org_id', orgId).eq('folio_id', folioId),
    ]);
    const charges  = (items || []).filter(i => !i.is_voided).reduce((s, i) => s + (i.amount || 0), 0);
    const payments = (pays  || []).filter(p => p.status === 'completed').reduce((s, p) => s + (p.amount || 0), 0);
    await supabase.from('folios')
      .update({ total_charges: charges, total_payments: payments, balance: charges - payments })
      .eq('org_id', orgId).eq('id', folioId);
  };

  // ── Apply / change / remove a discount ───────────────────────────────────────
  // Works on confirmed reservations (just updates the booking) and on checked-in
  // stays (also reduces the room charge on the open folio so the guest pays less).
  //   discount_type 'none' removes any discount.
  export const applyDiscount = async (orgId, id, { discount_type, discount_value, reason }, appliedBy = null) => {
    const reservation = await getReservationById(orgId, id);

    if (![RESERVATION_STATUS.CONFIRMED, RESERVATION_STATUS.CHECKED_IN].includes(reservation.status))
      throw new AppError('Discounts can only be changed on confirmed or in-house reservations.', 409);

    const isInHouse = reservation.status === RESERVATION_STATUS.CHECKED_IN;
    const nights    = getNightCount(reservation.check_in_date, reservation.check_out_date);
    const type      = discount_type === 'none' ? null : discount_type;
    const value     = type ? Number(discount_value) || 0 : null;

    if (type === 'percent' && value > 100) throw new AppError('Percentage discount cannot exceed 100%.', 422);

    const { gross, discount_amount: newDiscount, net } = priceStay({
      rate: reservation.rate_per_night, nights, discount_type: type, discount_value: value,
    });
    if (newDiscount > 0 && !String(reason || '').trim())
      throw new AppError('A reason is required when applying a discount.', 422);

    const oldDiscount = reservation.discount_amount || 0;
    const delta       = newDiscount - oldDiscount;   // >0 = guest now owes less

    const update = {
      discount_type:   newDiscount > 0 ? type  : null,
      discount_value:  newDiscount > 0 ? value : null,
      discount_amount: newDiscount,
      discount_reason: newDiscount > 0 ? String(reason).trim() : null,
      discount_by:     newDiscount > 0 ? appliedBy : null,
      total_amount:    net,
    };

    if (isInHouse) {
      const { data: folio } = await supabase
        .from('folios').select('id, status')
        .eq('org_id', orgId).eq('reservation_id', id).eq('status', 'open').maybeSingle();

      if (!folio) throw new AppError('No open folio found for this stay.', 409);

      const { data: items } = await supabase
        .from('folio_items').select('id, amount, description')
        .eq('org_id', orgId).eq('folio_id', folio.id).eq('department', 'room').eq('is_voided', false)
        .eq('reference_id', id).order('posted_at', { ascending: true });

      if (!items?.length) throw new AppError('No room charge found on the folio.', 409);

      // Spread the change over the room lines (earliest first): a bigger discount
      // lowers them, a smaller one raises the first line back up.
      let remaining = delta;
      for (const item of items) {
        if (remaining === 0) break;
        const newAmount = Math.max(0, item.amount - remaining);
        remaining      -= (item.amount - newAmount);
        const tag = newDiscount > 0 ? ` | discount ${newDiscount}${reason ? ` (${String(reason).trim()})` : ''}` : '';
        const base = (item.description || '').split(' | discount')[0].replace(/ less discount .*$/, '');
        await supabase.from('folio_items')
          .update({ amount: newAmount, description: base + tag })
          .eq('id', item.id);
      }
      await recalcFolioTotals(orgId, folio.id);

      // Re-evaluate payment status against the new total
      update.payment_status = (reservation.amount_paid || 0) >= net ? 'paid' : 'pending';
    }

    const { data, error } = await supabase
      .from('reservations').update(update).eq('org_id', orgId).eq('id', id).select().single();
    if (error) throw new AppError('Failed to apply discount.', 500);

    auditUpdate(orgId, appliedBy, 'reservations', id,
      { discount_amount: oldDiscount, total_amount: reservation.total_amount },
      { discount_type: type, discount_value: value, discount_amount: newDiscount, total_amount: net, gross, reason: reason || null });

    return data;
  };

  export const getTodayArrivals = async (orgId) => {
    const today = new Date().toISOString().split('T')[0];

    const { data, error } = await supabase
      .from('reservations')
      .select(`id, reservation_no, check_in_date, check_out_date, adults, children, special_requests,
        guests!guest_id ( id, full_name, phone, category ),
        rooms!room_id ( id, number, room_types ( name ) )`)
      .eq('org_id', orgId)
      .eq('check_in_date', today)
      .eq('status', RESERVATION_STATUS.CONFIRMED)
      .order('reservation_no');

    if (error) throw new AppError('Failed to fetch arrivals.', 500);
    return data;
  };

  export const getTodayDepartures = async (orgId) => {
    const today = new Date().toISOString().split('T')[0];

    const { data, error } = await supabase
      .from('reservations')
      .select(`id, reservation_no, check_in_date, check_out_date, actual_check_in,
        guests!guest_id ( id, full_name, phone ),
        rooms!room_id ( id, number, room_types ( name ) ),
        folios ( id, balance, status )`)
      .eq('org_id', orgId)
      .eq('check_out_date', today)
      .eq('status', RESERVATION_STATUS.CHECKED_IN)
      .order('reservation_no');

    if (error) throw new AppError('Failed to fetch departures.', 500);
    return data;
  };

  export const markPaymentReceived = async (orgId, id, { payment_status = 'paid', payment_ref } = {}) => {
    const reservation = await getReservationById(orgId, id);

    if (!['pending', 'pending_transfer'].includes(reservation.payment_status))
      throw new AppError('Payment is already marked as received or refunded.', 409);

    const update = { payment_status };
    if (payment_ref) update.payment_ref = payment_ref;

    const { data, error } = await supabase
      .from('reservations')
      .update(update)
      .eq('org_id', orgId).eq('id', id).select().single();

    if (error) throw new AppError('Failed to update payment status.', 500);
    return data;
  };