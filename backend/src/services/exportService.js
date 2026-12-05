// src/services/exportService.js
//
// PDFs for external use: immigration lodging register, reservations, guests, payments (banks / tax), receivables.
// Each builder returns { doc, filename }; the controller pipes the doc to the response.

import { supabase } from '../config/supabase.js';
import { AppError } from '../middleware/errorHandler.js';
import { getConfig } from './configService.js';
import { generateTableReport } from '../utils/generateExportPDF.js';

const YMD     = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ROWS = 5000;

const dmy   = (d) => (d && YMD.test(String(d).slice(0, 10)) ? `${String(d).slice(8, 10)}/${String(d).slice(5, 7)}/${String(d).slice(0, 4)}` : '');
const money = (k) => ((k || 0) / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 });
const nights = (a, b) => (a && b ? Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 86400000)) : '');
const cap   = (s) => String(s || '').replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());

const dayIn = (iso, tz) => {
  try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date(iso)); }
  catch { return String(iso).slice(0, 10); }
};

const resolveRange = (q = {}) => {
  const now  = new Date();
  const from = YMD.test(q.date_from || '') ? q.date_from : `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
  const to   = YMD.test(q.date_to   || '') ? q.date_to   : now.toISOString().slice(0, 10);
  if (from > to) throw new AppError('The start date must be before the end date.', 422);
  return { from, to };
};

const periodText = (from, to) => `${dmy(from)} to ${dmy(to)}`;
const slug = (s) => String(s || 'hotel').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// guests.occupation / visa_type come from migration 011; fall back if it has not been run yet
const GUEST_BASE  = 'full_name, nationality, id_type, id_number, address, phone, email';
const fetchStays = async (orgId, from, to, statuses) => {
  const build = (guestCols) => supabase
    .from('reservations')
    .select(`id, reservation_no, check_in_date, check_out_date, status, rooms ( number ), guests ( ${guestCols} )`)
    .eq('org_id', orgId).in('status', statuses)
    .gte('check_in_date', from).lte('check_in_date', to)
    .order('check_in_date', { ascending: true }).range(0, MAX_ROWS - 1);

  let { data, error } = await build(`${GUEST_BASE}, occupation, visa_type`);
  if (error && /occupation|visa_type/i.test(error.message || '')) ({ data, error } = await build(GUEST_BASE));
  if (error) throw new AppError(`Failed to fetch stays: ${error.message}`, 500);
  return (data || []).sort((a, b) =>
    a.check_in_date.localeCompare(b.check_in_date) ||
    String(a.rooms?.number || '').localeCompare(String(b.rooms?.number || ''), undefined, { numeric: true }));
};

const header = (config, tz) => ({
  hotel: { name: config.hotel_name, address: config.address, city: config.city, state: config.state, phone: config.phone, email: config.email },
  generatedAt: new Date().toLocaleString('en-GB', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
});

// ── 1. Immigration / BSS report lodging form ─────────────────
const immigration = async (orgId, q, config, tz) => {
  const { from, to } = resolveRange(q);
  const stays = await fetchStays(orgId, from, to, ['checked_in', 'checked_out']);
  const rows = stays.map((s, i) => {
    const g = s.guests || {};
    return [
      i + 1, s.rooms?.number || '', g.full_name || '', g.nationality || '',
      g.id_type === 'passport' ? (g.id_number || '') : '',   // the form's Passport No. column
      g.visa_type || '', g.address || '', g.occupation || '',
      dmy(s.check_in_date), dmy(s.check_out_date), g.phone || '',
    ];
  });
  const columns = [
    { label: 'S/N', w: 30 }, { label: 'ROOM NO.', w: 40 }, { label: 'NAMES', w: 130 }, { label: 'NATIONALITY', w: 66 },
    { label: 'PASSPORT NO.', w: 70 }, { label: 'TYPE OF VISA', w: 55 }, { label: 'ADDRESS', w: 115 }, { label: 'OCCUPATION', w: 70 },
    { label: 'DATE ARRIVAL', w: 60 }, { label: 'DATE DEPARTURE', w: 60 }, { label: 'PHONE NO.', w: 85 },
  ];
  const report = {
    form: true, title: 'IMMIGRATION/BSS REPORT LODGING FORM', columns, rows,
    periodLine: `Arrivals: ${periodText(from, to)}`, footerNote: `${config.hotel_name} · Immigration/BSS lodging report · ${periodText(from, to)}`,
  };
  return { report, filename: `immigration-lodging-${from}-to-${to}.pdf` };
};

// ── 2. Reservations ──────────────────────────────────────────
const reservations = async (orgId, q, config, tz) => {
  const { from, to } = resolveRange(q);
  const status = ['confirmed', 'checked_in', 'checked_out', 'cancelled', 'no_show'].includes(q.status) ? q.status : null;
  let query = supabase.from('reservations')
    .select('reservation_no, check_in_date, check_out_date, status, total_amount, amount_paid, rooms ( number ), guests ( full_name, phone )')
    .eq('org_id', orgId).gte('check_in_date', from).lte('check_in_date', to)
    .order('check_in_date', { ascending: true }).range(0, MAX_ROWS - 1);
  if (status) query = query.eq('status', status);
  const { data, error } = await query;
  if (error) throw new AppError(`Failed to fetch reservations: ${error.message}`, 500);

  const live = (data || []).filter(r => r.status !== 'cancelled' && r.status !== 'no_show');
  const sumAmt = live.reduce((s, r) => s + (r.total_amount || 0), 0);
  const sumPaid = live.reduce((s, r) => s + (r.amount_paid || 0), 0);
  const rows = (data || []).map(r => [
    r.reservation_no, r.guests?.full_name || '', r.guests?.phone || '', r.rooms?.number || '',
    dmy(r.check_in_date), dmy(r.check_out_date), nights(r.check_in_date, r.check_out_date), cap(r.status),
    money(r.total_amount), money(r.amount_paid), money((r.total_amount || 0) - (r.amount_paid || 0)),
  ]);
  const columns = [
    { label: 'REFERENCE', w: 78 }, { label: 'GUEST', w: 120 }, { label: 'PHONE', w: 78 }, { label: 'ROOM', w: 38 },
    { label: 'CHECK-IN', w: 58 }, { label: 'CHECK-OUT', w: 58 }, { label: 'NIGHTS', w: 38, align: 'center' }, { label: 'STATUS', w: 62 },
    { label: 'AMOUNT (NGN)', w: 72, align: 'right' }, { label: 'PAID (NGN)', w: 72, align: 'right' }, { label: 'BALANCE (NGN)', w: 72, align: 'right' },
  ];
  const report = {
    title: 'Reservations', subtitle: `Check-in ${periodText(from, to)}${status ? ' · ' + cap(status) : ''}`,
    columns, rows,
    totals: ['', `${live.length} bookings (excl. cancelled)`, '', '', '', '', '', '', money(sumAmt), money(sumPaid), money(sumAmt - sumPaid)],
  };
  return { report, filename: `reservations-${from}-to-${to}.pdf` };
};

// ── 3. Guest register ────────────────────────────────────────
const guests = async (orgId, q, config, tz) => {
  const { from, to } = resolveRange(q);
  const stays = await fetchStays(orgId, from, to, ['checked_in', 'checked_out']);
  const byGuest = new Map();
  for (const s of stays) {
    const g = s.guests; if (!g?.full_name) continue;
    const key = `${g.full_name}|${g.phone || ''}`;
    const cur = byGuest.get(key) || { g, stays: 0, last: '' };
    cur.stays += 1; if (s.check_in_date > cur.last) cur.last = s.check_in_date;
    byGuest.set(key, cur);
  }
  const list = [...byGuest.values()].sort((a, b) => a.g.full_name.localeCompare(b.g.full_name));
  const rows = list.map((x, i) => [
    i + 1, x.g.full_name, x.g.phone || '', x.g.email || '', x.g.nationality || '',
    x.g.id_type ? cap(x.g.id_type) : '', x.g.id_number || '', x.g.address || '', x.stays, dmy(x.last),
  ]);
  const columns = [
    { label: 'S/N', w: 28 }, { label: 'NAME', w: 120 }, { label: 'PHONE', w: 80 }, { label: 'EMAIL', w: 110 }, { label: 'NATIONALITY', w: 66 },
    { label: 'ID TYPE', w: 64 }, { label: 'ID NUMBER', w: 80 }, { label: 'ADDRESS', w: 120 }, { label: 'STAYS', w: 34, align: 'center' }, { label: 'LAST ARRIVAL', w: 60 },
  ];
  const report = {
    title: 'Guest Register', subtitle: `Guests who arrived ${periodText(from, to)}`, columns, rows,
    totals: ['', `${rows.length} guests`, '', '', '', '', '', '', stays.length, ''],
  };
  return { report, filename: `guest-register-${from}-to-${to}.pdf` };
};

// ── 4. Revenue & payments statement ──────────────────────────
const payments = async (orgId, q, config, tz) => {
  const { from, to } = resolveRange(q);
  const start = new Date(`${from}T00:00:00Z`); start.setUTCDate(start.getUTCDate() - 1);   // margin for timezones; trimmed below
  const end   = new Date(`${to}T23:59:59Z`);    end.setUTCDate(end.getUTCDate() + 1);

  const [{ data: pays, error: pe }, { data: items, error: ie }] = await Promise.all([
    supabase.from('payments')
      .select('payment_no, amount, method, received_at, folios ( folio_no, reservations ( reservation_no, guests ( full_name ) ) )')
      .eq('org_id', orgId).eq('status', 'completed')
      .gte('received_at', start.toISOString()).lte('received_at', end.toISOString())
      .order('received_at', { ascending: true }).range(0, MAX_ROWS - 1),
    supabase.from('folio_items').select('amount, department, posted_at')
      .eq('org_id', orgId).eq('is_voided', false)
      .gte('posted_at', start.toISOString()).lte('posted_at', end.toISOString()).range(0, 19999),
  ]);
  if (pe || ie) throw new AppError(`Failed to fetch payments: ${(pe || ie).message}`, 500);

  const inRange = (iso) => { const d = dayIn(iso, tz); return d >= from && d <= to; };
  const pList = (pays || []).filter(p => inRange(p.received_at));
  const iList = (items || []).filter(i => inRange(i.posted_at));

  const byMethod = {}; const byDept = {};
  pList.forEach(p => { byMethod[p.method] = (byMethod[p.method] || 0) + (p.amount || 0); });
  iList.forEach(i => { byDept[i.department] = (byDept[i.department] || 0) + (i.amount || 0); });
  const totalPaid = pList.reduce((s, p) => s + (p.amount || 0), 0);
  const totalBilled = iList.reduce((s, i) => s + (i.amount || 0), 0);

  const rows = pList.map(p => [
    dmy(dayIn(p.received_at, tz)), p.payment_no || '', p.folios?.folio_no || '', p.folios?.reservations?.reservation_no || '',
    p.folios?.reservations?.guests?.full_name || '', cap(p.method), money(p.amount),
  ]);
  const columns = [
    { label: 'DATE RECEIVED', w: 70 }, { label: 'PAYMENT NO.', w: 90 }, { label: 'FOLIO', w: 90 }, { label: 'RESERVATION', w: 90 },
    { label: 'GUEST', w: 160 }, { label: 'METHOD', w: 80 }, { label: 'AMOUNT (NGN)', w: 90, align: 'right' },
  ];
  const report = {
    title: 'Revenue & Payments Statement', subtitle: `Period ${periodText(from, to)}`, columns, rows,
    totals: ['', '', '', '', `${rows.length} payments`, '', money(totalPaid)],
    extras: [
      { title: 'Revenue billed, by department (NGN)', rows: [
        ...Object.entries(byDept).sort((a, b) => b[1] - a[1]).map(([d, v]) => [cap(d), money(v)]),
        ['Total billed', money(totalBilled), true] ] },
      { title: 'Payments received, by method (NGN)', rows: [
        ...Object.entries(byMethod).sort((a, b) => b[1] - a[1]).map(([m, v]) => [cap(m), money(v)]),
        ['Total received', money(totalPaid), true] ] },
    ],
  };
  return { report, filename: `revenue-payments-${from}-to-${to}.pdf` };
};

// ── 5. Outstanding balances (receivables) ────────────────────
const outstanding = async (orgId, _q, config, tz) => {
  const { data, error } = await supabase.from('folios')
    .select('folio_no, total_charges, total_payments, balance, reservations ( reservation_no, check_in_date, check_out_date, rooms ( number ), guests ( full_name, phone ) )')
    .eq('org_id', orgId).neq('status', 'voided').gt('balance', 0)
    .order('created_at', { ascending: true }).range(0, MAX_ROWS - 1);
  if (error) throw new AppError(`Failed to fetch balances: ${error.message}`, 500);

  const rows = (data || []).map(f => [
    f.folio_no, f.reservations?.guests?.full_name || '', f.reservations?.guests?.phone || '', f.reservations?.rooms?.number || '',
    dmy(f.reservations?.check_in_date), dmy(f.reservations?.check_out_date),
    money(f.total_charges), money(f.total_payments), money(f.balance),
  ]);
  const sum = (k) => (data || []).reduce((s, f) => s + (f[k] || 0), 0);
  const columns = [
    { label: 'FOLIO', w: 80 }, { label: 'GUEST', w: 140 }, { label: 'PHONE', w: 85 }, { label: 'ROOM', w: 40 },
    { label: 'CHECK-IN', w: 60 }, { label: 'CHECK-OUT', w: 60 },
    { label: 'CHARGES (NGN)', w: 80, align: 'right' }, { label: 'PAID (NGN)', w: 80, align: 'right' }, { label: 'BALANCE (NGN)', w: 80, align: 'right' },
  ];
  const asAt = new Date().toLocaleDateString('en-GB', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric' });
  const report = {
    title: 'Outstanding Balances', subtitle: `As at ${asAt}`, columns, rows,
    totals: ['', `${rows.length} accounts`, '', '', '', '', money(sum('total_charges')), money(sum('total_payments')), money(sum('balance'))],
  };
  return { report, filename: `outstanding-balances-${new Date().toISOString().slice(0, 10)}.pdf` };
};

const csvCell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (r) => {
  const line = (cells) => cells.map(csvCell).join(',');
  const out = [line(r.columns.map(c => c.label))];
  r.rows.forEach(row => out.push(line(row)));
  if (r.totals) out.push(line(r.totals));
  for (const ex of r.extras || []) {
    out.push('', line([ex.title]));
    ex.rows.forEach(([label, value]) => out.push(line([label, value])));
  }
  return out.join('\r\n');
};

const BUILDERS = { immigration, reservations, guests, payments, outstanding };
export const EXPORT_TYPES = Object.keys(BUILDERS);

// format: 'json' (the on-screen report) | 'pdf' | 'csv' — all three come from the same data
export const buildExport = async (orgId, type, query, format = 'pdf') => {
  const build = BUILDERS[type];
  if (!build) throw new AppError('Unknown export type.', 404);
  const config = await getConfig(orgId);
  const tz = config.timezone || 'Africa/Lagos';
  const { report, filename } = await build(orgId, query, config, tz);
  const meta = header(config, tz);
  const base = `${slug(config.hotel_name)}-${filename}`;

  if (format === 'json') return { kind: 'json', data: { ...report, hotel: meta.hotel.name, hotel_info: meta.hotel, generated_at: meta.generatedAt, filename: base } };
  if (format === 'csv')  return { kind: 'csv', csv: toCsv(report), filename: base.replace(/\.pdf$/, '.csv') };
  return { kind: 'pdf', doc: generateTableReport({ ...meta, ...report }), filename: base };
};