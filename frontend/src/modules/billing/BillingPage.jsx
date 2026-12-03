import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  CreditCard, Plus, CheckCircle2, Search, FileText, Eye, Users,
} from 'lucide-react';
import * as folioApi from '../../lib/api/folioApi';
import * as resApi   from '../../lib/api/reservationApi';
import LoadingSpinner from '../../components/shared/LoadingSpinner';
import Modal from '../../components/shared/Modal';
import ActionMenu from '../../components/shared/ActionMenu';
import PaymentForm from './components/PaymentForm';
import GroupPaymentForm from './components/GroupPaymentForm';
import AddChargeForm from './components/AddChargeForm';
import { formatCurrency, formatDate } from '../../utils/format';
import { groupTitle } from '../../utils/group';
import toast from 'react-hot-toast';
import { useSubscriptionGate } from '../../hooks/useSubscriptionGate';
import SubscriptionPaywall from '../../components/shared/SubscriptionPaywall';

const sum = (rows, key) => rows.reduce((s, f) => s + (f[key] || 0), 0);

// Open bills, grouped the way they are billed:
//   • stays on a booking group's bill     → one block per group (pay once, one invoice)
//   • one guest with several loose stays  → one block, with an offer to combine them into one account
//   • everything else                     → a plain row (that includes guests who pay their own bill)
function buildBlocks(folios, groups) {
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
    } else if (r?.guests?.id && !r.group_id) {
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
  const [payFolio, setPayFolio] = useState(null);      // folio to record payment on
  const [payGroup, setPayGroup] = useState(null);      // group block to record one payment for
  const [chargeFolio, setChargeFolio] = useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ['open-folios', page],
    queryFn: () => folioApi.getOpenFolios({ page, limit: 25 }).then(r => r.data.data),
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
  const folios = (data?.data || []).filter(f => {
    if (!search) return true;
    const s = search.toLowerCase();
    const r = f.reservations;
    const g = r?.guests;
    const payer = r?.group_id ? groups[r.group_id]?.payer?.full_name : '';
    return (
      g?.full_name?.toLowerCase().includes(s) ||
      payer?.toLowerCase().includes(s) ||
      r?.reservation_no?.toLowerCase().includes(s) ||
      r?.rooms?.number?.toString().includes(s) ||
      f.folio_no?.toLowerCase().includes(s)
    );
  });

  const blocks = buildBlocks(folios, groups);
  const totalBalance = folios.reduce((sum, f) => sum + (f.balance || 0), 0);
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
            <button onClick={() => setPayFolio(f)} className="btn-primary text-xs px-3 py-1 whitespace-nowrap" title="Record payment">
              <CreditCard size={12} /> Pay
            </button>
            <ActionMenu iconOnly title="More actions" items={[
              { label: 'Add charge', icon: Plus, onClick: () => setChargeFolio(f) },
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
      : `${block.folios.length} open stays not combined yet`;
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
            {isGroup ? (
              <button onClick={() => setPayGroup({ reservationId: first.id, balance: bal, stays: block.folios.length })}
                className="btn-primary text-xs px-3 py-1 whitespace-nowrap">
                <CreditCard size={12} /> Pay All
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

      {/* Header stats */}
      <div className="grid grid-cols-3 gap-4">
        <div className="stat-card">
          <p className="stat-label">Open Folios</p>
          <p className="text-2xl font-semibold mt-1" style={{ color: 'var(--text-base)' }}>{isLoading ? '—' : total}</p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Outstanding Balance</p>
          <p className="text-2xl font-semibold mt-1" style={{ color: totalBalance > 0 ? 'var(--s-red-text)' : 'var(--s-green-text)' }}>
            {isLoading ? '—' : formatCurrency(totalBalance)}
          </p>
        </div>
        <div className="stat-card">
          <p className="stat-label">Avg. per Folio</p>
          <p className="text-2xl font-semibold mt-1" style={{ color: 'var(--text-base)' }}>
            {isLoading || !total ? '—' : formatCurrency(Math.round(totalBalance / total))}
          </p>
        </div>
      </div>

      {/* Controls */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="relative w-56">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input className="input pl-8 text-sm" placeholder="Guest, room, folio…" value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <div className="flex-1" />
        <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {folios.length} open folio{folios.length !== 1 ? 's' : ''} with balance
        </span>
      </div>

      {/* Folios table */}
      <div className="card overflow-hidden">
        {isLoading ? (
          <div className="py-12"><LoadingSpinner center /></div>
        ) : folios.length === 0 ? (
          <div className="py-16 text-center space-y-2">
            <CheckCircle2 size={32} className="mx-auto" style={{ color: 'var(--s-green-text)', opacity: 0.5 }} />
            <p className="text-sm font-medium" style={{ color: 'var(--text-base)' }}>
              {search ? 'No matching folios' : 'No outstanding balances'}
            </p>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {search ? 'Try a different search' : 'All open folios are settled'}
            </p>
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
            onSuccess={() => { setPayFolio(null); qc.invalidateQueries(['open-folios']); toast.success('Payment recorded'); }}
          />
        )}
      </Modal>

      {/* Group payment modal */}
      <Modal open={!!payGroup} onClose={() => setPayGroup(null)} title="Record Group Payment">
        {payGroup && (
          <GroupPaymentForm
            reservationId={payGroup.reservationId} balance={payGroup.balance} stays={payGroup.stays}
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
