import { History } from 'lucide-react';
import { formatCurrency } from '../../../utils/format';

// Back-dated entry UI, split in two so each piece sits where it belongs:
//   <BackdateBanner>  – context banner; place it directly under the date fields
//   <BackdateNotice>  – "already paid" fields; place it with the other money fields
//
//   kind   'in_house' | 'completed'  (from classifyStay)
//   net    amount payable after discount (kobo)
//   value  { paid: string (₦), method: string }
const isBackdated = (kind) => kind === 'in_house' || kind === 'completed';

export function BackdateBanner({ kind }) {
  if (!isBackdated(kind)) return null;
  return (
    <div className="rounded-lg p-3 text-sm flex items-start gap-2"
      style={{ backgroundColor: 'var(--s-yellow-bg)', color: 'var(--s-yellow-text)' }}>
      <History size={15} className="mt-0.5 flex-shrink-0" />
      <span>
        <strong>Back-dated entry.</strong>{' '}
        {kind === 'completed'
          ? 'This stay is already over, so it will be recorded as checked out. Room status is not changed.'
          : 'The guest is still staying, so they will be checked in now with the check-in dated to the stay.'}
      </span>
    </div>
  );
}

export default function BackdateNotice({ kind, net, value, onChange }) {
  if (!isBackdated(kind)) return null;

  const paidKobo = Math.round((Number(value.paid) || 0) * 100);
  const owing    = Math.max(0, (net || 0) - paidKobo);
  const set      = (patch) => onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-4">
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 18 }}>
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" htmlFor="bd-paid" style={{ margin: 0 }}>Already paid (₦)</label>
          <input id="bd-paid" className="input" type="number" min="0" max={net / 100}
            value={value.paid} onChange={e => set({ paid: e.target.value })} placeholder="0" />
        </div>
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" htmlFor="bd-method" style={{ margin: 0 }}>Payment method</label>
          <select id="bd-method" className="input" value={value.method} onChange={e => set({ method: e.target.value })}>
            <option value="cash">Cash</option>
            <option value="card">Card</option>
            <option value="bank_transfer">Bank transfer</option>
            <option value="mobile_money">Mobile money</option>
            <option value="other">Other</option>
          </select>
        </div>
      </div>

      <div className="flex items-center justify-between text-sm">
        <span style={{ color: owing > 0 ? 'var(--s-red-text)' : 'var(--s-green-text)' }}>
          {owing > 0 ? `Outstanding ${formatCurrency(owing)}` : 'Fully paid'}
        </span>
        <button type="button" className="btn-ghost text-xs"
          onClick={() => set({ paid: String(Math.round((net || 0) / 100)) })}>
          Mark fully paid
        </button>
      </div>
    </div>
  );
}
