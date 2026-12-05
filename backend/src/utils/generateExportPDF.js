// src/utils/generateExportPDF.js
//
// PDF documents for external use (immigration, banks, tax, audit). pdfkit, no headless browser.
//   generateTableReport({ ... })  → PDFDocument (caller pipes it to the response and calls doc.end())
//   form: true lays the page out like the paper Immigration/BSS Report Lodging Form (ruled grid, signature block)

import PDFDocument from 'pdfkit';

const C = { ink: '#111827', muted: '#6b7280', line: '#374151', soft: '#d1d5db', head: '#e5e7eb', zebra: '#f3f4f6' };
const F = { r: 'Helvetica', b: 'Helvetica-Bold' };
const PAD = 3;

const scaleCols = (columns, total) => {
  const sum = columns.reduce((s, c) => s + c.w, 0);
  return columns.map(c => ({ ...c, width: (c.w / sum) * total }));
};

export const generateTableReport = ({
  hotel = {}, title, subtitle = '', columns, rows, totals = null, extras = [],
  form = false, generatedAt = '', periodLine = '', footerNote = '',
}) => {
  const doc = new PDFDocument({
    size: 'A4', layout: 'landscape', bufferPages: true,
    margins: { top: 30, bottom: 30, left: 30, right: 30 },
    info: { Title: title, Author: hotel.name || 'Hotel' },
  });

  const left   = doc.page.margins.left;
  const usable = doc.page.width - left - doc.page.margins.right;
  const cols   = scaleCols(columns, usable);
  const bottomLimit = () => doc.page.height - doc.page.margins.bottom - 26;   // room for the footer
  const hotelName = String(hotel.name || '').toUpperCase();

  // ── Page headers ───────────────────────────────────────────
  const firstPageHeader = () => {
    if (form) {
      doc.font(F.r).fontSize(8).fillColor(C.muted);
      if (periodLine) doc.text(periodLine, left, 30, { width: usable / 2, lineBreak: false });
      if (generatedAt) doc.text(`Generated: ${generatedAt}`, left + usable / 2, 30, { width: usable / 2, align: 'right', lineBreak: false });
      doc.font(F.b).fontSize(20).fillColor(C.ink).text(hotelName, left, 44, { width: usable, align: 'center', lineBreak: false });
      doc.font(F.b).fontSize(11).text(title, left, 70, { width: usable, align: 'center', underline: true, lineBreak: false });
      const place = [hotel.address, hotel.city, hotel.state].filter(Boolean).join(', ').toUpperCase();
      doc.font(F.b).fontSize(9).fillColor(C.ink);
      doc.text('NO. ..................', left, 90, { width: usable * 0.22, lineBreak: false });
      doc.text(place, left + usable * 0.22, 90, { width: usable * 0.56, align: 'center', lineBreak: false });
      doc.text(`TEL: ${hotel.phone || '........................'}`, left + usable * 0.78, 90, { width: usable * 0.22, align: 'right', lineBreak: false });
      return 108;
    }
    doc.font(F.b).fontSize(15).fillColor(C.ink).text(hotel.name || '', left, 30, { width: usable * 0.65, lineBreak: false });
    if (generatedAt) doc.font(F.r).fontSize(8).fillColor(C.muted)
      .text(`Generated: ${generatedAt}`, left + usable * 0.65, 33, { width: usable * 0.35, align: 'right', lineBreak: false });
    const place = [hotel.address, hotel.city, hotel.state].filter(Boolean).join(', ');
    if (place) doc.font(F.r).fontSize(8).fillColor(C.muted).text(place, left, 49, { width: usable, lineBreak: false });
    doc.font(F.b).fontSize(12).fillColor(C.ink).text(title, left, 64, { width: usable, lineBreak: false });
    if (subtitle) doc.font(F.r).fontSize(9).fillColor(C.muted).text(subtitle, left, 80, { width: usable, lineBreak: false });
    return 100;
  };

  const nextPageHeader = () => {
    doc.font(F.b).fontSize(8).fillColor(C.muted)
      .text(`${hotelName || hotel.name || ''}  ·  ${title}${subtitle ? '  ·  ' + subtitle : ''}`, left, 30, { width: usable, lineBreak: false });
    return 46;
  };

  // ── Table ──────────────────────────────────────────────────
  let y = firstPageHeader();

  const drawHeader = () => {
    doc.font(F.b).fontSize(7.5);
    const h = Math.max(...cols.map(c => doc.heightOfString(c.label, { width: c.width - PAD * 2, align: 'center' }))) + PAD * 2 + 2;
    doc.lineWidth(0.6).rect(left, y, usable, h).fillAndStroke(C.head, C.line);
    let x = left;
    doc.fillColor(C.ink);
    cols.forEach((c, i) => {
      if (i) doc.strokeColor(C.line).moveTo(x, y).lineTo(x, y + h).stroke();
      doc.font(F.b).fontSize(7.5).fillColor(C.ink)
        .text(c.label, x + PAD, y + PAD + 1, { width: c.width - PAD * 2, align: 'center' });
      x += c.width;
    });
    y += h;
  };

  const drawRow = (cells, { bold = false, fill = null, minH = form ? 22 : 18 } = {}) => {
    doc.font(bold ? F.b : F.r).fontSize(8);
    const strs = cells.map(v => (v === null || v === undefined ? '' : String(v)));
    const h = Math.max(minH, ...strs.map((t, i) => doc.heightOfString(t, { width: cols[i].width - PAD * 2 }) + PAD * 2));

    if (y + h > bottomLimit()) {
      doc.addPage();
      y = nextPageHeader();
      drawHeader();
    }
    if (fill) doc.rect(left, y, usable, h).fill(fill);
    doc.lineWidth(0.4).strokeColor(form ? C.line : C.soft);
    doc.moveTo(left, y + h).lineTo(left + usable, y + h).stroke();
    let x = left;
    cols.forEach((c, i) => {
      if (form || i === 0) doc.moveTo(x, y).lineTo(x, y + h).stroke();
      else doc.moveTo(x, y).lineTo(x, y + h).strokeColor(C.soft).stroke();
      doc.font(bold ? F.b : F.r).fontSize(8).fillColor(C.ink)
        .text(strs[i], x + PAD, y + PAD, { width: c.width - PAD * 2, align: c.align || 'left' });
      x += c.width;
    });
    doc.strokeColor(form ? C.line : C.soft).moveTo(left + usable, y).lineTo(left + usable, y + h).stroke();
    y += h;
  };

  drawHeader();
  if (!rows.length) {
    doc.font(F.r).fontSize(9).fillColor(C.muted)
      .text('No records for this period.', left, y + 12, { width: usable, align: 'center' });
    y += 34;
  } else {
    rows.forEach((r, i) => drawRow(r, { fill: !form && i % 2 ? C.zebra : null }));
    if (totals) drawRow(totals, { bold: true, fill: C.head });
  }

  // ── Extra summary blocks (e.g. revenue by department) ──────
  for (const ex of extras) {
    const need = 24 + ex.rows.length * 15;
    if (y + 16 + need > bottomLimit()) { doc.addPage(); y = nextPageHeader(); } else y += 16;
    doc.font(F.b).fontSize(10).fillColor(C.ink).text(ex.title, left, y, { width: 320, lineBreak: false });
    y += 16;
    ex.rows.forEach(([label, value, bold]) => {
      doc.font(bold ? F.b : F.r).fontSize(9).fillColor(C.ink)
        .text(label, left, y, { width: 220, lineBreak: false })
        .text(value, left + 220, y, { width: 100, align: 'right', lineBreak: false });
      doc.strokeColor(C.soft).lineWidth(0.3).moveTo(left, y + 12).lineTo(left + 320, y + 12).stroke();
      y += 15;
    });
  }

  // ── Immigration form: totals + signature block ─────────────
  if (form) {
    if (y + 90 > bottomLimit()) { doc.addPage(); y = nextPageHeader(); }
    y += 14;
    doc.font(F.b).fontSize(9).fillColor(C.ink).text(`Total guests lodged: ${rows.length}`, left, y, { lineBreak: false });
    y += 34;
    const seg = usable / 3;
    ['Prepared by (Name & Signature)', "Manager's Name & Signature", 'Date / Official Stamp'].forEach((label, i) => {
      const x = left + i * seg;
      doc.strokeColor(C.line).lineWidth(0.6).moveTo(x, y).lineTo(x + seg - 24, y).stroke();
      doc.font(F.r).fontSize(8).fillColor(C.muted).text(label, x, y + 4, { width: seg - 24, lineBreak: false });
    });
  }

  // ── Footer on every page ───────────────────────────────────
  const range = doc.bufferedPageRange();
  for (let i = 0; i < range.count; i++) {
    doc.switchToPage(range.start + i);
    const keep = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc.font(F.r).fontSize(7).fillColor(C.muted)
      .text(footerNote || (hotel.name || ''), left, doc.page.height - 20, { width: usable / 2, lineBreak: false })
      .text(`Page ${i + 1} of ${range.count}`, left + usable / 2, doc.page.height - 20, { width: usable / 2, align: 'right', lineBreak: false });
    doc.page.margins.bottom = keep;
  }
  return doc;
};