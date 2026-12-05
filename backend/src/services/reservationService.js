// src/services/reservationService.js

  import { supabase }             from '../config/supabase.js';
  import { auditCreate, auditUpdate } from './auditService.js';
  import { AppError }             from '../middleware/errorHandler.js';
  import { RESERVATION_STATUS, ROOM_STATUS } from '../config/constants.js';
  import { randomUUID }           from 'crypto';
  import { calcDiscount, discountLabel, priceStay, stayDiscount, resolveRatePlan } from './pricingService.js';
  import { recalcFolioTotals as recalcAndSyncFolio, resolveReceivedAt } from './folioService.js';
  import { ensureCleaningTask } from './housekeepingService.js';

  const getNightCount = (checkIn, checkOut) =>
    Math.ceil((new Date(checkOut) - new Date(checkIn)) / (1000 * 60 * 60 * 24));

  // Joi's .date() turns "2026-11-28" into a Date object, so String(d) gives
  // "Sat Nov 28 2026 …" which can't be compared with a YYYY-MM-DD string.
  // Always normalise to YYYY-MM-DD before comparing or stamping.
  const toYmd = (d) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);

  // Today's calendar date at the hotel (UTC would be a day behind just after midnight in Lagos).
  const todayInTz = (tz) => {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'Africa/Lagos' }).format(new Date()); }
    catch { return new Date().toISOString().slice(0, 10); }
  };

  const addDaysYmd = (ymd, n) => {
    const d = new Date(`${ymd}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  };

  // A booking group's settings: its kind ('host' | 'introducer') and who is in charge of it.
  const loadGroupRow = async (orgId, groupId) => {
    const { data } = await supabase
      .from('booking_groups').select('id, kind, payer_guest_id')
      .eq('org_id', orgId).eq('id', groupId).maybeSingle();
    return data || null;
  };

  // checkOut may be null: an "open" stay has no end date and holds the room until check-out.
  //  - an existing open stay (check_out_date null) conflicts with anything that ends after it began
  //  - a new open stay conflicts with every later booking in the room
  // includeCompleted: for back-dated stays a finished (checked-out) stay on those dates also holds the room
  const checkRoomAvailability = async (orgId, roomId, checkIn, checkOut, excludeId = null, includeCompleted = false) => {
    let q = supabase
      .from('reservations')
      .select('id')
      .eq('org_id', orgId)
      .eq('room_id', roomId)
      .in('status', includeCompleted
        ? [RESERVATION_STATUS.CONFIRMED, RESERVATION_STATUS.CHECKED_IN, RESERVATION_STATUS.CHECKED_OUT]
        : [RESERVATION_STATUS.CONFIRMED, RESERVATION_STATUS.CHECKED_IN])
      .or(`check_out_date.is.null,check_out_date.gt.${toYmd(checkIn)}`);

    if (checkOut) q = q.lt('check_in_date', toYmd(checkOut));
    if (excludeId) q = q.neq('id', excludeId);
    const { data } = await q;
    return !data || data.length === 0;
  };

  export const getAllReservations = async (orgId, filters = {}, page = 1, limit = 20) => {
    const from = (page - 1) * limit;

    let q = supabase
      .from('reservations')
      .select(`id, reservation_no, check_in_date, check_out_date, actual_check_in, actual_check_out,
        status, booking_source, open_stay, group_id, pay_separately, rate_per_night, total_amount, deposit_amount, deposit_paid,
        payment_status, payment_method, payment_ref, amount_paid, room_type_id,
        rate_plan_id, rate_plan_name, discount_type, discount_value, discount_amount, discount_reason, discount_scope,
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
        status, booking_source, open_stay, group_id, pay_separately, rate_per_night, total_amount, deposit_amount, deposit_paid,
        payment_status, payment_method, payment_ref, amount_paid, room_type_id,
        rate_plan_id, rate_plan_name, discount_type, discount_value, discount_amount, discount_reason, discount_scope,
        adults, children, special_requests, notes, cancel_reason, cancelled_at, created_at, updated_at,
        guests!guest_id ( id, full_name, email, phone, nationality, id_type, id_number, category, loyalty_points ),
        rooms!room_id ( id, number, floor, room_types ( id, name, base_rate, amenities ) )`)
      .eq('org_id', orgId)
      .eq('id', id)
      .single();

    if (error || !data) throw new AppError('Reservation not found.', 404);
    return data;
  };

  export const createReservation = async (orgId, payload, createdBy, opts = {}) => {
    // opts.historical: a stay that is already over. Today's room state (blocked / out of order) is irrelevant;
    // only whether the room was taken by another stay on those dates matters.
    const { guest_id, room_id, check_in_date,
            adults, children, booking_source, deposit_amount,
            special_requests, notes } = payload;
    // No check-out date = open stay: the room is held and nights are charged daily until check-out
    const check_out_date = payload.check_out_date || null;
    let { rate_per_night } = payload;

    const { data: guest } = await supabase
      .from('guests').select('id, category').eq('org_id', orgId).eq('id', guest_id).single();

    if (!guest) throw new AppError('Guest not found.', 404);
    if (guest.category === 'blacklisted') throw new AppError('Guest is blacklisted.', 403);

    if (room_id) {
      let dupQ = supabase
        .from('reservations')
        .select('id, reservation_no')
        .eq('org_id', orgId)
        .eq('guest_id', guest_id)
        .eq('room_id', room_id)
        .in('status', ['confirmed', 'checked_in'])
        .or(`check_out_date.is.null,check_out_date.gt.${toYmd(check_in_date)}`)
        .limit(1);
      if (check_out_date) dupQ = dupQ.lt('check_in_date', toYmd(check_out_date));
      const { data: dup } = await dupQ;

      if (dup?.length > 0) throw new AppError(`Reservation already exists: ${dup[0].reservation_no}`, 409);
    }

    // Another stay added to an existing booking (see getGroup / payGroup).
    //   same guest       → another room for the same person: one account, one bill.
    //   different guest  → 'host': charged to the host's account unless stated otherwise;
    //                      'introducer': the guest has their own name and pays their own bill.
    let groupId = null, groupSource = null, newGroupRow = null, paySeparately = false;
    if (payload.group_with) {
      const { data: src } = await supabase
        .from('reservations').select('id, guest_id, group_id, status')
        .eq('org_id', orgId).eq('id', payload.group_with).single();
      if (!src) throw new AppError('The reservation to add this room to was not found.', 404);
      if (![RESERVATION_STATUS.CONFIRMED, RESERVATION_STATUS.CHECKED_IN].includes(src.status))
        throw new AppError('Rooms can only be added to a confirmed or in-house reservation.', 409);
      groupSource = src;
      groupId     = src.group_id || randomUUID();

      const existing = src.group_id ? await loadGroupRow(orgId, src.group_id) : null;
      const kind  = existing?.kind
        || (src.guest_id === guest_id ? 'host' : (payload.group_kind === 'introducer' ? 'introducer' : 'host'));
      const payer = existing ? existing.payer_guest_id : src.guest_id;
      if (!existing) newGroupRow = { id: groupId, org_id: orgId, kind, payer_guest_id: payer, created_by: createdBy || null };

      paySeparately = guest_id === payer ? false
        : (typeof payload.pay_separately === 'boolean' ? payload.pay_separately : kind === 'introducer');
    }

    // Auto-group: the same guest booking more rooms for the same check-in date is one party
    // (e.g. a host who brings 4 guests on one day and books 4 rooms under their own name).
    // They share one group, so billing and the invoice are combined. A booking on another
    // day starts a new group. Send auto_group:false to opt out.
    if (!payload.group_with && payload.auto_group !== false && guest_id && check_in_date) {
      const { data: sameDay } = await supabase
        .from('reservations').select('id, guest_id, group_id, status')
        .eq('org_id', orgId).eq('guest_id', guest_id).eq('check_in_date', toYmd(check_in_date))
        .in('status', [RESERVATION_STATUS.CONFIRMED, RESERVATION_STATUS.CHECKED_IN, RESERVATION_STATUS.CHECKED_OUT])
        .order('created_at', { ascending: true });
      const first = (sameDay || []).find(r => r.group_id) || (sameDay || [])[0];
      if (first) {
        groupSource = first;
        groupId     = first.group_id || randomUUID();
        const existing = first.group_id ? await loadGroupRow(orgId, first.group_id) : null;
        const payer    = existing ? existing.payer_guest_id : guest_id;
        if (!existing) newGroupRow = { id: groupId, org_id: orgId, kind: 'host', payer_guest_id: payer, created_by: createdBy || null };
        paySeparately = guest_id === payer ? false : !!existing && existing.kind === 'introducer';
      }
    }

    let resolvedRoomTypeId = payload.room_type_id || null;

    if (room_id) {
      const { data: room } = await supabase
        .from('rooms').select('id, type_id, is_blocked')
        .eq('org_id', orgId).eq('id', room_id).single();

      if (!room) throw new AppError('Room not found.', 404);
      if (room.is_blocked && !opts.historical) throw new AppError('Room is blocked.', 409);
      resolvedRoomTypeId = room.type_id;

      const available = await checkRoomAvailability(orgId, room_id, check_in_date, check_out_date, null, !!opts.historical);
      if (!available) throw new AppError('Room not available for selected dates.', 409);
    }

    const nights = check_out_date ? getNightCount(check_in_date, check_out_date) : 0;

    // Rate plan: when chosen, the plan's rate is authoritative (never trust a client-sent rate)
    const ratePlan = await resolveRatePlan(orgId, resolvedRoomTypeId, payload.rate_plan_id);
    if (ratePlan) rate_per_night = ratePlan.base_rate;
    // A rate plan's price already is the discount: no extra discount on top of it
    if (ratePlan && payload.discount_type && Number(payload.discount_value) > 0)
      throw new AppError('Discounts cannot be applied to a rate-plan booking. Use the standard rate to apply one.', 422);

    // Optional discount (permission is enforced in the controller)
    const discountType  = payload.discount_type  || null;
    const discountValue = discountType ? Number(payload.discount_value) || 0 : null;
    // per_night: comes off every night.  total: one amount off the whole bill.
    // Open stays are always per night; an API call that sends no scope keeps the old 'total' behaviour.
    const discountScope = !check_out_date ? 'per_night' : (payload.discount_scope === 'per_night' ? 'per_night' : 'total');
    // Open stay: there is no stay total, so the discount is per night (each night is still charged at
    // the full rate on the folio, with the discount shown as its own line beside it).
    const { gross, discount_amount, net } = !check_out_date
      ? { gross: 0, discount_amount: calcDiscount(rate_per_night, discountType, discountValue), net: 0 }
      : priceStay({
          rate: rate_per_night, nights, discount_type: discountType, discount_value: discountValue,
          discount_scope: discountScope,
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
        open_stay:       !check_out_date,   // started with no end date: charged nightly, discount (if any) is per night
        group_id:        groupId,
        pay_separately:  paySeparately,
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
        discount_scope:  discount_amount > 0 ? discountScope : null,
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
    if (newGroupRow)
      await supabase.from('booking_groups').upsert(newGroupRow, { onConflict: 'id' });
    if (groupSource && !groupSource.group_id)
      await supabase.from('reservations').update({ group_id: groupId }).eq('org_id', orgId).eq('id', groupSource.id);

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

      if (checkOut && toYmd(checkOut) <= toYmd(checkIn))
        throw new AppError('Check-out date must be after check-in date.', 422);

      if (roomId) {
        const available = await checkRoomAvailability(orgId, roomId, checkIn, checkOut, id);
        if (!available) throw new AppError('Room not available for selected dates.', 409);
      }

      if (checkOut && (payload.check_in_date || payload.check_out_date || payload.rate_per_night)) {
        const nights = getNightCount(checkIn, checkOut);
        const rate   = payload.rate_per_night || reservation.rate_per_night;
        if (reservation.open_stay) {
          // A stay that started open keeps a per-night discount (discount_amount is per night)
          const perNight = calcDiscount(rate, reservation.discount_type, reservation.discount_value);
          payload.total_amount    = (rate - perNight) * nights;
          payload.discount_amount = perNight;
        } else {
          // keep the discount (percent re-derived, fixed capped) when dates change
          const { discount_amount, net } = priceStay({
            rate, nights,
            discount_type:  reservation.discount_type,
            discount_value: reservation.discount_value,
            discount_scope: reservation.discount_scope,
          });
          payload.total_amount     = net;
          payload.discount_amount  = discount_amount;
        }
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

    // Open stay (no check-out date): nothing is charged up-front — night audit adds each night
    const isOpen = !reservation.check_out_date;
    const nights = isOpen ? 0 : getNightCount(reservation.check_in_date, reservation.check_out_date);
    if (isOpen && payment_mode === 'full')
      throw new AppError('Full payment needs a check-out date. Collect a part-payment now, or pay later.', 400);
    // Net of any discount: this is what the guest actually owes for the room
    const { gross: grossDue, discount_amount: discountAmt, net: totalDue } = priceStay({
      rate: reservation.rate_per_night, nights,
      discount_type:  reservation.discount_type,
      discount_value: reservation.discount_value,
      discount_scope: reservation.discount_scope,
    });
    const perNightOff = (reservation.discount_scope === 'per_night' && nights > 0) ? Math.round(discountAmt / nights) : 0;
    const depositCredit = reservation.deposit_paid ? (reservation.deposit_amount || 0) : 0;

    // Deposit already counts toward the bill, so 'full' = net total minus deposit
    if (payment_mode === 'full' && paid_amount + depositCredit < totalDue)
      throw new AppError(`Full payment requires ${Math.max(0, totalDue - depositCredit)}. Received ${paid_amount}.`, 400);

    // Determine payment_status from what was collected
    const newAmountPaid = paid_amount + depositCredit;
    const newPaymentStatus =
      (payment_mode === 'pay_later' || isOpen) ? 'pending' :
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
    if (!isOpen) await supabase.from('folio_items').insert({
      org_id:      orgId,
      folio_id:    folio.id,
      department:  'room',
      description: `Room ${reservation.rooms.number} — ${nights} night${nights > 1 ? 's' : ''} @ ${reservation.rate_per_night}`
        + (reservation.rate_plan_name ? ` [${reservation.rate_plan_name}]` : '')
        + (discountAmt > 0 ? ` less discount ${discountAmt}${perNightOff > 0 ? ` (${perNightOff}/night)` : ''}${reservation.discount_reason ? ` (${reservation.discount_reason})` : ''}` : ''),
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
    if (!reservation.check_out_date)
      throw new AppError('This stay has no check-out date yet. Set one instead of extending.', 409);

    const oldCheckOut = reservation.check_out_date;
    if (new Date(new_check_out_date) <= new Date(oldCheckOut))
      throw new AppError('New check-out date must be after current check-out date.', 400);

    // Check room availability for the extension period
    const available = await checkRoomAvailability(orgId, reservation.rooms.id, oldCheckOut, new_check_out_date, id);
    if (!available) throw new AppError('Room not available for the extension period.', 409);

    const extraNights  = getNightCount(oldCheckOut, new_check_out_date);
    const grossExtra   = extraNights * reservation.rate_per_night;
    // A percentage discount and a per-night fixed discount carry over to the extra nights.
    // A fixed discount off the whole bill was agreed for the original stay only, so it doesn't.
    const extraDiscount = reservation.discount_type === 'percent'
      ? calcDiscount(grossExtra, 'percent', reservation.discount_value)
      : (reservation.discount_type === 'fixed' && reservation.discount_scope === 'per_night')
        ? stayDiscount({ gross: grossExtra, nights: extraNights, type: 'fixed',
            value: Math.min(reservation.rate_per_night, reservation.discount_value || 0), scope: 'per_night' })
        : 0;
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

  // total_visits was never incremented anywhere: count one visit per completed stay.
  const bumpGuestVisits = async (orgId, guestId) => {
    if (!guestId) return;
    const { data: g } = await supabase.from('guests').select('total_visits')
      .eq('org_id', orgId).eq('id', guestId).maybeSingle();
    if (!g) return;
    await supabase.from('guests').update({ total_visits: (g.total_visits || 0) + 1 })
      .eq('org_id', orgId).eq('id', guestId);
  };

  export const checkOut = async (orgId, id, checkedOutBy) => {
    const reservation = await getReservationById(orgId, id);

    if (reservation.status !== RESERVATION_STATUS.CHECKED_IN)
      throw new AppError(`Cannot check out reservation with status: ${reservation.status}.`, 409);

    let { data: folio } = await supabase
      .from('folios').select('id, balance, status')
      .eq('org_id', orgId).eq('reservation_id', id).eq('status', 'open').single();

    // Open stay (no check-out date): bring the folio up to date with any nights night audit
    // hasn't posted yet, then record today as the real departure date.
    const isOpen = !reservation.check_out_date;
    let openStayUpdate = {};
    if (isOpen) {
      const { data: cfg } = await supabase.from('hotel_config').select('timezone').eq('org_id', orgId).maybeSingle();
      const today   = todayInTz(cfg?.timezone);
      const inYmd   = toYmd(reservation.check_in_date);
      let roomTotal = 0;
      if (folio) {
        roomTotal = await postMissingNights(orgId, folio.id, reservation, today, checkedOutBy);
        ({ data: folio } = await supabase
          .from('folios').select('id, balance, status')
          .eq('org_id', orgId).eq('reservation_id', id).eq('status', 'open').single());
      }
      openStayUpdate = {
        check_out_date: today < inYmd ? inYmd : today,
        ...(folio ? { total_amount: roomTotal } : {}),
      };
    }

    // A guest may leave with the bill unsettled (e.g. the host who booked for them will clear it later).
    // The folio then stays open so the payment can still be recorded, and an invoice can be printed.
    const balanceDue = folio?.balance > 0 ? folio.balance : 0;

    const { data, error } = await supabase
      .from('reservations')
      .update({ status: RESERVATION_STATUS.CHECKED_OUT, actual_check_out: new Date().toISOString(), payment_status: balanceDue > 0 ? 'pending' : 'paid', ...openStayUpdate })
      .eq('org_id', orgId).eq('id', id).select().single();

    if (error) throw new AppError('Failed to process check-out.', 500);

    // The vacated room becomes dirty and lands on the Housekeeping page as a check-out clean
    if (reservation.rooms?.id) {
      await supabase.from('rooms').update({ status: ROOM_STATUS.DIRTY })
        .eq('org_id', orgId).eq('id', reservation.rooms.id);
      await ensureCleaningTask(orgId, reservation.rooms.id, { taskType: 'checkout_clean', notes: 'Guest checked out' });
    }

    if (folio && balanceDue === 0)
      await supabase.from('folios')
        .update({ status: 'closed', closed_at: new Date().toISOString(), closed_by: checkedOutBy })
        .eq('org_id', orgId).eq('id', folio.id);

    await bumpGuestVisits(orgId, reservation.guest_id);

    auditUpdate(orgId, checkedOutBy, 'reservations', id, { status: 'checked_in' }, { status: 'checked_out', ...(balanceDue > 0 ? { unsettled_balance: balanceDue } : {}) });
    return {
      ...data,
      folio_id:    folio?.id || null,
      balance_due: balanceDue,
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
      let gross = 0;
      let stayNights = 0;
      if (!reservation.check_out_date) {
        // open stay: nights are charged daily at the new rate, there is no fixed total
      } else if (isInHouse) {
        // Already-consumed nights keep the old rate; remaining nights use the new one
        const usedNights      = Math.max(0, getNightCount(reservation.check_in_date, fromDate));
        const remainingNights = getNightCount(fromDate, reservation.check_out_date);
        gross = reservation.rate_per_night * usedNights + newRate * remainingNights;
        stayNights = usedNights + remainingNights;
      } else {
        stayNights = getNightCount(reservation.check_in_date, reservation.check_out_date);
        gross = newRate * stayNights;
      }
      // keep any discount (percent re-derived, fixed capped; per-night fixed stays per night)
      const dAmt = stayDiscount({ gross, nights: stayNights, type: reservation.discount_type,
        value: reservation.discount_value, scope: reservation.discount_scope });
      update.total_amount    = gross - dAmt;
      update.discount_amount = dAmt;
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
        if (old_room_status === ROOM_STATUS.DIRTY)
          await ensureCleaningTask(orgId, oldRoom.id, { taskType: 'checkout_clean', notes: `Guest moved to Room ${newRoom.number}` });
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
    const { check_in_date, check_out_date, paid_amount = 0, payment_method = 'cash' } = payload;

    const { data: cfg } = await supabase.from('hotel_config').select('timezone').eq('org_id', orgId).maybeSingle();
    const today    = todayInTz(cfg?.timezone);
    const inYmd    = toYmd(check_in_date);
    const outYmd   = check_out_date ? toYmd(check_out_date) : null;

    if (inYmd >= today)
      throw new AppError('Back-dated entries need a check-in date before today. For a check-in today or later, create a normal reservation.', 422);
    if (!payload.room_id)
      throw new AppError('Select the room the guest stayed in.', 422);

    const completed = !!outYmd && outYmd <= today;   // no check-out date = still staying

    // Reuse normal creation (guest/room checks, availability, rate plan, discount maths)
    const created = await createReservation(orgId, payload, userId, { historical: completed });
    const stamp = (d, hour) => `${toYmd(d)}T${hour}:00:00.000Z`;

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
        discount_scope: created.discount_scope,
      });
      const paid   = Math.min(paid_amount, net);
      const inAt   = stamp(check_in_date, '12');
      const outAt  = stamp(check_out_date, '11');

      const { data: room } = await supabase.from('rooms').select('number').eq('id', created.room_id).single();

      const { data: folio, error: folioErr } = await supabase
        .from('folios')
        .insert({ org_id: orgId, reservation_id: created.id, guest_id: created.guest_id,
                  status: 'open' })   // recalcFolioTotals (below) closes it only if fully paid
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
          status: 'completed', notes: 'Back-dated entry', received_by: userId,
          received_at: outAt, created_at: outAt,   // dated to the stay so reports/dashboard count it on the right day
        });
      }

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

      // Now that the stay is checked out: totals, and the folio closes only if nothing is owed
      const totals = await recalcFolioTotals(orgId, folio.id);
      if (totals.balance <= 0)
        await supabase.from('folios').update({ closed_at: outAt, closed_by: userId })
          .eq('org_id', orgId).eq('id', folio.id);
      await bumpGuestVisits(orgId, created.guest_id);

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
  // Delegates to folioService so the reservation's payment status / amount paid stay in sync.
  const recalcFolioTotals = (orgId, folioId) => recalcAndSyncFolio(orgId, folioId);

  // ── Apply / change / remove a discount ───────────────────────────────────────
  // Works on confirmed reservations (just updates the booking) and on checked-in
  // stays (also reduces the room charge on the open folio so the guest pays less).
  //   discount_type 'none' removes any discount.
  export const applyDiscount = async (orgId, id, { discount_type, discount_value, discount_scope, reason }, appliedBy = null) => {
    const reservation = await getReservationById(orgId, id);

    if (![RESERVATION_STATUS.CONFIRMED, RESERVATION_STATUS.CHECKED_IN].includes(reservation.status))
      throw new AppError('Discounts can only be changed on confirmed or in-house reservations.', 409);
    // Rate-plan bookings carry their discount in the rate itself (an older manual discount can still be removed)
    if (reservation.rate_plan_id && !reservation.discount_type && discount_type !== 'none')
      throw new AppError('Discounts cannot be applied to a rate-plan booking.', 409);
    // Open stay (started with no check-out date): the discount is agreed per night and can be set or
    // changed at any time, before arrival or mid-stay. Each night stays charged at the full rate on the
    // folio, with the discount posted as its own line, so the real price is visible every day.
    if (!reservation.check_out_date || reservation.open_stay) {
      const oType  = discount_type === 'none' ? null : discount_type;
      const oValue = oType ? Number(discount_value) || 0 : null;
      if (oType === 'percent' && oValue > 100) throw new AppError('Percentage discount cannot exceed 100%.', 422);

      const perNight = calcDiscount(reservation.rate_per_night, oType, oValue);
      if (perNight > 0 && !String(reason || '').trim())
        throw new AppError('A reason is required when applying a discount.', 422);

      if (reservation.status === RESERVATION_STATUS.CHECKED_IN) {
        const { data: folio } = await supabase
          .from('folios').select('id, status')
          .eq('org_id', orgId).eq('reservation_id', id).eq('status', 'open').maybeSingle();
        if (!folio) throw new AppError('No open folio found for this stay.', 409);
        await syncOpenStayDiscount(orgId, folio.id, reservation, perNight, oType, oValue, reason, appliedBy);
      }

      const { data: updated, error: upErr } = await supabase
        .from('reservations')
        .update({
          discount_type:   perNight > 0 ? oType  : null,
          discount_value:  perNight > 0 ? oValue : null,
          discount_amount: perNight,                       // per night for open stays
          discount_scope:  perNight > 0 ? 'per_night' : null,
          discount_reason: perNight > 0 ? String(reason).trim() : null,
          discount_by:     perNight > 0 ? appliedBy : null,
        })
        .eq('org_id', orgId).eq('id', id).select().single();
      if (upErr) throw new AppError('Failed to apply discount.', 500);

      auditUpdate(orgId, appliedBy, 'reservations', id,
        { discount_per_night: reservation.discount_amount || 0 },
        { discount_type: oType, discount_value: oValue, discount_per_night: perNight, reason: reason || null });
      return updated;
    }

    const isInHouse = reservation.status === RESERVATION_STATUS.CHECKED_IN;
    const nights    = getNightCount(reservation.check_in_date, reservation.check_out_date);
    const type      = discount_type === 'none' ? null : discount_type;
    const value     = type ? Number(discount_value) || 0 : null;
    const scope     = discount_scope === 'per_night' ? 'per_night' : 'total';

    if (type === 'percent' && value > 100) throw new AppError('Percentage discount cannot exceed 100%.', 422);

    const { gross, discount_amount: newDiscount, net } = priceStay({
      rate: reservation.rate_per_night, nights, discount_type: type, discount_value: value, discount_scope: scope,
    });
    if (newDiscount > 0 && !String(reason || '').trim())
      throw new AppError('A reason is required when applying a discount.', 422);

    const oldDiscount = reservation.discount_amount || 0;
    const delta       = newDiscount - oldDiscount;   // >0 = guest now owes less

    const update = {
      discount_type:   newDiscount > 0 ? type  : null,
      discount_value:  newDiscount > 0 ? value : null,
      discount_amount: newDiscount,
      discount_scope:  newDiscount > 0 ? scope : null,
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

  // ── Goodwill discount at check-out ───────────────────────────────────────────
  // A one-off discount off what the guest still owes, e.g. the bill came as a surprise and the hotel
  // wants to keep their goodwill. It is posted to the open folio as its own negative line, so it sits
  // beside any agreed discount (per night or off the total) instead of replacing it, and works for
  // open stays too. percent → % of the balance due; fixed → kobo off the balance due.
  export const applyGoodwillDiscount = async (orgId, id, { discount_type, discount_value, reason }, appliedBy = null) => {
    const reservation = await getReservationById(orgId, id);
    if (reservation.status !== RESERVATION_STATUS.CHECKED_IN)
      throw new AppError('A goodwill discount can only be given to an in-house guest, before check-out.', 409);
    if (!['percent', 'fixed'].includes(discount_type))
      throw new AppError('Choose a percentage or a fixed amount.', 422);
    if (!String(reason || '').trim())
      throw new AppError('A reason is required when applying a discount.', 422);
    const value = Number(discount_value) || 0;
    if (discount_type === 'percent' && value > 100) throw new AppError('Percentage discount cannot exceed 100%.', 422);

    const { data: folio } = await supabase
      .from('folios').select('id, status, balance')
      .eq('org_id', orgId).eq('reservation_id', id).eq('status', 'open').maybeSingle();
    if (!folio) throw new AppError('No open folio found for this stay.', 409);

    const balance = folio.balance || 0;
    if (balance <= 0) throw new AppError('There is nothing outstanding to discount.', 409);

    const amount = calcDiscount(balance, discount_type, value);
    if (amount <= 0) throw new AppError('Enter a discount greater than zero.', 422);

    const { error } = await supabase.from('folio_items').insert({
      org_id: orgId, folio_id: folio.id, department: 'room',
      description: `Goodwill discount (${discountLabel(discount_type, value, reason)})`,
      quantity: 1, unit_price: -amount, amount: -amount, tax_amount: 0, is_voided: false,
      posted_by: appliedBy, posted_at: new Date().toISOString(),
    });
    if (error) throw new AppError('Failed to apply the discount.', 500);
    await recalcFolioTotals(orgId, folio.id);

    auditUpdate(orgId, appliedBy, 'reservations', id, { folio_balance: balance },
      { goodwill_discount: amount, discount_type, discount_value: value, reason: String(reason).trim(), folio_balance: balance - amount });

    return { amount, balance_before: balance, balance_after: balance - amount };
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

  export const markPaymentReceived = async (orgId, id, { payment_status = 'paid', payment_ref, received_at } = {}, receivedBy = null) => {
    const reservation = await getReservationById(orgId, id);

    if (!['pending', 'pending_transfer'].includes(reservation.payment_status))
      throw new AppError('Payment is already marked as received or refunded.', 409);

    // "Paid" must be backed by money on the folio, otherwise revenue and billing never see it.
    if (payment_status === 'paid') {
      const { data: folio } = await supabase.from('folios').select('id, balance')
        .eq('org_id', orgId).eq('reservation_id', id).neq('status', 'voided').maybeSingle();
      if (folio && folio.balance > 0) {
        const methods = ['cash', 'card', 'bank_transfer', 'mobile_money', 'other'];
        const method  = methods.includes(reservation.payment_method) ? reservation.payment_method : 'cash';
        // A stay entered after it was over (a back-dated entry) was paid on its check-out day, not today
        const entered  = String(reservation.created_at || '').slice(0, 10);
        const backDated = reservation.check_out_date && entered && entered > reservation.check_out_date;
        const stamp = await resolveReceivedAt(orgId, received_at || (backDated ? reservation.check_out_date : null));
        const { error: payErr } = await supabase.from('payments').insert({
          org_id: orgId, folio_id: folio.id, amount: folio.balance, method, status: 'completed',
          gateway_ref: payment_ref || null, notes: 'Marked as paid', received_by: receivedBy,
          received_at: stamp, created_at: stamp,
        });
        if (payErr) throw new AppError('Failed to record the payment.', 500);
        await recalcFolioTotals(orgId, folio.id);
      }
    }

    const update = { payment_status };
    if (payment_ref) update.payment_ref = payment_ref;

    const { data, error } = await supabase
      .from('reservations')
      .update(update)
      .eq('org_id', orgId).eq('id', id).select().single();

    if (error) throw new AppError('Failed to update payment status.', 500);
    return data;
  };

  // ── Open stays: catch-up nights ──────────────────────────────────────────────
  // Posts a room charge for every night from check-in up to (not including) `untilYmd`
  // that night audit hasn't already put on the folio. Same description format as night
  // audit, so audit's own duplicate guard recognises these. Returns the folio's total
  // room charges afterwards.
  const postMissingNights = async (orgId, folioId, reservation, untilYmd, userId) => {
    const rate = reservation.rate_per_night || 0;

    const { data: items } = await supabase
      .from('folio_items').select('description, amount')
      .eq('org_id', orgId).eq('folio_id', folioId).eq('department', 'room').eq('is_voided', false);

    const posted = new Set();
    let total = 0;
    for (const it of items || []) {
      total += it.amount || 0;
      const m = /Room charge — (\d{4}-\d{2}-\d{2})/.exec(it.description || '');
      if (m) posted.add(m[1]);
    }

    if (rate > 0) {
      const perNight = reservation.open_stay
        ? calcDiscount(rate, reservation.discount_type, reservation.discount_value) : 0;
      const rows = [];
      for (let d = toYmd(reservation.check_in_date); d < untilYmd; d = addDaysYmd(d, 1)) {
        if (posted.has(d)) continue;
        if (perNight > 0)
          rows.push({
            org_id: orgId, folio_id: folioId, department: 'room',
            description: `Discount — ${d} (${discountLabel(reservation.discount_type, reservation.discount_value, reservation.discount_reason)})`,
            quantity: 1, unit_price: -perNight, amount: -perNight, tax_amount: 0, is_voided: false,
            posted_by: userId, posted_at: new Date(`${d}T23:59:00`).toISOString(),
          });
        total -= perNight;
        rows.push({
          org_id: orgId, folio_id: folioId, department: 'room',
          description: `Room charge — ${d} (Open stay)`,
          quantity: 1, unit_price: rate, amount: rate, tax_amount: 0, is_voided: false,
          posted_by: userId, posted_at: new Date(`${d}T23:59:00`).toISOString(),
        });
        total += rate;
      }
      if (rows.length) {
        const { error } = await supabase.from('folio_items').insert(rows);
        if (error) throw new AppError('Failed to post outstanding nights to the folio.', 500);
        await recalcFolioTotals(orgId, folioId);
      }
    }
    return total;
  };

  // ── Owner / no-charge use ────────────────────────────────────────────────────
  // The owner puts someone in a room and is not paying for it. The room is blocked out as
  // in use from today: a real checked-in stay (so availability, housekeeping, check-out and
  // reports all keep working) at a zero rate, so night audit never charges for it.
  // An open folio is still created so anything the guest buys can be posted and settled.
  // check_out_date is optional — leave it blank until the guest actually leaves.
  export const createOwnerUse = async (orgId, payload, userId) => {
    const { guest_id, room_id, adults, children, notes } = payload;
    const check_out_date = payload.check_out_date || null;

    const { data: cfg } = await supabase.from('hotel_config').select('timezone').eq('org_id', orgId).maybeSingle();
    const today = todayInTz(cfg?.timezone);
    if (check_out_date && toYmd(check_out_date) <= today)
      throw new AppError('Check-out date must be after today.', 422);

    const { data: guest } = await supabase
      .from('guests').select('id, full_name, category').eq('org_id', orgId).eq('id', guest_id).single();
    if (!guest) throw new AppError('Guest not found.', 404);
    if (guest.category === 'blacklisted') throw new AppError('Guest is blacklisted.', 403);

    const { data: room } = await supabase
      .from('rooms').select('id, number, type_id, status, is_blocked')
      .eq('org_id', orgId).eq('id', room_id).single();
    if (!room) throw new AppError('Room not found.', 404);
    if (room.is_blocked) throw new AppError('Room is blocked.', 409);
    if ([ROOM_STATUS.OUT_OF_ORDER, ROOM_STATUS.MAINTENANCE].includes(room.status))
      throw new AppError(`Room ${room.number} is ${room.status.replace(/_/g, ' ')} and cannot be used.`, 409);
    if (room.status === ROOM_STATUS.OCCUPIED)
      throw new AppError(`Room ${room.number} is already in use.`, 409);

    const available = await checkRoomAvailability(orgId, room_id, today, check_out_date);
    if (!available)
      throw new AppError(check_out_date
        ? 'This room has a booking that overlaps these dates.'
        : 'This room has a booking coming up. Set a check-out date before it, or use another room.', 409);

    const { data: reservation, error } = await supabase
      .from('reservations')
      .insert({
        org_id: orgId, guest_id, room_id, room_type_id: room.type_id,
        check_in_date: today, check_out_date,
        adults: adults || 1, children: children || 0,
        status: RESERVATION_STATUS.CHECKED_IN,
        actual_check_in: new Date().toISOString(),
        booking_source: 'owner_use',
        rate_per_night: 0, total_amount: 0, discount_amount: 0,
        deposit_amount: 0, deposit_paid: false,
        amount_paid: 0, payment_status: 'paid',
        notes: notes || null,
        created_by: userId,
      })
      .select().single();
    if (error) throw new AppError('Failed to mark the room in use.', 500);

    const { data: folio, error: folioErr } = await supabase
      .from('folios')
      .insert({ org_id: orgId, reservation_id: reservation.id, guest_id, status: 'open' })
      .select().single();
    if (folioErr) {
      await supabase.from('reservations').delete().eq('org_id', orgId).eq('id', reservation.id);
      throw new AppError('Failed to open a folio for this stay.', 500);
    }

    await supabase.from('rooms').update({ status: ROOM_STATUS.OCCUPIED })
      .eq('org_id', orgId).eq('id', room_id);

    auditCreate(orgId, userId, 'reservations', reservation.id, {
      reservation_no: reservation.reservation_no, owner_use: true, guest_id, room_id,
      check_in_date: today, check_out_date, notes: notes || null,
    });

    return { ...reservation, folio_id: folio.id, guest_name: guest.full_name, room_number: room.number };
  };

  // ── Open-stay discount on the folio ─────────────────────────────────────────
  // Sets the per-night discount on every night already charged: each night keeps its full-rate
  // "Room charge" line and gets (or has updated) a "Discount" line beside it. A discount removed or
  // reduced later is applied the same way, so changes along the stay are retroactive, like on a
  // fixed-date stay. Nights charged afterwards (night audit / check-out) pick the discount up themselves.
  const syncOpenStayDiscount = async (orgId, folioId, reservation, perNight, type, value, reason, userId) => {
    const { data: items } = await supabase
      .from('folio_items').select('id, description')
      .eq('org_id', orgId).eq('folio_id', folioId).eq('department', 'room').eq('is_voided', false);

    const nights = new Set();
    const credits = {};
    for (const it of items || []) {
      const c = /^Discount — (\d{4}-\d{2}-\d{2})/.exec(it.description || '');
      if (c) { credits[c[1]] = it; continue; }
      const r = /Room charge — (\d{4}-\d{2}-\d{2})/.exec(it.description || '');
      if (r) nights.add(r[1]);
    }

    const now = new Date().toISOString();
    for (const d of nights) {
      const existing = credits[d];
      const description = `Discount — ${d} (${discountLabel(type, value, reason)})`;
      if (perNight > 0 && existing) {
        await supabase.from('folio_items')
          .update({ description, unit_price: -perNight, amount: -perNight }).eq('id', existing.id);
      } else if (perNight > 0) {
        await supabase.from('folio_items').insert({
          org_id: orgId, folio_id: folioId, department: 'room', description,
          quantity: 1, unit_price: -perNight, amount: -perNight, tax_amount: 0, is_voided: false,
          posted_by: userId, posted_at: new Date(`${d}T23:59:00`).toISOString(),
        });
      } else if (existing) {
        await supabase.from('folio_items')
          .update({ is_voided: true, void_reason: 'Discount removed', voided_at: now }).eq('id', existing.id);
      }
    }
    await recalcFolioTotals(orgId, folioId);
  };

  // ── Stays booked together ───────────────────────────────────────────────────
  // Each room keeps its own reservation and folio (rates, room changes, housekeeping and
  // availability all work per room). A booking group ties them to one person in charge:
  //   host        – the group's stays are charged to the host's account and share one bill / invoice
  //   introducer  – the guests are on the system under their own names and pay their own bills
  // Either way a stay can be moved on or off the group bill with pay_separately.

  export const getGroup = async (orgId, id) => {
    const res = await getReservationById(orgId, id);
    if (!res.group_id) return { group_id: null, kind: null, payer: null, members: [], combined_balance: 0 };

    const { data: members, error } = await supabase
      .from('reservations')
      .select('id, reservation_no, status, guest_id, check_in_date, check_out_date, open_stay, pay_separately, total_amount, rooms!room_id(number), guests!guest_id(id, full_name, phone)')
      .eq('org_id', orgId).eq('group_id', res.group_id)
      .in('status', [RESERVATION_STATUS.CONFIRMED, RESERVATION_STATUS.CHECKED_IN, RESERVATION_STATUS.CHECKED_OUT])
      .order('check_in_date').order('reservation_no');
    if (error) throw new AppError('Failed to load the booking group.', 500);

    const ids = (members || []).map(m => m.id);
    const { data: folios } = await supabase
      .from('folios').select('id, reservation_id, status, total_charges, total_payments, balance')
      .eq('org_id', orgId).in('reservation_id', ids);
    const byRes = Object.fromEntries((folios || []).map(f => [f.reservation_id, f]));

    const out = (members || []).map(m => ({
      id: m.id, reservation_no: m.reservation_no, status: m.status,
      room_number: m.rooms?.number || null,
      guest: m.guests ? { id: m.guests.id, full_name: m.guests.full_name } : null,
      check_in_date: m.check_in_date, check_out_date: m.check_out_date, open_stay: m.open_stay,
      pay_separately: !!m.pay_separately,
      folio: byRes[m.id] || null,           // null until the guest checks in
    }));

    // Groups made before booking_groups existed have no row: they are host groups led by the first guest
    const row     = await loadGroupRow(orgId, res.group_id);
    const payerId = row ? row.payer_guest_id : (members?.[0]?.guest_id || null);
    let payer = out.find(m => m.guest?.id === payerId)?.guest || null;
    if (!payer && payerId) {
      const { data: g } = await supabase.from('guests').select('id, full_name, phone')
        .eq('org_id', orgId).eq('id', payerId).maybeSingle();
      payer = g || null;
    }

    const onBill = out.filter(m => !m.pay_separately && m.folio && m.folio.status !== 'voided');
    const combined = onBill
      .filter(m => m.folio.status === 'open' && m.folio.balance > 0)
      .reduce((s, m) => s + m.folio.balance, 0);

    return {
      group_id: res.group_id, kind: row?.kind || 'host', payer, members: out,
      combined_balance: combined,
      combined_charges: onBill.reduce((s, m) => s + (m.folio.total_charges || 0), 0),
      combined_paid:    onBill.reduce((s, m) => s + (m.folio.total_payments || 0), 0),
    };
  };

  // Other stays that can join this one: in house or booked, and not already in a group.
  // Stays of the same guest come first (one person with several rooms).
  export const getGroupCandidates = async (orgId, id, search = '') => {
    const res = await getReservationById(orgId, id);
    const { data, error } = await supabase
      .from('reservations')
      .select('id, reservation_no, status, guest_id, check_in_date, check_out_date, guests!guest_id(id, full_name, phone), rooms!room_id(number)')
      .eq('org_id', orgId).neq('id', id).is('group_id', null)
      .in('status', [RESERVATION_STATUS.CONFIRMED, RESERVATION_STATUS.CHECKED_IN])
      .order('check_in_date').limit(200);
    if (error) throw new AppError('Failed to load stays to group with.', 500);

    const q = String(search || '').trim().toLowerCase();
    const rows = (data || [])
      .map(r => ({
        id: r.id, reservation_no: r.reservation_no, status: r.status,
        check_in_date: r.check_in_date, check_out_date: r.check_out_date,
        guest: r.guests ? { id: r.guests.id, full_name: r.guests.full_name } : null,
        room_number: r.rooms?.number || null,
        same_guest: !!res.guests?.id && r.guest_id === res.guests.id,
      }))
      .filter(r => !q || [r.guest?.full_name, r.room_number, r.reservation_no].some(v => String(v || '').toLowerCase().includes(q)));
    rows.sort((a, b) => Number(b.same_guest) - Number(a.same_guest));
    return rows.slice(0, 50);
  };

  // Tie existing stays together under one person in charge.
  //   kind 'host'        → every stay goes on payer's account (payer defaults to this stay's guest)
  //   kind 'introducer'  → each guest pays their own bill; payer is who brought them (may not be staying)
  export const createGroup = async (orgId, id, { kind = 'host', payer_guest_id, with: withIds = [] }, userId) => {
    const anchor = await getReservationById(orgId, id);
    const ids = [...new Set([id, ...withIds])];
    if (ids.length < 2) throw new AppError('Pick at least one other stay to group with.', 422);

    const { data: rows, error } = await supabase
      .from('reservations').select('id, reservation_no, guest_id, status, group_id, pay_separately')
      .eq('org_id', orgId).in('id', ids);
    if (error || (rows || []).length !== ids.length) throw new AppError('One or more of those stays were not found.', 404);

    const allowed = [RESERVATION_STATUS.CONFIRMED, RESERVATION_STATUS.CHECKED_IN, RESERVATION_STATUS.CHECKED_OUT];
    const unfit = rows.find(r => !allowed.includes(r.status));
    if (unfit) throw new AppError(`${unfit.reservation_no} is ${String(unfit.status).replace(/_/g, ' ')} and cannot be grouped.`, 409);
    const elsewhere = rows.find(r => r.group_id && r.group_id !== anchor.group_id);
    if (elsewhere) throw new AppError(`${elsewhere.reservation_no} is already in another booking group. Remove it from that group first.`, 409);

    const groupId  = anchor.group_id || randomUUID();
    const existing = anchor.group_id ? await loadGroupRow(orgId, anchor.group_id) : null;
    const gKind    = existing?.kind || kind;
    const payer    = existing ? existing.payer_guest_id
      : (payer_guest_id || (gKind === 'host' ? (anchor.guests?.id || null) : null));

    if (gKind === 'host' && !payer) throw new AppError('Choose who is paying for the group.', 422);
    if (payer && !existing) {
      const { data: g } = await supabase.from('guests').select('id').eq('org_id', orgId).eq('id', payer).maybeSingle();
      if (!g) throw new AppError('The person in charge of the group was not found.', 404);
    }

    if (!existing) {
      const { error: gErr } = await supabase.from('booking_groups')
        .upsert({ id: groupId, org_id: orgId, kind: gKind, payer_guest_id: payer, created_by: userId || null }, { onConflict: 'id' });
      if (gErr) throw new AppError('Failed to create the booking group.', 500);
    }

    const joining  = rows.filter(r => !r.group_id);
    const joinIds  = joining.map(r => r.id);
    // host: everyone on the host's bill. introducer: everyone except the introducer pays their own.
    const separate = gKind === 'introducer' ? joining.filter(r => r.guest_id !== payer).map(r => r.id) : [];
    if (joinIds.length) {
      await supabase.from('reservations').update({ group_id: groupId, pay_separately: false })
        .eq('org_id', orgId).in('id', joinIds);
      if (separate.length)
        await supabase.from('reservations').update({ pay_separately: true }).eq('org_id', orgId).in('id', separate);
    }

    auditUpdate(orgId, userId, 'reservations', id, {}, { group_created: groupId, kind: gKind, payer_guest_id: payer, stays: ids });
    return getGroup(orgId, id);
  };

  // Take a stay out of its group. A group of one is not a group, so it is dissolved when only one stay is left.
  export const removeFromGroup = async (orgId, id, userId) => {
    const res = await getReservationById(orgId, id);
    if (!res.group_id) throw new AppError('This reservation is not part of a group.', 409);

    await supabase.from('reservations').update({ group_id: null, pay_separately: false })
      .eq('org_id', orgId).eq('id', id);

    const { data: left } = await supabase.from('reservations').select('id')
      .eq('org_id', orgId).eq('group_id', res.group_id);
    if ((left || []).length < 2) {
      await supabase.from('reservations').update({ group_id: null, pay_separately: false })
        .eq('org_id', orgId).eq('group_id', res.group_id);
      await supabase.from('booking_groups').delete().eq('org_id', orgId).eq('id', res.group_id);
    }

    auditUpdate(orgId, userId, 'reservations', id, { group_id: res.group_id }, { group_id: null });
    return { removed: true };
  };

  // One payment for the whole group, shared out across the rooms' folios (earliest check-in first).
  // Rooms not yet checked in pay at their own check-in; pay_separately rooms are left out.
  export const payGroup = async (orgId, id, { amount, method, notes, received_at }, receivedBy) => {
    const receivedStamp = await resolveReceivedAt(orgId, received_at);
    const group = await getGroup(orgId, id);
    if (!group.group_id) throw new AppError('This reservation is not part of a group.', 409);

    const payable = group.members.filter(m =>
      !m.pay_separately && m.folio?.status === 'open' && m.folio.balance > 0);
    if (!payable.length) throw new AppError('Nothing is outstanding on this group.', 409);
    if (amount > group.combined_balance)
      throw new AppError('Payment exceeds the group\'s outstanding balance.', 409);

    const inserted = [];
    const allocations = [];
    let remaining = amount;
    try {
      for (const m of payable) {
        if (remaining <= 0) break;
        const part = Math.min(remaining, m.folio.balance);
        const { data: pay, error } = await supabase.from('payments').insert({
          org_id: orgId, folio_id: m.folio.id, amount: part, method,
          status: 'completed', received_by: receivedBy, received_at: receivedStamp, created_at: receivedStamp,
          notes: `Group payment${notes ? `: ${notes}` : ''} (${m.reservation_no})`,
        }).select().single();
        if (error) throw new AppError(`Failed to record payment: ${error.message}`, 500);
        inserted.push(pay.id);
        await recalcFolioTotals(orgId, m.folio.id);
        allocations.push({ reservation_id: m.id, reservation_no: m.reservation_no, room_number: m.room_number, amount: part });
        remaining -= part;
      }
    } catch (err) {
      // don't leave a half-recorded group payment behind
      if (inserted.length) {
        await supabase.from('payments').delete().eq('org_id', orgId).in('id', inserted);
        for (const m of payable) await recalcFolioTotals(orgId, m.folio.id);
      }
      throw err;
    }

    auditUpdate(orgId, receivedBy, 'reservations', id, {}, { group_payment: amount, method, allocations });
    return { amount, allocations };
  };