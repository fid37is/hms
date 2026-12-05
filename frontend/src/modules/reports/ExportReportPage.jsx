import { useState } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowLeft, FileDown, Table, Printer, AlertTriangle } from 'lucide-react';
import * as reportApi from '../../lib/api/reportApi';
import LoadingSpinner from '../../components/shared/LoadingSpinner';
import { EXPORT_META } from './exportMeta';
import { printReport } from '../../utils/printReport';

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const monthStart = (o = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + o, 1); };
const monthEnd   = (o = 0) => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth() + o + 1, 0); };
const PRESETS = [
  { label: 'This month',   get: () => [ymd(monthStart()),   ymd(new Date())] },
  { label: 'Last month',   get: () => [ymd(monthStart(-1)), ymd(monthEnd(-1))] },
  { label: 'Last 30 days', get: () => { const d = new Date(); d.setDate(d.getDate() - 30); return [ymd(d), ymd(new Date())]; } },
  { label: 'This year',    get: () => [`${new Date().getFullYear()}-01-01`, ymd(new Date())] },
];
const STATUSES = [['', 'All statuses'], ['confirmed', 'Confirmed'], ['checked_in', 'In house'], ['checked_out', 'Checked out'], ['cancelled', 'Cancelled']];
const PAGE = 50;

// One report on screen — the same table that is exported — with filters and PDF / CSV export.
export default function ExportReportPage() {
  const { type } = useParams();
  const navigate = useNavigate();
  const meta = EXPORT_META[type];

  const [from, setFrom]     = useState(ymd(monthStart()));
  const [to, setTo]         = useState(ymd(new Date()));
  const [status, setStatus] = useState('');
  const [page, setPage]     = useState(1);
  const [busy, setBusy]     = useState('');

  const params = {
    ...(meta?.dated ? { date_from: from, date_to: to } : {}),
    ...(meta?.status && status ? { status } : {}),
  };

  const { data, isLoading, isError, error } = useQuery({
    queryKey: ['export-report', type, from, to, status],
    queryFn:  () => reportApi.getExport(type, params).then(r => r.data.data),
    enabled:  !!meta,
    keepPreviousData: true,
  });

  if (!meta) return <p style={{ color: 'var(--text-muted)' }}>Report not found</p>;

  const rows   = data?.rows || [];
  const pages  = Math.max(1, Math.ceil(rows.length / PAGE));
  const shown  = rows.slice((page - 1) * PAGE, page * PAGE);
  const cols   = data?.columns || [];

  const info    = data?.hotel_info || {};
  const place   = [info.address, info.city, info.state].filter(Boolean).join(', ');
  const missing = data && [!place && 'address', !info.phone && 'phone number'].filter(Boolean);

  const doExport = async (format) => {
    setBusy(format);
    await reportApi.downloadExport(type, params, format);
    setBusy('');
  };

  return (
    <div className="space-y-4">
      {/* Title + export buttons on one row */}
      <div className="flex items-center gap-3">
        <button onClick={() => navigate('/reports')} className="btn-ghost px-2 py-1.5" style={{ color: 'var(--text-muted)' }} title="Back to reports">
          <ArrowLeft size={16} />
        </button>
        <div className="flex-1 min-w-0">
          <h1 className="page-title truncate">{meta.title}</h1>
          {meta.hint && <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{meta.hint}</p>}
        </div>
        <div className="flex items-center gap-2 flex-shrink-0">
          <button onClick={() => printReport(data)} disabled={!data || isLoading} className="btn-secondary text-xs px-3 py-1.5 whitespace-nowrap">
            <Printer size={13} /> Print
          </button>
          <button onClick={() => doExport('pdf')} disabled={!!busy || isLoading} className="btn-secondary text-xs px-3 py-1.5 whitespace-nowrap">
            <FileDown size={13} /> {busy === 'pdf' ? 'Preparing…' : 'PDF'}
          </button>
          <button onClick={() => doExport('csv')} disabled={!!busy || isLoading} className="btn-secondary text-xs px-3 py-1.5 whitespace-nowrap">
            <Table size={13} /> {busy === 'csv' ? 'Preparing…' : 'CSV'}
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex items-end gap-3 flex-wrap">
        {meta.dated && (
          <>
            <div className="form-group">
              <label className="label" htmlFor="rp-from">From</label>
              <input id="rp-from" type="date" className="input text-sm" value={from} max={to}
                onChange={e => { setFrom(e.target.value); setPage(1); }} />
            </div>
            <div className="form-group">
              <label className="label" htmlFor="rp-to">To</label>
              <input id="rp-to" type="date" className="input text-sm" value={to} min={from}
                onChange={e => { setTo(e.target.value); setPage(1); }} />
            </div>
            <div className="flex gap-1.5 flex-wrap pb-1">
              {PRESETS.map(p => (
                <button key={p.label} className="btn-secondary text-xs px-2.5 py-1.5"
                  onClick={() => { const [f, t] = p.get(); setFrom(f); setTo(t); setPage(1); }}>{p.label}</button>
              ))}
            </div>
          </>
        )}
        {meta.status && (
          <div className="form-group">
            <label className="label" htmlFor="rp-status">Status</label>
            <select id="rp-status" className="input text-sm" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}>
              {STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        )}
      </div>

      {/* The lodging form must carry the hotel's address and phone */}
      {type === 'immigration' && missing?.length > 0 && (
        <div className="flex items-start gap-2 rounded-lg px-4 py-3 text-xs"
          style={{ backgroundColor: 'var(--s-amber-bg, rgba(245,158,11,0.12))', color: 'var(--s-amber-text, #d97706)' }}>
          <AlertTriangle size={14} className="mt-0.5 flex-shrink-0" />
          <span>The hotel's {missing.join(' and ')} {missing.length > 1 ? 'are' : 'is'} not set, and this form requires {missing.length > 1 ? 'them' : 'it'}.{' '}
            <Link to="/settings" className="underline font-medium">Add {missing.length > 1 ? 'them' : 'it'} in Settings</Link>.</span>
        </div>
      )}

      {/* The report, as it will be exported */}
      {isLoading ? <LoadingSpinner center /> : isError ? (
        <p className="text-sm" style={{ color: 'var(--s-red-text)' }}>{error?.response?.data?.message || 'Could not load this report'}</p>
      ) : (
        <div className="card overflow-hidden">
          <div className="px-4 py-4 text-center" style={{ borderBottom: '1px solid var(--border-soft)' }}>
            <p className="text-base font-bold tracking-wide" style={{ color: 'var(--text-base)' }}>{(data?.hotel || '').toUpperCase()}</p>
            {(place || info.phone) && (
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                {[place, info.phone && `Tel: ${info.phone}`].filter(Boolean).join('  ·  ')}
              </p>
            )}
            <p className="text-xs font-semibold mt-1" style={{ color: 'var(--text-base)' }}>{data?.title}</p>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{data?.subtitle || data?.periodLine}</p>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr>
                  {cols.map(c => (
                    <th key={c.label} className="table-th whitespace-nowrap" style={{ textAlign: c.align || 'left' }}>{c.label}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((r, i) => (
                  <tr key={i} className="table-row">
                    {r.map((v, j) => (
                      <td key={j} className="table-td text-xs" style={{ textAlign: cols[j]?.align || 'left' }}>{v === '' || v == null ? '—' : v}</td>
                    ))}
                  </tr>
                ))}
                {!rows.length && (
                  <tr><td colSpan={cols.length} className="table-td text-center py-10" style={{ color: 'var(--text-muted)' }}>
                    No records for this period</td></tr>
                )}
                {data?.totals && !!rows.length && page === pages && (
                  <tr style={{ backgroundColor: 'var(--bg-subtle)' }}>
                    {data.totals.map((v, j) => (
                      <td key={j} className="table-td text-xs font-semibold" style={{ textAlign: cols[j]?.align || 'left' }}>{v}</td>
                    ))}
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {rows.length > PAGE && (
            <div className="flex items-center justify-between px-4 py-3" style={{ borderTop: '1px solid var(--border-soft)' }}>
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {(page - 1) * PAGE + 1}–{Math.min(page * PAGE, rows.length)} of {rows.length}
              </span>
              <div className="flex gap-2">
                <button className="btn-secondary text-xs px-3 py-1.5" disabled={page === 1} onClick={() => setPage(p => p - 1)}>Previous</button>
                <button className="btn-secondary text-xs px-3 py-1.5" disabled={page === pages} onClick={() => setPage(p => p + 1)}>Next</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Summary blocks (revenue by department, receipts by method) */}
      {!!data?.extras?.length && (
        <div className="grid gap-4 md:grid-cols-2">
          {data.extras.map(ex => (
            <div key={ex.title} className="card overflow-hidden">
              <div className="card-header"><span className="text-sm font-semibold" style={{ color: 'var(--text-base)' }}>{ex.title}</span></div>
              <div className="px-4 py-2">
                {ex.rows.map(([label, value, bold]) => (
                  <div key={label} className="flex justify-between py-1.5 text-xs"
                    style={{ borderBottom: '1px solid var(--border-soft)', fontWeight: bold ? 600 : 400, color: 'var(--text-base)' }}>
                    <span>{label}</span><span>{value}</span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}