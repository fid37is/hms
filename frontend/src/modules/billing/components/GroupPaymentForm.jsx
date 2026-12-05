import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import * as resApi from '../../../lib/api/reservationApi';
import { formatCurrency } from '../../../utils/format';
import toast from 'react-hot-toast';

const todayLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

const METHODS = ['cash', 'card', 'bank_transfer', 'mobile_money'];

// One payment for every stay on a group's bill. It is shared out across the stays' folios, earliest check-in first.
// reservationId: any stay in the group · balance: what the group's bill still owes (kobo)
export default function GroupPaymentForm({ reservationId, balance, stays, defaultDate, onSuccess }) {
  const [form, setForm] = useState(() => ({ amount: (balance / 100).toFixed(2), method: 'cash', notes: '', received_at: defaultDate || todayLocal() }));

  const save = useMutation({
    mutationFn: (d) => resApi.payGroup(reservationId, d),
    onSuccess: () => { toast.success('Group payment recorded'); onSuccess(); },
    onError:   (e) => toast.error(e.response?.data?.message || 'Payment failed'),
  });

  const change = (e) => setForm(prev => ({ ...prev, [e.target.name]: e.target.value }));

  return (
    <form onSubmit={e => {
      e.preventDefault();
      save.mutate({
        amount: Math.round(Number(form.amount) * 100), method: form.method,
        ...(form.received_at ? { received_at: form.received_at } : {}),
        ...(form.notes.trim() ? { notes: form.notes.trim() } : {}),
      });
    }} className="space-y-4">
      <div className="rounded-lg px-4 py-3 flex justify-between text-sm" style={{ backgroundColor: 'var(--bg-subtle)' }}>
        <span style={{ color: 'var(--text-muted)' }}>Group balance{stays ? ` · ${stays} stays` : ''}</span>
        <span className="font-semibold" style={{ color: 'var(--s-red-text)' }}>{formatCurrency(balance)}</span>
      </div>
      <div className="form-group">
        <label className="label" htmlFor="gp-method">Payment Method *</label>
        <select id="gp-method" name="method" className="input" value={form.method} onChange={change}>
          {METHODS.map(m => <option key={m} value={m}>{m.replace(/_/g, ' ')}</option>)}
        </select>
      </div>
      <div className="form-group">
        <label className="label" htmlFor="gp-amount">Amount (₦) *</label>
        <input id="gp-amount" name="amount" type="number" min="0.01" step="0.01" max={balance / 100} required
          className="input" value={form.amount} onChange={change} />
      </div>
      <div className="form-group">
        <label className="label" htmlFor="gp-date">Payment date</label>
        <input id="gp-date" name="received_at" type="date" className="input" max={todayLocal()}
          value={form.received_at} onChange={change} />
        <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
          The day the money was actually received. Revenue is counted on this date.
        </p>
      </div>

      <div className="form-group">
        <label className="label" htmlFor="gp-notes">Notes</label>
        <input id="gp-notes" name="notes" className="input" placeholder="Reference, receipt no…"
          value={form.notes} onChange={change} />
      </div>
      <div className="flex justify-end gap-2 pt-1">
        <button type="submit" disabled={save.isPending} className="btn-primary">
          {save.isPending ? 'Recording…' : 'Record Group Payment'}
        </button>
      </div>
    </form>
  );
}