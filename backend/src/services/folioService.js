// src/services/folioService.js

import { supabase } from '../config/supabase.js';
import { AppError } from '../middleware/errorHandler.js';
import { CURRENCY } from '../config/constants.js';

const assembleFolio = async (orgId, folio) => {
  const [resResult, itemsResult, paymentsResult] = await Promise.all([
    supabase.from('reservations')
      .select('id, reservation_no, status, check_in_date, check_out_date, created_at, rate_per_night, total_amount, guest_id, room_id, group_id, pay_separately')
      .eq('org_id', orgId).eq('id', folio.reservation_id).single(),
    supabase.from('folio_items')
      .select('id, department, description, quantity, unit_price, amount, tax_amount, is_voided, void_reason, voided_at, posted_by, posted_at')
      .eq('org_id', orgId).eq('folio_id', folio.id).order('posted_at'),
    supabase.from('payments')
      .select('id, payment_no, amount, method, gateway, gateway_ref, status, received_by, notes, received_at, created_at')
      .eq('org_id', orgId).eq('folio_id', folio.id).order('created_at'),
  ]);

  let guest = null;
  if (resResult.data?.guest_id) {
    const { data: guestData } = await supabase
      .from('guests').select('id, full_name, email, phone')
      .eq('org_id', orgId).eq('id', resResult.data.guest_id).single();
    guest = guestData;
  }

  let room = null;
  if (resResult.data?.room_id) {
    const { data: roomData } = await supabase
      .from('rooms').select('id, number')
      .eq('org_id', orgId).eq('id', resResult.data.room_id).maybeSingle();
    room = roomData;
  }

  return {
    ...folio,
    reservation: resResult.data ? { ...resResult.data, guest, room } : null,
    folio_items: itemsResult.data  || [],
    payments:    paymentsResult.data || [],
  };
};

// Recompute the folio's stored totals from its items/payments, then push the result
// back to the reservation so the reservation's payment status and amount paid always
// match the folio (payments taken on the folio used to leave the reservation "Pending").
// Also keeps a checked-out folio open while money is still owed, and closes it once settled.
export const recalcFolioTotals = async (orgId, folioId) => {
  const [{ data: items }, { data: pays }, { data: folio }] = await Promise.all([
    supabase.from('folio_items').select('amount, is_voided').eq('org_id', orgId).eq('folio_id', folioId),
    supabase.from('payments').select('amount, status').eq('org_id', orgId).eq('folio_id', folioId),
    supabase.from('folios').select('id, status, reservation_id').eq('org_id', orgId).eq('id', folioId).maybeSingle(),
  ]);

  const charges  = (items || []).filter(i => !i.is_voided).reduce((s, i) => s + (i.amount || 0), 0);
  const payments = (pays  || []).filter(p => p.status === 'completed').reduce((s, p) => s + (p.amount || 0), 0);
  const balance  = charges - payments;
  const hadRefund = (pays || []).some(p => p.status === 'refunded');

  const folioUpdate = { total_charges: charges, total_payments: payments, balance };

  if (folio?.reservation_id) {
    const { data: res } = await supabase
      .from('reservations').select('id, status, payment_status, amount_paid')
      .eq('org_id', orgId).eq('id', folio.reservation_id).maybeSingle();

    if (res && !['cancelled', 'no_show'].includes(res.status)) {
      let paymentStatus = res.payment_status;
      if (charges > 0) {
        if (balance <= 0)                         paymentStatus = 'paid';
        else if (payments === 0 && hadRefund)     paymentStatus = 'refunded';
        else if (!(payments === 0 && res.payment_status === 'pending_transfer')) paymentStatus = 'pending';
      }

      if (paymentStatus !== res.payment_status || payments !== res.amount_paid) {
        await supabase.from('reservations')
          .update({ payment_status: paymentStatus, amount_paid: payments })
          .eq('org_id', orgId).eq('id', res.id);
      }

      // After check-out the folio stays open only while a balance is owed
      if (res.status === 'checked_out' && folio.status !== 'voided') {
        if (balance > 0 && folio.status === 'closed') { folioUpdate.status = 'open'; folioUpdate.closed_at = null; }
        if (balance <= 0 && folio.status === 'open')  { folioUpdate.status = 'closed'; folioUpdate.closed_at = new Date().toISOString(); }
      }
    }
  }

  await supabase.from('folios').update(folioUpdate).eq('org_id', orgId).eq('id', folioId);
  return { total_charges: charges, total_payments: payments, balance };
};

export const getFolioByReservation = async (orgId, reservationId) => {
  const { data: folio, error } = await supabase
    .from('folios')
    .select('id, folio_no, status, total_charges, total_payments, balance, notes, closed_at, closed_by, created_at, reservation_id, guest_id')
    .eq('org_id', orgId).eq('reservation_id', reservationId).single();

  if (error || !folio) throw new AppError('Folio not found.', 404);
  return assembleFolio(orgId, folio);
};

export const getFolioById = async (orgId, id) => {
  const { data: folio, error } = await supabase
    .from('folios')
    .select('id, folio_no, status, total_charges, total_payments, balance, notes, closed_at, closed_by, created_at, reservation_id, guest_id')
    .eq('org_id', orgId).eq('id', id).single();

  if (error || !folio) throw new AppError('Folio not found.', 404);
  return assembleFolio(orgId, folio);
};

export const addCharge = async (orgId, folioId, payload, postedBy) => {
  const folio = await getFolioById(orgId, folioId);
  if (folio.status !== 'open') throw new AppError('Cannot add charges to a closed folio.', 409);
  if (folio.reservation?.status === 'checked_out')
    throw new AppError('Cannot add charges after check-out.', 409);

  const { description, department, quantity, unit_price } = payload;
  const amount = quantity * unit_price;

  const { data, error } = await supabase
    .from('folio_items')
    .insert({ org_id: orgId, folio_id: folioId, description, department: department || 'other',
              quantity, unit_price, amount, tax_amount: 0, is_voided: false,
              posted_by: postedBy, posted_at: new Date().toISOString() })
    .select().single();

  if (error) throw new AppError(`Failed to add charge: ${error.message}`, 500);
  await recalcFolioTotals(orgId, folioId);
  return data;
};

export const voidCharge = async (orgId, folioId, itemId, reason, voidedBy) => {
  const folio = await getFolioById(orgId, folioId);
  if (folio.status !== 'open') throw new AppError('Cannot void charges on a closed folio.', 409);

  const item = folio.folio_items.find(i => i.id === itemId);
  if (!item) throw new AppError('Charge not found.', 404);
  if (item.is_voided) throw new AppError('Charge already voided.', 409);

  const { data, error } = await supabase
    .from('folio_items')
    .update({ is_voided: true, void_reason: reason, voided_by: voidedBy, voided_at: new Date().toISOString() })
    .eq('org_id', orgId).eq('id', itemId).select().single();

  if (error) throw new AppError(`Failed to void charge: ${error.message}`, 500);
  await recalcFolioTotals(orgId, folioId);
  return data;
};

// When was the money actually received? Staff can enter the real date for a payment taken earlier
// (e.g. a back-dated stay) so revenue lands on that day. Today (or nothing) means "now".
export const resolveReceivedAt = async (orgId, ymd) => {
  const nowIso = new Date().toISOString();
  if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(String(ymd))) return nowIso;
  const { data: cfg } = await supabase.from('hotel_config').select('timezone').eq('org_id', orgId).maybeSingle();
  let today;
  try { today = new Intl.DateTimeFormat('en-CA', { timeZone: cfg?.timezone || 'Africa/Lagos' }).format(new Date()); }
  catch { today = nowIso.slice(0, 10); }
  if (ymd > today) throw new AppError('Payment date cannot be in the future.', 422);
  return ymd === today ? nowIso : `${ymd}T12:00:00.000Z`;
};

export const addPayment = async (orgId, folioId, payload, receivedBy) => {
  const folio = await getFolioById(orgId, folioId);
  if (folio.status !== 'open') throw new AppError('Cannot add payment to a closed folio.', 409);

  const { amount, method, gateway, gateway_ref, notes, received_at } = payload;
  if (amount > folio.balance)
    throw new AppError(`Payment exceeds outstanding balance.`, 409);
  const receivedStamp = await resolveReceivedAt(orgId, received_at);

  const { data, error } = await supabase
    .from('payments')
    .insert({ org_id: orgId, folio_id: folioId, amount, method,
              gateway: gateway || null, gateway_ref: gateway_ref || null,
              status: 'completed', received_by: receivedBy,
              notes: notes || null, received_at: receivedStamp, created_at: receivedStamp })
    .select().single();

  if (error) throw new AppError(`Failed to record payment: ${error.message}`, 500);
  await recalcFolioTotals(orgId, folioId);
  return data;
};

export const refundPayment = async (orgId, folioId, paymentId, reason) => {
  const folio = await getFolioById(orgId, folioId);
  const payment = folio.payments.find(p => p.id === paymentId);
  if (!payment) throw new AppError('Payment not found.', 404);
  if (payment.status === 'refunded') throw new AppError('Payment already refunded.', 409);

  const { data, error } = await supabase
    .from('payments').update({ status: 'refunded', notes: reason })
    .eq('org_id', orgId).eq('id', paymentId).select().single();

  if (error) throw new AppError(`Failed to refund: ${error.message}`, 500);
  await recalcFolioTotals(orgId, folioId);
  return data;
};

export const getFolioSummary = async (orgId, folioId) => {
  const folio = await getFolioById(orgId, folioId);
  const activeCharges     = folio.folio_items.filter(i => !i.is_voided);
  const completedPayments = folio.payments.filter(p => p.status === 'completed');
  const totalCharges      = activeCharges.reduce((s, i) => s + i.amount, 0);
  const totalPayments     = completedPayments.reduce((s, p) => s + p.amount, 0);
  const balance           = totalCharges - totalPayments;

  return {
    folio_id: folio.id, folio_no: folio.folio_no,
    reservation_no: folio.reservation?.reservation_no,
    guest: folio.reservation?.guest, status: folio.status,
    total_charges: totalCharges, total_payments: totalPayments,
    balance, balance_display: CURRENCY.format(balance),
    charges: activeCharges, payments: completedPayments,
  };
};

export const openShift = async (orgId, staffId, openingBalance) => {
  const { data: existing } = await supabase
    .from('shift_reports').select('id')
    .eq('org_id', orgId).eq('staff_id', staffId).is('closed_at', null).single();

  if (existing) throw new AppError('Open shift already exists.', 409);

  const { data, error } = await supabase
    .from('shift_reports')
    .insert({ org_id: orgId, staff_id: staffId, opening_balance: openingBalance || 0,
              opened_at: new Date().toISOString(), status: 'open' })
    .select().single();

  if (error) throw new AppError(`Failed to open shift: ${error.message}`, 500);
  return data;
};

export const closeShift = async (orgId, staffId, closingBalance, notes) => {
  const { data: shift } = await supabase
    .from('shift_reports').select('*')
    .eq('org_id', orgId).eq('staff_id', staffId).is('closed_at', null).single();

  if (!shift) throw new AppError('No open shift found.', 404);

  const { data: shiftPayments } = await supabase
    .from('payments').select('amount, method')
    .eq('org_id', orgId).eq('received_by', staffId).eq('status', 'completed')
    .gte('received_at', shift.opened_at);

  const payments    = shiftPayments || [];
  const totalCash   = payments.filter(p => p.method === 'cash').reduce((s, p) => s + p.amount, 0);
  const totalCard   = payments.filter(p => p.method === 'card').reduce((s, p) => s + p.amount, 0);
  const totalXfer   = payments.filter(p => p.method === 'bank_transfer').reduce((s, p) => s + p.amount, 0);
  const variance    = closingBalance - (shift.opening_balance + totalCash);

  const { data, error } = await supabase
    .from('shift_reports')
    .update({ closing_balance: closingBalance, total_cash: totalCash, total_card: totalCard,
              total_transfer: totalXfer, variance, notes: notes || null,
              closed_at: new Date().toISOString(), status: 'closed' })
    .eq('org_id', orgId).eq('id', shift.id).select().single();

  if (error) throw new AppError(`Failed to close shift: ${error.message}`, 500);
  return data;
};

const OPEN_FOLIO_SELECT = `
      id, folio_no, status, total_charges, total_payments, balance, created_at,
      reservations (
        id, reservation_no, check_in_date, check_out_date, created_at, group_id, pay_separately,
        rooms ( number ),
        guests ( id, full_name, phone )
      )
    `;

// Bills list.
//   view   'outstanding' (default) folios that still owe money
//          'settled'     fully paid bills (history)
//          'all'         both
//   from / to   (YYYY-MM-DD) limit settled/all views to stays that checked out in that window
//   search      guest, group payer, room, reservation or folio number
const cleanTerm = (s) => String(s || '').replace(/[%,()*\\]/g, ' ').trim();

const resolveBillSearch = async (orgId, term) => {
  const s = cleanTerm(term);
  if (!s) return null;
  const like = `%${s}%`;
  const [{ data: byFolio }, { data: guests }, { data: rooms }, { data: byRes }] = await Promise.all([
    supabase.from('folios').select('id').eq('org_id', orgId).ilike('folio_no', like).limit(200),
    supabase.from('guests').select('id').eq('org_id', orgId).or(`full_name.ilike.${like},phone.ilike.${like}`).limit(200),
    supabase.from('rooms').select('id').eq('org_id', orgId).ilike('number', like).limit(200),
    supabase.from('reservations').select('id').eq('org_id', orgId).ilike('reservation_no', like).limit(200),
  ]);
  const guestIds = (guests || []).map(g => g.id);
  const roomIds  = (rooms  || []).map(r => r.id);
  const resIds   = new Set((byRes || []).map(r => r.id));

  const more = [];
  if (guestIds.length) more.push(supabase.from('reservations').select('id').eq('org_id', orgId).in('guest_id', guestIds).limit(500));
  if (roomIds.length)  more.push(supabase.from('reservations').select('id').eq('org_id', orgId).in('room_id', roomIds).limit(500));
  if (guestIds.length) {
    // a group is also found by the name of the host who pays for it
    const { data: gr } = await supabase.from('booking_groups').select('id').eq('org_id', orgId).in('payer_guest_id', guestIds);
    const gids = (gr || []).map(g => g.id);
    if (gids.length) more.push(supabase.from('reservations').select('id').eq('org_id', orgId).in('group_id', gids).limit(500));
  }
  for (const { data } of await Promise.all(more)) (data || []).forEach(r => resIds.add(r.id));
  return { folioIds: (byFolio || []).map(f => f.id), reservationIds: [...resIds] };
};

export const getOpenFolios = async (orgId, page = 1, limit = 25, opts = {}) => {
  const from = (page - 1) * limit;
  const view = ['settled', 'all'].includes(opts.view) ? opts.view : 'outstanding';
  const ymd  = /^\d{4}-\d{2}-\d{2}$/;
  const dateFrom = ymd.test(opts.from || '') ? opts.from : null;
  const dateTo   = ymd.test(opts.to   || '') ? opts.to   : null;
  const useDates = view !== 'outstanding' && !!(dateFrom || dateTo);

  const search = await resolveBillSearch(orgId, opts.search);
  const emptySummary = { count: 0, charges: 0, payments: 0, balance: 0 };
  if (search && !search.folioIds.length && !search.reservationIds.length)
    return { data: [], total: 0, groups: {}, summary: emptySummary };

  const select = useDates ? OPEN_FOLIO_SELECT.replace('reservations (', 'reservations!inner (') : OPEN_FOLIO_SELECT;

  const byView = (q) => {
    if (view === 'outstanding') return q.gt('balance', 0);
    if (view === 'settled')     return q.lte('balance', 0).gt('total_charges', 0);
    return q;
  };
  const apply = (q) => {
    q = byView(q.eq('org_id', orgId).neq('status', 'voided'));
    if (useDates) {
      if (dateFrom) q = q.gte('reservations.check_out_date', dateFrom);
      if (dateTo)   q = q.lte('reservations.check_out_date', dateTo);
    }
    if (search) {
      const parts = [];
      if (search.folioIds.length)       parts.push(`id.in.(${search.folioIds.join(',')})`);
      if (search.reservationIds.length) parts.push(`reservation_id.in.(${search.reservationIds.join(',')})`);
      q = q.or(parts.join(','));
    }
    return q;
  };

  const { data, error, count } = await apply(
    supabase.from('folios').select(select, { count: 'exact' })
  ).order('created_at', { ascending: false }).range(from, from + limit - 1);

  if (error) throw new AppError('Failed to fetch bills.', 500);
  let rows = data || [];

  // totals across everything that matches (not just this page)
  const { data: sumRows } = await apply(
    supabase.from('folios').select(useDates
      ? 'total_charges, total_payments, balance, reservations!inner(check_out_date)'
      : 'total_charges, total_payments, balance')
  ).range(0, 4999);
  const summary = (sumRows || []).reduce((s, f) => ({
    count:    s.count + 1,
    charges:  s.charges  + (f.total_charges  || 0),
    payments: s.payments + (f.total_payments || 0),
    balance:  s.balance  + (f.balance        || 0),
  }), { ...emptySummary });

  // Stays in a booking group are shown (and paid, and invoiced) together: pull in the rest of any
  // group that is only partly on this page, and say who is in charge of each group.
  const groups = {};
  const groupIds = [...new Set(rows.map(f => f.reservations?.group_id).filter(Boolean))];
  if (groupIds.length) {
    const [{ data: gRows }, { data: resRows }] = await Promise.all([
      supabase.from('booking_groups').select('id, kind, payer_guest_id').eq('org_id', orgId).in('id', groupIds),
      supabase.from('reservations').select('id').eq('org_id', orgId).in('group_id', groupIds),
    ]);

    const payerIds = [...new Set((gRows || []).map(g => g.payer_guest_id).filter(Boolean))];
    const { data: payers } = payerIds.length
      ? await supabase.from('guests').select('id, full_name').eq('org_id', orgId).in('id', payerIds)
      : { data: [] };
    const payerById = Object.fromEntries((payers || []).map(g => [g.id, g]));
    for (const g of gRows || [])
      groups[g.id] = { kind: g.kind, payer: g.payer_guest_id ? (payerById[g.payer_guest_id] || null) : null };
    // a group made before booking_groups existed is a host group
    for (const gid of groupIds) if (!groups[gid]) groups[gid] = { kind: 'host', payer: null };

    const have = new Set(rows.map(f => f.id));
    const { data: sibs } = await byView(
      supabase.from('folios').select(OPEN_FOLIO_SELECT)
        .eq('org_id', orgId).neq('status', 'voided')
        .in('reservation_id', (resRows || []).map(r => r.id))
    );
    rows = [...rows, ...(sibs || []).filter(f => !have.has(f.id))];
  }

  return { data: rows, total: count || 0, groups, summary };
};

// ── Invoice bundles ─────────────────────────────────────────────────────────
// One invoice can cover several stays: the rooms of a booking group that are on the group's bill,
// or everything that is billed to one guest. Each stay keeps its own folio; the invoice just joins them.

const BILLABLE = ['checked_in', 'checked_out'];

const getGuestBrief = async (orgId, guestId) => {
  const { data } = await supabase.from('guests').select('id, full_name, email, phone')
    .eq('org_id', orgId).eq('id', guestId).maybeSingle();
  return data || null;
};

const foliosForReservations = async (orgId, reservationIds) => {
  if (!reservationIds.length) return [];
  const { data } = await supabase.from('folios')
    .select('id, folio_no, status, total_charges, total_payments, balance, notes, closed_at, closed_by, created_at, reservation_id, guest_id')
    .eq('org_id', orgId).in('reservation_id', reservationIds).neq('status', 'voided')
    .order('created_at');
  const folios = await Promise.all((data || []).map(f => assembleFolio(orgId, f)));
  return folios.sort((a, b) =>
    String(a.reservation?.check_in_date || '').localeCompare(String(b.reservation?.check_in_date || '')));
};

// Everything billed to one guest: their own stays (unless those sit on someone else's group bill) plus
// the stays of a group they are in charge of that were put on their account. In-house or unsettled
// bills only; when everything is settled, the most recent bill so it can still be reprinted.
const guestInvoiceBundle = async (orgId, guestId) => {
  const payer = await getGuestBrief(orgId, guestId);
  if (!payer) throw new AppError('Guest not found.', 404);

  const sel = 'id, guest_id, group_id, pay_separately, status';
  const [{ data: own }, { data: led }] = await Promise.all([
    supabase.from('reservations').select(sel).eq('org_id', orgId).eq('guest_id', guestId).in('status', BILLABLE),
    supabase.from('booking_groups').select('id').eq('org_id', orgId).eq('payer_guest_id', guestId),
  ]);
  const ledIds = (led || []).map(g => g.id);

  let charged = [];
  if (ledIds.length) {
    const { data } = await supabase.from('reservations').select(sel)
      .eq('org_id', orgId).in('group_id', ledIds).eq('pay_separately', false).in('status', BILLABLE);
    charged = data || [];
  }

  const otherGroupIds = [...new Set((own || []).map(r => r.group_id).filter(g => g && !ledIds.includes(g)))];
  let payerOf = {};
  if (otherGroupIds.length) {
    const { data } = await supabase.from('booking_groups').select('id, payer_guest_id')
      .eq('org_id', orgId).in('id', otherGroupIds);
    payerOf = Object.fromEntries((data || []).map(g => [g.id, g.payer_guest_id]));
  }
  const mine = (own || []).filter(r =>
    !(r.group_id && !r.pay_separately && payerOf[r.group_id] && payerOf[r.group_id] !== guestId));

  const all = await foliosForReservations(orgId, [...new Set([...mine, ...charged].map(r => r.id))]);
  if (!all.length) throw new AppError('This guest has no stay with a bill yet.', 404);

  const open = all.filter(f => f.status === 'open');
  const folios = open.length
    ? open
    : [[...all].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0]];
  return { folios, payer, kind: charged.length ? 'host' : null, combined: folios.length > 1 };
};

// What an invoice covers.
//   { guestId }                     everything billed to that guest
//   { folioId | reservationId }     that stay's bill; when the stay is on a group bill, the whole group's
//                                   bill (scope 'room' forces just that room)
export const getInvoiceBundle = async (orgId, { folioId, reservationId, guestId, scope = 'auto' }) => {
  if (guestId) return guestInvoiceBundle(orgId, guestId);

  const folio  = folioId ? await getFolioById(orgId, folioId) : await getFolioByReservation(orgId, reservationId);
  const single = { folios: [folio], payer: folio.reservation?.guest || null, kind: null, combined: false };
  if (scope === 'room') return single;

  const res = folio.reservation;
  if (!res?.group_id || res.pay_separately) return single;

  const { data: members } = await supabase.from('reservations').select('id')
    .eq('org_id', orgId).eq('group_id', res.group_id).eq('pay_separately', false).in('status', BILLABLE);
  const folios = await foliosForReservations(orgId, (members || []).map(m => m.id));
  if (folios.length < 2) return single;

  const { data: grp } = await supabase.from('booking_groups').select('kind, payer_guest_id')
    .eq('org_id', orgId).eq('id', res.group_id).maybeSingle();
  const payer = grp?.payer_guest_id ? await getGuestBrief(orgId, grp.payer_guest_id) : (res.guest || null);
  return { folios, payer, kind: grp?.kind || 'host', combined: true };
};