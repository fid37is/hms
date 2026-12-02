import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Users } from 'lucide-react';
import * as resApi from '../../../lib/api/reservationApi';
import { formatCurrency, formatDate } from '../../../utils/format';
import { useAuthStore } from '../../../store/authStore';
import toast from 'react-hot-toast';

const METHODS = ['cash', 'card', 'bank_transfer', 'mobile_money'];

// Rooms booked together for one guest. By default they share one bill: the guest pays for all
// of them in one go. A room can be marked "pays separately" when that was agreed.
export default function GroupBilling({ reservation: res }) {
  const qc       = useQueryClient();
  const canPay   = useAuthStore(s => s.hasPermission('billing:payment'));
  const canEdit  = useAuthStore(s => s.hasPermission('reservations:update'));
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
    qc.invalidateQueries(['folio-res']);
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

  if (isLoading || !data?.group_id) return null;

  const combined = data.combined_balance || 0;

  return (
    <div>
      <div className="flex items-center gap-2 mb-2">
        <Users size={12} style={{ color: 'var(--text-muted)' }} />
        <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          Booking group · {data.members.length} room{data.members.length !== 1 ? 's' : ''}
        </p>
      </div>

      {data.members.map(m => (
        <div key={m.id} className="py-2" style={{ borderBottom: '1px solid var(--border-soft)' }}>
          <div className="flex justify-between items-start gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium" style={{ color: 'var(--text-base)' }}>
                {m.room_number ? `Room ${m.room_number}` : 'Room not assigned'}
                <span className="font-mono ml-2" style={{ color: 'var(--text-muted)' }}>{m.reservation_no}</span>
              </p>
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {formatDate(m.check_in_date)} → {m.check_out_date ? formatDate(m.check_out_date) : 'Open'} · {m.status.replace(/_/g, ' ')}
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
              <input type="checkbox" checked={m.pay_separately}
                disabled={!canEdit || toggleSeparate.isPending}
                onChange={e => toggleSeparate.mutate({ id: m.id, pay_separately: e.target.checked })}
                style={{ accentColor: 'var(--brand)' }} />
              Pays separately (not part of the group bill)
            </label>
          )}
        </div>
      ))}

      <div className="flex justify-between items-center py-2">
        <span className="text-xs font-semibold" style={{ color: 'var(--text-base)' }}>Group balance</span>
        <span className="text-xs font-semibold"
          style={{ color: combined > 0 ? 'var(--s-red-text)' : 'var(--s-green-text)' }}>
          {combined > 0 ? formatCurrency(combined) : 'Settled'}
        </span>
      </div>

      {canPay && combined > 0 && (
        <div className="rounded-lg p-3 space-y-3" style={{ backgroundColor: 'var(--bg-subtle)' }}>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            One payment for all rooms above (except any set to pay separately). It is shared out across the
            rooms' folios, earliest check-in first.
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
          <div className="flex justify-end">
            <button type="button" className="btn-primary text-xs"
              disabled={pay.isPending}
              onClick={() => pay.mutate({
                amount: Math.round(Number(amount || combined / 100) * 100),
                method, notes: notes || undefined,
              })}>
              {pay.isPending ? 'Recording…' : 'Collect group payment'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
