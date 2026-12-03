import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Users, FileText, UserMinus } from 'lucide-react';
import * as resApi from '../../../lib/api/reservationApi';
import { printInvoice } from '../../../lib/api/folioApi';
import { formatCurrency, formatDate } from '../../../utils/format';
import { groupTitle, groupExplainer } from '../../../utils/group';
import { useAuthStore } from '../../../store/authStore';
import ActionMenu from '../../../components/shared/ActionMenu';
import toast from 'react-hot-toast';

const METHODS = ['cash', 'card', 'bank_transfer', 'mobile_money'];

// Stays booked together under one person in charge (see utils/group.js).
// Stays on the group's account share one bill, one payment and one invoice; a stay can be set to pay
// its own bill instead.
export default function GroupBilling({ reservation: res }) {
  const qc       = useQueryClient();
  const canPay   = useAuthStore(s => s.hasPermission('billing:payment'));
  const canEdit  = useAuthStore(s => s.hasPermission('reservations:update'));
  const canInvoice = useAuthStore(s => s.hasPermission('billing:read'));
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('cash');
  const [notes,  setNotes]  = useState('');

  const { data, isLoading } = useQuery({
    queryKey: ['res-group', res.id],
    queryFn:  () => resApi.getGroup(res.id).then(r => r.data.data),
  });

  const refresh = () => {
    qc.invalidateQueries(['res-group']);
    qc.invalidateQueries(['reservations']);
    qc.invalidateQueries(['reservation']);
    qc.invalidateQueries(['folio-res']);
    qc.invalidateQueries(['open-folios']);
  };

  const toggleSeparate = useMutation({
    mutationFn: ({ id, pay_separately }) => resApi.updateReservation(id, { pay_separately }),
    onSuccess: () => refresh(),
    onError:   (e) => toast.error(e.response?.data?.message || 'Failed to update'),
  });

  const pay = useMutation({
    mutationFn: (d) => resApi.payGroup(res.id, d),
    onSuccess: () => { toast.success('Group payment recorded'); setAmount(''); setNotes(''); refresh(); },
    onError:   (e) => toast.error(e.response?.data?.message || 'Payment failed'),
  });

  const leave = useMutation({
    mutationFn: () => resApi.removeFromGroup(res.id),
    onSuccess: () => { toast.success('Removed from the group'); refresh(); },
    onError:   (e) => toast.error(e.response?.data?.message || 'Failed to remove'),
  });

  if (isLoading || !data?.group_id) return null;

  const payer    = data.payer;
  const payerName = payer?.full_name || 'the host';
  const combined = data.combined_balance || 0;
  // any stay already on the group bill can stand in for "print the group's invoice"
  const billMember = data.members.find(m => !m.pay_separately && m.folio);

  const confirmRemove = () => {
    if (window.confirm(`Take ${res.reservation_no} out of this group?\n\nIts bill stays as it is, but it will no longer be paid or invoiced together with the others.`))
      leave.mutate();
  };

  return (
    <div>
      <div className="flex items-center gap-2 mb-1">
        <Users size={12} style={{ color: 'var(--text-muted)' }} />
        <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          {groupTitle(data.kind, payer)} · {data.members.length} stay{data.members.length !== 1 ? 's' : ''}
        </p>
      </div>
      <p className="text-xs mb-2" style={{ color: 'var(--text-muted)' }}>{groupExplainer(data.kind, payer)}</p>

      {data.members.map(m => {
        const isPayer = !!payer && m.guest?.id === payer.id;
        return (
          <div key={m.id} className="py-2" style={{ borderBottom: '1px solid var(--border-soft)' }}>
            <div className="flex justify-between items-start gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium" style={{ color: 'var(--text-base)' }}>
                  {m.room_number ? `Room ${m.room_number}` : 'Room not assigned'}
                  {m.guest?.full_name && <span style={{ color: 'var(--text-sub)' }}> · {m.guest.full_name}</span>}
                </p>
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  <span className="font-mono">{m.reservation_no}</span> · {formatDate(m.check_in_date)} → {m.check_out_date ? formatDate(m.check_out_date) : 'Open'} · {m.status.replace(/_/g, ' ')}
                </p>
              </div>
              <p className="text-xs font-medium text-right flex-shrink-0" style={{ color: 'var(--text-base)' }}>
                {!m.folio ? 'Pays at check-in'
                  : m.folio.balance > 0 ? formatCurrency(m.folio.balance)
                  : 'Settled'}
              </p>
            </div>
            {m.status !== 'checked_out' && (
              <label className="flex items-center gap-2 text-xs mt-1 cursor-pointer" style={{ color: 'var(--text-sub)' }}>
                <input type="checkbox" checked={!m.pay_separately}
                  disabled={!canEdit || toggleSeparate.isPending}
                  onChange={e => toggleSeparate.mutate({ id: m.id, pay_separately: !e.target.checked })}
                  style={{ accentColor: 'var(--brand)' }} />
                {isPayer ? 'On the group bill' : `Charge to ${payerName}'s bill`}
              </label>
            )}
          </div>
        );
      })}

      <div className="flex justify-between items-center py-2">
        <span className="text-xs font-semibold" style={{ color: 'var(--text-base)' }}>Group bill balance</span>
        <span className="text-xs font-semibold"
          style={{ color: combined > 0 ? 'var(--s-red-text)' : 'var(--s-green-text)' }}>
          {combined > 0 ? formatCurrency(combined) : 'Settled'}
        </span>
      </div>

      {(canInvoice || canEdit) && (
        <div className="flex gap-2 mb-3">
          {canInvoice && (
            <button type="button" className="btn-secondary text-sm flex-1 whitespace-nowrap"
              disabled={!billMember}
              title={billMember ? 'One invoice for every stay on the group bill' : 'Nothing on the group bill has been checked in yet'}
              onClick={() => printInvoice({ reservationId: billMember.id })}>
              <FileText size={14} /> Group Invoice
            </button>
          )}
          {canEdit && (
            <ActionMenu label="More" className="flex-1"
              items={[{ label: 'Remove this stay from group', icon: UserMinus, danger: true, onClick: confirmRemove }]} />
          )}
        </div>
      )}

      {canPay && combined > 0 && (
        <div className="rounded-lg p-3 space-y-3" style={{ backgroundColor: 'var(--bg-subtle)' }}>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            One payment for every stay on the group bill. It is shared out across their folios, earliest check-in first.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div className="form-group">
              <label className="label" htmlFor="gb-amount">Amount (₦)</label>
              <input id="gb-amount" type="number" className="input" min="1" max={combined / 100}
                placeholder={String(combined / 100)} value={amount} onChange={e => setAmount(e.target.value)} />
            </div>
            <div className="form-group">
              <label className="label" htmlFor="gb-method">Method</label>
              <select id="gb-method" className="input" value={method} onChange={e => setMethod(e.target.value)}>
                {METHODS.map(m => <option key={m} value={m}>{m.replace('_', ' ')}</option>)}
              </select>
            </div>
          </div>
          <input type="text" className="input" placeholder="Notes (optional)" value={notes}
            onChange={e => setNotes(e.target.value)} />
          <button type="button" className="btn-primary text-sm w-full"
            disabled={pay.isPending}
            onClick={() => pay.mutate({
              amount: Math.round(Number(amount || combined / 100) * 100),
              method, notes: notes || undefined,
            })}>
            {pay.isPending ? 'Recording…' : 'Collect group payment'}
          </button>
        </div>
      )}
    </div>
  );
}
