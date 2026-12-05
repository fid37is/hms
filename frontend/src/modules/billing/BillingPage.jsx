import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  CreditCard, Plus, CheckCircle2, Search, FileText, Eye, Users, History,
} from 'lucide-react';
import * as folioApi from '../../lib/api/folioApi';
import * as resApi   from '../../lib/api/reservationApi';
import LoadingSpinner from '../../components/shared/LoadingSpinner';
import Modal from '../../components/shared/Modal';
import ActionMenu from '../../components/shared/ActionMenu';
import PaymentForm from './components/PaymentForm';
import { suggestedPaymentDate } from '../../utils/backdate';
import GroupPaymentForm from './components/GroupPaymentForm';
import AddChargeForm from './components/AddChargeForm';
import { formatCurrency, formatDate } from '../../utils/format';
import { groupTitle } from '../../utils/group';
import toast from 'react-hot-toast';
import { useSubscriptionGate } from '../../hooks/useSubscriptionGate';
import SubscriptionPaywall from '../../components/shared/SubscriptionPaywall';

const sum = (rows, key) => rows.reduce((s, f) => s + (f[key] || 0), 0);

const VIEWS = [
  { value: 'outstanding', label: 'Outstanding' },
  { value: 'settled',     label: 'Paid'        },
  { value: 'all',         label: 'All'         },
];

const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysAgo = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return ymd(d); };

// Open bills, grouped the way they are billed:
//   • stays on a booking group's bill     → one block per group (pay once, one invoice)
//   • one guest with several loose stays  → one block, with an offer to combine them into one account
//   • everything else                     → a plain row (that includes guests who pay their own bill)
function buildBlocks(folios, groups, combineLoose = true) {
  const blocks = [];
  const byGroup = new Map();
  const byGuest = new Map();

  for (const f of folios) {
    const r = f.reservations;
    if (r?.group_id && !r.pay_separately) {
      if (!byGroup.has(r.group_id)) {
        const g = groups[r.group_id] || { kind: 'host', payer: null };
        const b = { type: 'group', key: `g-${r.group_id}`, groupId: r.group_id, kind: g.kind, payer: g.payer, folios: [] };
        byGroup.set(r.group_id, b); blocks.push(b);
      }
      byGroup.get(r.group_id).folios.push(f);
    } else if (combineLoose && r?.guests?.id && !r.group_id) {
      if (!byGuest.has(r.guests.id)) byGuest.set(r.guests.id, []);
      byGuest.get(r.guests.id).push(f);
      blocks.push({ type: 'guest-slot', guestId: r.guests.id, folio: f });
    } else {
      blocks.push({ type: 'single', key: f.id, folios: [f] });
    }
  }

  // guests with 2+ loose stays become one block (at the position of their first stay)
  const out = [];
  const placed = new Set();
  for (const b of blocks) {
    if (b.type !== 'guest-slot') { out.push(b); continue; }
    const list = byGuest.get(b.guestId);
    if (list.length < 2) { out.push({ type: 'single', key: b.folio.id, folios: [b.folio] }); continue; }
    if (placed.has(b.guestId)) continue;
    placed.add(b.guestId);
    out.push({ type: 'guest', key: `u-${b.guestId}`, guestId: b.guestId, guest: list[0].reservations.guests, folios: list });
  }
  return out;
}

export default function BillingPage() {
  const { isLocked } = useSubscriptionGate();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [view, setView] = useState('outstanding');   // outstanding | settled | all
  const [from, setFrom] = useState('');              // check-out window, paid / all views only
  const [to, setTo]     = useState('');
  const [payFolio, setPayFolio] = useState(null);      // folio to record payment on
  const [payGroup, setPayGroup] = useState(null);      // group block to record one payment for
  const [chargeFolio, setChargeFolio] = useState(null);

  useEffect(() => {
    const id = setTimeout(() => { setDebouncedSearch(search.trim()); setPage(1); }, 350);
    return () => clearTimeout(id);
  }, [search]);

  const changeView = (v) => {
    setView(v); setPage(1);
    // history opens on the last 30 days; the person can widen it or clear it
    if (v !== 'outstanding' && !from && !to) setFrom(daysAgo(30));
  };

  const { data, isLoading } = useQuery({
    queryKey: ['open-folios', view, from, to, debouncedSearch, page],
    queryFn: () => folioApi.getOpenFolios({
      page, limit: 25, view,
      ...(view !== 'outstanding' && from ? { from } : {}),
      ...(view !== 'outstanding' && to   ? { to }   : {}),
      ...(debouncedSearch ? { search: debouncedSearch } : {}),
    }).then(r => r.data.data),
    keepPreviousData: true,
  });

  const combine = useMutation({
    mutationFn: (block) => {
      const [first, ...rest] = block.folios;
      return resApi.createGroup(first.reservations.id, {
        kind: 'host', payer_guest_id: block.guestId, with: rest.map(f => f.reservations.id),
      });
    },
    onSuccess: () => {
      toast.success('Stays combined into one account');
      qc.invalidateQueries(['open-folios']); qc.invalidateQueries(['reservations']); qc.invalidateQueries(['res-group']);
    },
    onError: (e) => toast.error(e.response?.data?.message || 'Could not combine the stays'),
  });

  if (isLocked) return <SubscriptionPaywall />;

  const groups = data?.groups || {};
  const folios = data?.data || [];
  const summary = data?.summary || { count: 0, charges: 0, payments: 0, balance: 0 };
  const blocks = buildBlocks(folios, groups, view === 'outstanding');
  const total = data?.total || 0;

  const confirmCombine = (block) => {
    if (window.confirm(`Combine ${block.folios.length} stays of ${block.guest?.full_name} into one account?\n\nThey will be paid and invoiced together. You can still set any stay to pay on its own.`))
      combine.mutate(block);
  };

  // ── one folio row (also used inside a block) ──
  const FolioRow = ({ f, inBlock }) => {
    const res = f.reservations;
    const guest = res?.guests;
    const room = res?.rooms;
    const bal = f.balance || 0;
    const own = res?.group_id && res?.pay_separately ? groups[res.group_id] : null;
    const grouped = !!res?.group_id && !res?.pay_separately;

    return (
      <tr className="table-row cursor-pointer" onClick={() => navigate(`/folio/${f.id}`)}>
        <td className="table-td" style={inBlock ? { paddingLeft: 28, boxShadow: 'inset 3px 0 0 var(--brand-subtle)' } : undefined}>
          <span className="font-mono text-xs font-medium whitespace-nowrap" style={{ color: 'var(--brand)' }}>{f.folio_no}</span>
        </td>
        <td className="table-td">
          {guest ? (
            <div>
              <p className="text-sm font-medium" style={{ color: 'var(--text-base)' }}>{guest.full_name}</p>
              {own
                ? <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Pays own bill · {groupTitle(own.kind, own.payer)}</p>
                : guest.phone && <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{guest.phone}</p>}
            </div>
          ) : <span style={{ color: 'var(--text-muted)' }}>—</span>}
        </td>
        <td className="table-td">
          {room
            ? <span className="font-medium text-sm whitespace-nowrap" style={{ color: 'var(--text-base)' }}>Room {room.number}</span>
            : <span style={{ color: 'var(--text-muted)' }}>TBA</span>}
        </td>
        <td className="table-td text-xs" style={{ color: 'var(--text-sub)' }}>
          {res ? (<><p>{formatDate(res.check_in_date)}</p><p style={{ color: 'var(--text-muted)' }}>→ {res.check_out_date ? formatDate(res.check_out_date) : 'Open'}</p></>) : '—'}
        </td>
        <td className="table-td font-mono text-sm">{formatCurrency(f.total_charges || 0)}</td>
        <td className="table-td font-mono text-sm" style={{ color: 'var(--s-green-text)' }}>{formatCurrency(f.total_payments || 0)}</td>
        <td className="table-td">
          <span className="font-mono text-sm font-semibold" style={{ color: bal > 0 ? 'var(--s-red-text)' : 'var(--s-green-text)' }}>
            {formatCurrency(bal)}
          </span>
        </td>
        <td className="table-td">
          <div className="flex items-center justify-end gap-1" onClick={e => e.stopPropagation()}>
            {bal > 0 ? (
              <button onClick={() => setPayFolio(f)} className="btn-primary text-xs px-3 py-1 whitespace-nowrap" title="Record payment">
                <CreditCard size={12} /> Pay
              </button>
            ) : (
              <span className="text-xs font-medium px-2 py-1 rounded-md whitespace-nowrap"
                style={{ backgroundColor: 'var(--s-green-bg)', color: 'var(--s-green-text)' }}>Paid</span>
            )}
            <ActionMenu iconOnly title="More actions" items={[
              ...(f.status === 'open' ? [{ label: 'Add charge', icon: Plus, onClick: () => setChargeFolio(f) }] : []),
              { label: 'View folio', icon: Eye, onClick: () => navigate(`/folio/${f.id}`) },
              { label: grouped ? 'Print invoice (this room only)' : 'Print invoice', icon: FileText,
                onClick: () => folioApi.printInvoice({ folioId: f.id, scope: 'room' }) },
            ]} />
          </div>
        </td>
      </tr>
    );
  };

  // ── header row of a group / same-guest block ──
  const BlockHeader = ({ block }) => {
    const charges = sum(block.folios, 'total_charges');
    const paid    = sum(block.folios, 'total_payments');
    const bal     = sum(block.folios, 'balance');
    const isGroup = block.type === 'group';
    const title   = isGroup ? groupTitle(block.kind, block.payer) : block.guest?.full_name;
    const sub     = isGroup
      ? `${block.folios.length} stays on one account · one payment, one invoice`
      : `${block.folios.length} ${view === 'outstanding' ? 'open ' : ''}stays not combined yet`;
    const first   = block.folios[0].reservations;

    return (
      <tr style={{ backgroundColor: 'var(--bg-subtle)' }}>
        <td className="table-td" colSpan={4}>
          <div className="flex items-center gap-2">
            <Users size={14} style={{ color: 'var(--brand)', flexShrink: 0 }} />
            <div>
              <p className="text-sm font-semibold" style={{ color: 'var(--text-base)' }}>{title}</p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{sub}</p>
            </div>
          </div>
        </td>
        <td className="table-td font-mono text-sm font-medium">{formatCurrency(charges)}</td>
        <td className="table-td font-mono text-sm font-medium" style={{ color: 'var(--s-green-text)' }}>{formatCurrency(paid)}</td>
        <td className="table-td">
          <span className="font-mono text-sm font-semibold" style={{ color: bal > 0 ? 'var(--s-red-text)' : 'var(--s-green-text)' }}>
            {formatCurrency(bal)}
          </span>
        </td>
        <td className="table-td">
          <div className="flex items-center justify-end gap-1">
            {isGroup && bal > 0 ? (
              <button onClick={() => setPayGroup({ reservationId: first.id, balance: bal, stays: block.folios.length, defaultDate: suggestedPaymentDate(first) })}
                className="btn-primary text-xs px-3 py-1 whitespace-nowrap">
                <CreditCard size={12} /> Pay All
              </button>
            ) : isGroup ? (
              <button onClick={() => folioApi.printInvoice({ folioId: block.folios[0].id })}
                className="btn-secondary text-xs px-3 py-1 whitespace-nowrap">
                <FileText size={12} /> Invoice
              </button>
            ) : (
              <button onClick={() => confirmCombine(block)} disabled={combine.isPending}
                className="btn-secondary text-xs px-3 py-1 whitespace-nowrap">
                Combine
              </button>
            )}
            <ActionMenu iconOnly title="More actions" items={[
              { label: isGroup ? 'Print group invoice' : 'Print combined invoice', icon: FileText,
                onClick: () => isGroup
                  ? folioApi.printInvoice({ folioId: block.folios[0].id })
                  : folioApi.printInvoice({ guestId: block.guestId }) },
            ]} />
          </div>
        </td>
      </tr>
    );
  };

  return (
    <div className="space-y-5">

      {/* Tabs */}
      <div className="flex gap-0.5 p-1 rounded-lg w-fit" style={{ backgroundColor: 'var(--bg-subtle)' }}>
        {VIEWS.map(v => (
          <button key={v.value} onClick={() => changeView(v.value)}
            className="px-3 py-1 text-xs font-medium rounded-md transition-all whitespace-nowrap"
            style={{
              backgroundColor: view === v.value ? 'var(--bg-surface)' : 'transparent',
              color:           view === v.value ? 'var(--text-base)'  : 'var(--text-muted)',
              boxShadow:       view === v.value ? 'var(--shadow-xs)'  : 'none',
            }}>
            {v.label}
          </button>
        ))}
      </div>

      {/* Header stats */}
      <div className="grid grid-cols-3 gap-4">
        {(view === 'outstanding' ? [
          { label: 'Open Folios',         value: summary.count },
          { label: 'Outstanding Balance', value: formatCurrency(summary.balance), color: summary.balance > 0 ? 'var(--s-red-text)' : 'var(--s-green-text)' },
          { label: 'Avg. per Folio',      value: summary.count ? formatCurrency(Math.round(summary.balance / summary.count)) : '—' },
        ] : view === 'settled' ? [
          { label: 'Paid Bills',   value: summary.count },
          { label: 'Total Billed', value: formatCurrency(summary.charges) },
          { label: 'Collected',    value: formatCurrency(summary.payments), color: 'var(--s-green-text)' },
        ] : [
          { label: 'Bills',       value: summary.count },
          { label: 'Collected',   value: formatCurrency(summary.payments), color: 'var(--s-green-text)' },
          { label: 'Outstanding', value: formatCurrency(summary.balance), color: summary.balance > 0 ? 'var(--s-red-text)' : 'var(--s-green-text)' },
        ]).map(s => (
          <div key={s.label} className="stat-card">
            <p className="stat-label">{s.label}</p>
            <p className="text-2xl font-semibold mt-1" style={{ color: s.color || 'var(--text-base)' }}>
              {isLoading ? '—' : s.value}
            </p>
          </div>
        ))}
      </div>

      {/* Controls */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative w-56">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input className="input pl-8 text-sm" placeholder="Guest, room, folio…" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        {view !== 'outstanding' && (
          <div className="flex items-center gap-2">
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>Checked out</span>
            <input type="date" className="input text-sm" style={{ width: 'auto' }} value={from}
              max={to || undefined} onChange={e => { setFrom(e.target.value); setPage(1); }} />
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>to</span>
            <input type="date" className="input text-sm" style={{ width: 'auto' }} value={to}
              min={from || undefined} onChange={e => { setTo(e.target.value); setPage(1); }} />
            {(from || to) && (
              <button className="btn-secondary text-xs px-3 py-1.5 whitespace-nowrap"
                onClick={() => { setFrom(''); setTo(''); setPage(1); }}>All time</button>
            )}
          </div>
        )}
        <div className="flex-1" />
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {view === 'outstanding'
            ? `${total} open folio${total !== 1 ? 's' : ''} with balance`
            : view === 'settled'
              ? `${total} paid bill${total !== 1 ? 's' : ''}`
              : `${total} bill${total !== 1 ? 's' : ''}`}
        </span>
      </div>

      {/* Folios table */}
      <div className="card overflow-hidden">
        {isLoading ? (
          <div className="py-12"><LoadingSpinner center /></div>
        ) : folios.length === 0 ? (
          <div className="py-16 text-center space-y-2">
            {view === 'outstanding' && !debouncedSearch
              ? <CheckCircle2 size={32} className="mx-auto" style={{ color: 'var(--s-green-text)', opacity: 0.5 }} />
              : <History size={32} className="mx-auto" style={{ color: 'var(--text-muted)', opacity: 0.5 }} />}
            <p className="text-sm font-medium" style={{ color: 'var(--text-base)' }}>
              {debouncedSearch ? 'No matching bills'
                : view === 'outstanding' ? 'All bills are settled'
                : 'No bills in this period'}
            </p>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {debouncedSearch ? 'Try a different search or date range'
                : view === 'outstanding' ? 'Nothing is owed right now. Past bills are under the Paid tab.'
                : 'Widen the dates or choose All time'}
            </p>
            {view === 'outstanding' && !debouncedSearch && (
              <button className="btn-secondary text-xs px-3 py-1.5 mt-2" onClick={() => changeView('settled')}>
                View paid bills
              </button>
            )}
          </div>
        ) : (
          <table className="w-full">
            <thead>
              <tr>
                {['Folio', 'Guest', 'Room', 'Check-in / out', 'Charges', 'Paid', 'Balance', ''].map(h => (
                  <th key={h} className="table-th">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {blocks.map(block => block.type === 'single'
                ? <FolioRow key={block.key} f={block.folios[0]} />
                : (
                  <GroupedRows key={block.key}>
                    <BlockHeader block={block} />
                    {block.folios.map(f => <FolioRow key={f.id} f={f} inBlock />)}
                  </GroupedRows>
                ))}
            </tbody>
          </table>
        )}
      </div>

      {/* Pagination */}
      {total > 25 && (
        <div className="flex items-center justify-between">
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Page {page} of {Math.ceil(total / 25)}</p>
          <div className="flex gap-2">
            <button onClick={() => setPage(p => Math.max(1, p - 1))} disabled={page === 1} className="btn-secondary text-xs px-3">Prev</button>
            <button onClick={() => setPage(p => p + 1)} disabled={page * 25 >= total} className="btn-secondary text-xs px-3">Next</button>
          </div>
        </div>
      )}

      {/* Payment modal */}
      <Modal open={!!payFolio} onClose={() => setPayFolio(null)} title={`Record Payment — ${payFolio?.folio_no || ''}`}>
        {payFolio && (
          <PaymentForm
            folioId={payFolio.id}
            balance={payFolio.balance || 0}
            defaultDate={suggestedPaymentDate(payFolio.reservations)}
            onSuccess={() => { setPayFolio(null); qc.invalidateQueries(['open-folios']); toast.success('Payment recorded'); }}
          />
        )}
      </Modal>

      {/* Group payment modal */}
      <Modal open={!!payGroup} onClose={() => setPayGroup(null)} title="Record Group Payment">
        {payGroup && (
          <GroupPaymentForm
            reservationId={payGroup.reservationId} balance={payGroup.balance} stays={payGroup.stays} defaultDate={payGroup.defaultDate}
            onSuccess={() => {
              setPayGroup(null);
              qc.invalidateQueries(['open-folios']); qc.invalidateQueries(['res-group']); qc.invalidateQueries(['reservations']);
            }}
          />
        )}
      </Modal>

      {/* Add charge modal */}
      <Modal open={!!chargeFolio} onClose={() => setChargeFolio(null)} title={`Add Charge — ${chargeFolio?.folio_no || ''}`}>
        {chargeFolio && (
          <AddChargeForm
            folioId={chargeFolio.id}
            onSuccess={() => { setChargeFolio(null); qc.invalidateQueries(['open-folios']); }}
          />
        )}
      </Modal>
    </div>
  );
}

// <tbody> children must be rows; a fragment keeps a header row and its stays together
function GroupedRows({ children }) { return <>{children}</>; }