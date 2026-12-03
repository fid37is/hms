// src/utils/generatePDF.js
//
// Generates PDF receipts / invoices for hotel folios.
// Uses pdfkit (pure Node.js, no headless browser required).
//
// Usage:
//   import { generateFolioReceipt } from '../utils/generatePDF.js';
//
//   // Stream directly to HTTP response:
//   const doc = await generateFolioReceipt(folio, hotelConfig);
//   res.setHeader('Content-Type', 'application/pdf');
//   res.setHeader('Content-Disposition', `attachment; filename="receipt-${folio.folio_no}.pdf"`);
//   doc.pipe(res);
//   doc.end();
//
//   // Buffer to memory (e.g. for email attachment):
//   const buffer = await folioReceiptBuffer(folio, hotelConfig);

import PDFDocument from 'pdfkit';
import { CURRENCY } from '../config/constants.js';

// ── Constants ────────────────────────────────────────────────
const MARGIN = 50;
const WIDTH  = 595.28; // A4 portrait
const COL    = WIDTH - MARGIN * 2;

const COLORS = {
  primary:  '#1a1a2e',
  accent:   '#4f46e5',
  muted:    '#6b7280',
  border:   '#e5e7eb',
  lightBg:  '#f9fafb',
  white:    '#ffffff',
  danger:   '#dc2626',
  success:  '#16a34a',
};

const FONTS = {
  regular: 'Helvetica',
  bold:    'Helvetica-Bold',
};

// ── Helpers ──────────────────────────────────────────────────

const fmt = (kobo) => CURRENCY.format(kobo ?? 0);

const formatDate = (dateStr) => {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleDateString('en-NG', {
    day: '2-digit', month: 'short', year: 'numeric',
  });
};

const formatDateTime = (dateStr) => {
  if (!dateStr) return '—';
  return new Date(dateStr).toLocaleString('en-NG', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
};

const capitalize = (str) =>
  str ? str.charAt(0).toUpperCase() + str.slice(1).replace(/_/g, ' ') : '—';

const rule = (doc, y, color = COLORS.border, thickness = 0.5) => {
  doc.save()
    .moveTo(MARGIN, y).lineTo(WIDTH - MARGIN, y)
    .lineWidth(thickness).strokeColor(color).stroke()
    .restore();
};

const fillRect = (doc, x, y, w, h, fill) => {
  doc.save().rect(x, y, w, h).fill(fill).restore();
};

// ── Header ───────────────────────────────────────────────────

const drawHeader = (doc, config, title = 'FOLIO / RECEIPT', badge = null) => {
  const startY = MARGIN;

  doc.font(FONTS.bold).fontSize(20).fillColor(COLORS.primary)
    .text(config.hotel_name || 'Hotel', MARGIN, startY, { width: COL * 0.6 });

  if (config.tagline) {
    doc.font(FONTS.regular).fontSize(9).fillColor(COLORS.muted)
      .text(config.tagline, MARGIN, doc.y, { width: COL * 0.6 });
  }

  const contactLines = [
    config.address,
    [config.city, config.state, config.country].filter(Boolean).join(', '),
    config.phone,
    config.email,
  ].filter(Boolean);

  let contactY = startY;
  contactLines.forEach((line) => {
    doc.font(FONTS.regular).fontSize(8).fillColor(COLORS.muted)
      .text(line, MARGIN + COL * 0.55, contactY, { width: COL * 0.45, align: 'right' });
    contactY = doc.y;
  });

  const titleY = Math.max(doc.y, contactY) + 16;
  fillRect(doc, MARGIN, titleY, COL, 28, COLORS.primary);
  doc.font(FONTS.bold).fontSize(13).fillColor(COLORS.white)
    .text(title, MARGIN + 10, titleY + 7, { width: COL - 20, align: 'left' });
  if (badge) {
    doc.font(FONTS.bold).fontSize(11).fillColor(COLORS.white)
      .text(badge, MARGIN + 10, titleY + 8, { width: COL - 20, align: 'right' });
  }

  return titleY + 28 + 16;
};

// ── Folio Meta ───────────────────────────────────────────────

const drawFolioMeta = (doc, folio, startY, invoice = null) => {
  const res   = folio.reservation || {};
  const guest = res.guest || {};

  const leftPairs = [
    ['Folio No',    folio.folio_no || '—'],
    ['Reservation', res.reservation_no || '—'],
    ['Guest',       guest.full_name || '—'],
    ['Phone',       guest.phone || '—'],
    ['Email',       guest.email || '—'],
  ];

  const rightPairs = [
    ['Room',      res.room?.number ? `Room ${res.room.number}` : '—'],
    ['Check-In',  formatDate(res.check_in_date)],
    ['Check-Out', formatDate(res.check_out_date)],
    ['Nights',    res.check_in_date && res.check_out_date
      ? Math.ceil((new Date(res.check_out_date) - new Date(res.check_in_date)) / 86400000)
      : '—'],
    invoice ? ['Payment', invoice.badge] : ['Status', capitalize(folio.status)],
  ];
  if (invoice) leftPairs.push(['Invoice Date', formatDate(invoice.date)]);

  const colW  = COL / 2 - 10;
  const lineH = 16;

  leftPairs.forEach(([label, value], i) => {
    const y = startY + i * lineH;
    doc.font(FONTS.bold).fontSize(8).fillColor(COLORS.muted)
      .text(label, MARGIN, y, { width: 70 });
    doc.font(FONTS.regular).fontSize(8).fillColor(COLORS.primary)
      .text(String(value), MARGIN + 72, y, { width: colW - 72 });
  });

  rightPairs.forEach(([label, value], i) => {
    const y = startY + i * lineH;
    const x = MARGIN + colW + 20;
    doc.font(FONTS.bold).fontSize(8).fillColor(COLORS.muted)
      .text(label, x, y, { width: 65 });
    doc.font(FONTS.regular).fontSize(8).fillColor(COLORS.primary)
      .text(String(value), x + 67, y, { width: colW - 67 });
  });

  return startY + Math.max(leftPairs.length, rightPairs.length) * lineH + 12;
};

// ── Charges Table ────────────────────────────────────────────

const drawChargesTable = (doc, items, startY) => {
  fillRect(doc, MARGIN, startY, COL, 20, COLORS.lightBg);
  rule(doc, startY, COLORS.border);
  rule(doc, startY + 20, COLORS.border);

  const cols = {
    date:   { x: MARGIN + 4,   w: 72  },
    dept:   { x: MARGIN + 80,  w: 70  },
    desc:   { x: MARGIN + 154, w: 140 },
    qty:    { x: MARGIN + 296, w: 30  },
    unit:   { x: MARGIN + 330, w: 74  },
    amount: { x: MARGIN + 408, w: 84  },
  };

  [
    ['Date',        cols.date,   'left'],
    ['Department',  cols.dept,   'left'],
    ['Description', cols.desc,   'left'],
    ['Qty',         cols.qty,    'right'],
    ['Unit Price',  cols.unit,   'right'],
    ['Amount',      cols.amount, 'right'],
  ].forEach(([label, col, align]) => {
    doc.font(FONTS.bold).fontSize(7.5).fillColor(COLORS.primary)
      .text(label, col.x, startY + 5, { width: col.w, align });
  });

  let y = startY + 22;

  items.forEach((item, idx) => {
    const rowH = 15;
    if (y + rowH > doc.page.height - MARGIN - 70) { doc.addPage(); y = MARGIN; }
    if (idx % 2 === 0) fillRect(doc, MARGIN, y, COL, rowH, '#f9fafb');

    const textY = y + 3;
    const color = item.is_voided ? COLORS.muted : COLORS.primary;

    doc.font(FONTS.regular).fontSize(7.5).fillColor(color);
    doc.text(formatDate(item.posted_at),                             cols.date.x,   textY, { width: cols.date.w });
    doc.text(capitalize(item.department || '—'),                     cols.dept.x,   textY, { width: cols.dept.w });
    doc.text(item.is_voided ? `[VOIDED] ${item.description}` : item.description,
                                                                     cols.desc.x,   textY, { width: cols.desc.w });
    doc.text(String(item.quantity ?? 1),                             cols.qty.x,    textY, { width: cols.qty.w,    align: 'right' });
    doc.text(fmt(item.unit_price),                                   cols.unit.x,   textY, { width: cols.unit.w,   align: 'right' });
    doc.text(fmt(item.amount),                                       cols.amount.x, textY, { width: cols.amount.w, align: 'right' });

    y += rowH;
  });

  rule(doc, y, COLORS.border);
  return y + 8;
};

// ── Payments Table ───────────────────────────────────────────

const drawPaymentsTable = (doc, payments, startY) => {
  if (!payments.length) return startY;

  doc.font(FONTS.bold).fontSize(9).fillColor(COLORS.primary)
    .text('PAYMENTS RECEIVED', MARGIN, startY);
  startY = doc.y + 4;

  fillRect(doc, MARGIN, startY, COL, 18, COLORS.lightBg);
  rule(doc, startY, COLORS.border);
  rule(doc, startY + 18, COLORS.border);

  const cols = {
    date:   { x: MARGIN + 4,   w: 100 },
    ref:    { x: MARGIN + 108, w: 140 },
    method: { x: MARGIN + 252, w: 100 },
    status: { x: MARGIN + 356, w: 70  },
    amount: { x: MARGIN + 430, w: 64  },
  };

  [
    ['Date/Time', cols.date,   'left'],
    ['Reference', cols.ref,    'left'],
    ['Method',    cols.method, 'left'],
    ['Status',    cols.status, 'left'],
    ['Amount',    cols.amount, 'right'],
  ].forEach(([label, col, align]) => {
    doc.font(FONTS.bold).fontSize(7.5).fillColor(COLORS.primary)
      .text(label, col.x, startY + 4, { width: col.w, align });
  });

  let y = startY + 20;

  payments.forEach((p, idx) => {
    const rowH      = 15;
    if (y + rowH > doc.page.height - MARGIN - 70) { doc.addPage(); y = MARGIN; }
    const isRefunded = p.status === 'refunded';
    const color     = isRefunded ? COLORS.muted : COLORS.primary;
    if (idx % 2 === 0) fillRect(doc, MARGIN, y, COL, rowH, '#f9fafb');

    const textY = y + 3;
    doc.font(FONTS.regular).fontSize(7.5).fillColor(color);
    doc.text(formatDateTime(p.received_at),                               cols.date.x,   textY, { width: cols.date.w });
    doc.text(p.payment_no || p.gateway_ref || p.id?.slice(0, 8) || '—',  cols.ref.x,    textY, { width: cols.ref.w });
    doc.text(capitalize(p.method),                                        cols.method.x, textY, { width: cols.method.w });
    doc.fillColor(isRefunded ? COLORS.danger : COLORS.success)
      .text(capitalize(p.status),                                         cols.status.x, textY, { width: cols.status.w });
    doc.fillColor(color)
      .text(fmt(p.amount),                                                cols.amount.x, textY, { width: cols.amount.w, align: 'right' });

    y += rowH;
  });

  rule(doc, y, COLORS.border);
  return y + 8;
};

// ── Summary ──────────────────────────────────────────────────

const drawSummary = (doc, folio, startY, invoice = false) => {
  const activeCharges     = (folio.folio_items || []).filter(i => !i.is_voided);
  const completedPayments = (folio.payments    || []).filter(p => p.status === 'completed');

  const totalCharges  = activeCharges.reduce((s, i) => s + (i.amount || 0), 0);
  const totalPayments = completedPayments.reduce((s, p) => s + (p.amount || 0), 0);
  const balance       = totalCharges - totalPayments;

  const boxW  = 200;
  const boxX  = WIDTH - MARGIN - boxW;
  const lineH = 18;

  const rows = [
    [invoice ? 'Total Charges' : 'Subtotal',       fmt(totalCharges),  false],
    [invoice ? 'Amount Paid'   : 'Total Payments', fmt(totalPayments), false],
    [invoice ? (balance > 0 ? 'Amount Outstanding' : 'Balance Due') : 'Balance Due', fmt(balance), true],
  ];

  let y = startY;
  rows.forEach(([label, value, isBold]) => {
    if (isBold) fillRect(doc, boxX - 8, y - 2, boxW + 8, lineH + 2, COLORS.primary);
    doc.font(isBold ? FONTS.bold : FONTS.regular)
      .fontSize(isBold ? 9 : 8)
      .fillColor(isBold ? COLORS.white : COLORS.primary)
      .text(label, boxX, y + 2, { width: boxW * 0.6 });
    doc.font(isBold ? FONTS.bold : FONTS.regular)
      .fontSize(isBold ? 9 : 8)
      .fillColor(isBold ? COLORS.white : COLORS.primary)
      .text(value, boxX, y + 2, { width: boxW - 6, align: 'right' });
    y += lineH;
  });

  return y + 12;
};

// ── Footer ───────────────────────────────────────────────────

const drawFooter = (doc, config, printedAt) => {
  const footerY = doc.page.height - MARGIN - 40;
  rule(doc, footerY, COLORS.border);

  if (config.receipt_footer) {
    doc.font(FONTS.regular).fontSize(7.5).fillColor(COLORS.muted)
      .text(config.receipt_footer, MARGIN, footerY + 6, { width: COL, align: 'center' });
  }

  doc.font(FONTS.regular).fontSize(7).fillColor(COLORS.muted)
    .text(
      `Generated on ${formatDateTime(printedAt)}  ·  ${config.hotel_name || ''}`,
      MARGIN, footerY + 20, { width: COL, align: 'center' }
    );
};

// ── Public API ───────────────────────────────────────────────

/**
 * Generates a folio receipt PDF and returns the PDFDocument stream.
 * The caller must pipe the doc and call doc.end().
 *
 * @param {object} folio       - Full folio from folioService.assembleFolio
 * @param {object} hotelConfig - Hotel config from configService.getConfig
 * @returns {PDFDocument}
 */
export const generateFolioReceipt = (folio, hotelConfig, opts = {}) => {
  const config = hotelConfig || {};
  const title  = opts.title || 'FOLIO / RECEIPT';

  // Invoice mode: leave voided lines off the bill and label it PAID / PART PAID / UNPAID
  if (opts.hideVoided) {
    folio = {
      ...folio,
      folio_items: (folio.folio_items || []).filter(i => !i.is_voided),
      payments:    (folio.payments    || []).filter(p => p.status === 'completed'),
    };
  }
  const billTotal = (folio.folio_items || []).filter(i => !i.is_voided).reduce((s, i) => s + (i.amount || 0), 0);
  const billPaid  = (folio.payments    || []).filter(p => p.status === 'completed').reduce((s, p) => s + (p.amount || 0), 0);
  const badge = !opts.badge ? null
    : billTotal - billPaid <= 0 ? 'PAID'
    : billPaid > 0              ? 'PART PAID'
    :                             'UNPAID';

  const doc = new PDFDocument({
    size:    'A4',
    margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
    info: {
      Title:   `${opts.docName || 'Receipt'} - ${folio.folio_no || 'Folio'}`,
      Author:  config.hotel_name || 'Hotel',
      Subject: opts.docName || 'Folio Receipt',
    },
  });

  const printedAt = new Date().toISOString();

  let y = drawHeader(doc, config, title, badge);
  rule(doc, y - 8, COLORS.border);
  y = drawFolioMeta(doc, folio, y, opts.badge ? { badge: badge === 'PAID' ? 'Paid' : badge === 'PART PAID' ? 'Part paid' : 'Unpaid', date: new Date() } : null);
  rule(doc, y, COLORS.border);
  y += 12;

  doc.font(FONTS.bold).fontSize(9).fillColor(COLORS.primary)
    .text('CHARGES', MARGIN, y);
  y = doc.y + 4;

  y = drawChargesTable(doc, folio.folio_items || [], y);
  y += 8;
  if (opts.badge) {
    // Invoice: what was charged, what has been paid, then what is still owed
    if (y > doc.page.height - 150 && (folio.payments || []).length) { doc.addPage(); y = MARGIN; }
    y = drawPaymentsTable(doc, folio.payments || [], y);
    y += 8;
    if (y > doc.page.height - 130) { doc.addPage(); y = MARGIN; }
    drawSummary(doc, folio, y, true);
  } else {
    if (y > doc.page.height - 190) { doc.addPage(); y = MARGIN; }
    y = drawSummary(doc, folio, y);
    y += 16;
    if (y > doc.page.height - 150 && (folio.payments || []).length) { doc.addPage(); y = MARGIN; }
    drawPaymentsTable(doc, folio.payments || [], y);
  }
  drawFooter(doc, config, printedAt);

  return doc;
};

/**
 * Invoice: same layout as the receipt but titled INVOICE with a PAID / PART PAID / UNPAID
 * tag, so it can be printed or sent for settled and unsettled bills alike.
 */
export const generateFolioInvoice = (folio, hotelConfig) =>
  generateFolioReceipt(folio, hotelConfig, { title: 'INVOICE', badge: true, hideVoided: true, docName: 'Invoice' });

// ── Combined invoice (several stays, one bill) ───────────────

// Two columns of label/value pairs, same look as the folio meta block
const drawPairs = (doc, leftPairs, rightPairs, startY) => {
  const colW  = COL / 2 - 10;
  const lineH = 16;
  leftPairs.forEach(([label, value], i) => {
    const y = startY + i * lineH;
    doc.font(FONTS.bold).fontSize(8).fillColor(COLORS.muted).text(label, MARGIN, y, { width: 70 });
    doc.font(FONTS.regular).fontSize(8).fillColor(COLORS.primary)
      .text(String(value), MARGIN + 72, y, { width: colW - 72, height: 10, ellipsis: true });
  });
  rightPairs.forEach(([label, value], i) => {
    const y = startY + i * lineH;
    const x = MARGIN + colW + 20;
    doc.font(FONTS.bold).fontSize(8).fillColor(COLORS.muted).text(label, x, y, { width: 65 });
    doc.font(FONTS.regular).fontSize(8).fillColor(COLORS.primary)
      .text(String(value), x + 67, y, { width: colW - 67, height: 10, ellipsis: true });
  });
  return startY + Math.max(leftPairs.length, rightPairs.length) * lineH + 12;
};

// A band naming one stay: room, guest, dates and folio
const drawStayBand = (doc, folio, y) => {
  const r = folio.reservation || {};
  const room  = r.room?.number ? `Room ${r.room.number}` : 'Room TBA';
  const dates = `${formatDate(r.check_in_date)} to ${r.check_out_date ? formatDate(r.check_out_date) : 'open stay'}`;
  fillRect(doc, MARGIN, y, COL, 20, '#eef2ff');
  doc.font(FONTS.bold).fontSize(8.5).fillColor(COLORS.primary)
    .text(`${room}  ·  ${r.guest?.full_name || '—'}`, MARGIN + 6, y + 6, { width: COL * 0.5, height: 11, ellipsis: true });
  doc.font(FONTS.regular).fontSize(7.5).fillColor(COLORS.muted)
    .text(`${dates}  ·  ${folio.folio_no || ''}`, MARGIN + COL * 0.5, y + 6.5, { width: COL * 0.5 - 6, height: 10, ellipsis: true, align: 'right' });
  return y + 26;
};

/**
 * One invoice for several stays on the same bill (a host's group, or everything billed to one guest).
 * Each stay is listed under its own band with a subtotal, then the payments received and the total.
 *
 * @param {{ folios: object[], payer: object|null }} bundle - from folioService.getInvoiceBundle
 */
export const generateGroupInvoice = (bundle, hotelConfig) => {
  const config = hotelConfig || {};
  const payer  = bundle.payer || {};

  const folios = (bundle.folios || []).map(f => ({
    ...f,
    folio_items: (f.folio_items || []).filter(i => !i.is_voided),
    payments:    (f.payments    || []).filter(p => p.status === 'completed'),
  }));
  const sum = (rows, key) => rows.reduce((s, r) => s + (r[key] || 0), 0);

  const allItems = folios.flatMap(f => f.folio_items);
  const allPays  = folios
    .flatMap(f => f.payments.map(p => ({
      ...p,
      payment_no: `${p.payment_no || p.gateway_ref || ''}${f.reservation?.room?.number ? `  ·  Rm ${f.reservation.room.number}` : ''}`,
    })))
    .sort((a, b) => new Date(a.received_at) - new Date(b.received_at));

  const total = sum(allItems, 'amount');
  const paid  = sum(allPays, 'amount');
  const badge = total - paid <= 0 ? 'PAID' : paid > 0 ? 'PART PAID' : 'UNPAID';

  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN },
    info: {
      Title:   `Invoice - ${payer.full_name || 'Group'}`,
      Author:  config.hotel_name || 'Hotel',
      Subject: 'Invoice',
    },
  });

  const printedAt = new Date().toISOString();
  const stays     = folios.map(f => f.reservation).filter(Boolean);
  const ins       = stays.map(r => r.check_in_date).filter(Boolean).sort();
  const openEnded = stays.some(r => !r.check_out_date);
  const lastOut   = stays.map(r => r.check_out_date).filter(Boolean).sort().pop();

  let y = drawHeader(doc, config, 'INVOICE', badge);
  rule(doc, y - 8, COLORS.border);
  y = drawPairs(doc, [
    ['Bill To',       payer.full_name || '—'],
    ['Phone',         payer.phone || '—'],
    ['Email',         payer.email || '—'],
    ['Invoice Date',  formatDate(new Date())],
  ], [
    ['Rooms',    String(folios.length)],
    ['From',     ins.length ? formatDate(ins[0]) : '—'],
    ['To',       openEnded ? 'Open' : (lastOut ? formatDate(lastOut) : '—')],
    ['Payment',  badge === 'PAID' ? 'Paid' : badge === 'PART PAID' ? 'Part paid' : 'Unpaid'],
  ], y);
  rule(doc, y, COLORS.border);
  y += 12;

  doc.font(FONTS.bold).fontSize(9).fillColor(COLORS.primary).text('CHARGES', MARGIN, y);
  y = doc.y + 6;

  folios.forEach((f) => {
    if (y > doc.page.height - 170) { doc.addPage(); y = MARGIN; }
    y = drawStayBand(doc, f, y);
    y = drawChargesTable(doc, f.folio_items, y);
    if (y > doc.page.height - MARGIN - 90) { doc.addPage(); y = MARGIN; }
    doc.font(FONTS.bold).fontSize(8).fillColor(COLORS.primary)
      .text(`Room subtotal`, MARGIN + 250, y, { width: 150, align: 'right' });
    doc.text(fmt(sum(f.folio_items, 'amount')), MARGIN + 408, y, { width: 84, align: 'right' });
    y += 24;
  });

  if (allPays.length) {
    if (y > doc.page.height - 150) { doc.addPage(); y = MARGIN; }
    y = drawPaymentsTable(doc, allPays, y);
    y += 8;
  }
  if (y > doc.page.height - 130) { doc.addPage(); y = MARGIN; }
  drawSummary(doc, { folio_items: allItems, payments: allPays }, y, true);
  drawFooter(doc, config, printedAt);

  return doc;
};

/**
 * Buffers the full PDF into memory. Useful for email attachments.
 *
 * @param {object} folio
 * @param {object} hotelConfig
 * @returns {Promise<Buffer>}
 */
export const folioReceiptBuffer = (folio, hotelConfig) =>
  new Promise((resolve, reject) => {
    const doc    = generateFolioReceipt(folio, hotelConfig);
    const chunks = [];
    doc.on('data',  (chunk) => chunks.push(chunk));
    doc.on('end',   ()      => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });