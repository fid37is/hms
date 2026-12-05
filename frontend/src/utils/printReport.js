// Prints an on-screen report (the data behind /reports/exports/:type) in the same layout as the PDF.
// Uses a hidden frame so the app's own chrome (sidebar, filters) never ends up on paper.

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

const buildHtml = (d) => {
  const info  = d.hotel_info || {};
  const place = [info.address, info.city, info.state].filter(Boolean).join(', ');
  const cols  = d.columns || [];
  const al    = (i) => (cols[i]?.align ? ` style="text-align:${cols[i].align}"` : '');
  const head  = cols.map((c, i) => `<th${al(i)}>${esc(c.label)}</th>`).join('');
  const body  = (d.rows || []).map(r => `<tr>${r.map((v, i) => `<td${al(i)}>${esc(v)}</td>`).join('')}</tr>`).join('')
    || `<tr><td colspan="${cols.length}" class="empty">No records for this period.</td></tr>`;
  const totals = d.totals && d.rows?.length
    ? `<tr class="tot">${d.totals.map((v, i) => `<td${al(i)}>${esc(v)}</td>`).join('')}</tr>` : '';
  const extras = (d.extras || []).map(ex => `
    <div class="extra"><h3>${esc(ex.title)}</h3>
      ${ex.rows.map(([l, v, b]) => `<div class="er${b ? ' b' : ''}"><span>${esc(l)}</span><span>${esc(v)}</span></div>`).join('')}
    </div>`).join('');

  const header = d.form ? `
    <div class="meta"><span>${esc(d.periodLine || '')}</span><span>Generated: ${esc(d.generated_at)}</span></div>
    <h1 class="form">${esc((d.hotel || '').toUpperCase())}</h1>
    <h2 class="form">${esc(d.title)}</h2>
    <div class="line"><span>NO. ..................</span><span>${esc(place.toUpperCase())}</span><span>TEL: ${esc(info.phone || '........................')}</span></div>`
    : `
    <div class="meta"><span class="hn">${esc(d.hotel)}</span><span>Generated: ${esc(d.generated_at)}</span></div>
    <div class="sub">${esc([place, info.phone && `Tel: ${info.phone}`].filter(Boolean).join('  ·  '))}</div>
    <h2>${esc(d.title)}</h2><div class="sub">${esc(d.subtitle || '')}</div>`;

  const sign = d.form ? `
    <p class="count">Total guests lodged: ${d.rows?.length || 0}</p>
    <div class="sig"><div>Prepared by (Name &amp; Signature)</div><div>Manager's Name &amp; Signature</div><div>Date / Official Stamp</div></div>` : '';

  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(d.title)}</title>
<style>
  @page { size: A4 landscape; margin: 12mm; }
  * { box-sizing: border-box; }
  body { font-family: Helvetica, Arial, sans-serif; color: #111827; font-size: 9pt; margin: 0; }
  .meta { display: flex; justify-content: space-between; color: #6b7280; font-size: 8pt; }
  .hn { color: #111827; font-weight: 700; font-size: 13pt; }
  .sub { color: #6b7280; font-size: 8.5pt; margin-top: 2px; }
  h1.form { text-align: center; font-size: 20pt; margin: 6px 0 2px; }
  h2.form { text-align: center; font-size: 11pt; text-decoration: underline; margin: 0 0 8px; }
  h2 { font-size: 12pt; margin: 8px 0 2px; }
  .line { display: flex; justify-content: space-between; font-weight: 700; font-size: 9pt; margin-bottom: 8px; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 0.6px solid #374151; padding: ${d.form ? '6px 4px' : '3px 4px'}; text-align: left; vertical-align: top; }
  th { background: #e5e7eb; font-size: 7.5pt; text-align: center; }
  thead { display: table-header-group; } tr { page-break-inside: avoid; }
  .tot td { font-weight: 700; background: #e5e7eb; }
  .empty { text-align: center; color: #6b7280; padding: 14px; }
  .extra { margin-top: 14px; width: 330px; page-break-inside: avoid; } .extra h3 { font-size: 10pt; margin: 0 0 4px; }
  .er { display: flex; justify-content: space-between; padding: 3px 0; border-bottom: 0.4px solid #d1d5db; } .er.b { font-weight: 700; }
  .count { font-weight: 700; margin: 12px 0 28px; }
  .sig { display: flex; gap: 28px; } .sig div { flex: 1; border-top: 0.8px solid #374151; padding-top: 4px; color: #6b7280; font-size: 8pt; }
</style></head><body>${header}
<table><thead><tr>${head}</tr></thead><tbody>${body}${totals}</tbody></table>
${extras}${sign}</body></html>`;
};

export const printReport = (data) => {
  const frame = document.createElement('iframe');
  frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden';
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open(); doc.write(buildHtml(data)); doc.close();
  setTimeout(() => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
    setTimeout(() => frame.remove(), 60000);
  }, 250);
};