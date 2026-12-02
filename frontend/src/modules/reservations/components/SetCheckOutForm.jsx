import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import * as resApi from '../../../lib/api/reservationApi';
import { formatDate, formatCurrency } from '../../../utils/format';
import toast from 'react-hot-toast';

// An open stay has no check-out date. Once the guest says when they are leaving, set it here.
const dayAfter = (iso) => {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().split('T')[0];
};

export default function SetCheckOutForm({ reservation: res, onSuccess, onClose }) {
  const [checkOut, setCheckOut] = useState('');
  const minDate = dayAfter(String(res.check_in_date).slice(0, 10));

  const save = useMutation({
    mutationFn: () => resApi.updateReservation(res.id, { check_out_date: checkOut }),
    onSuccess: () => { toast.success('Check-out date set'); onSuccess(); },
    onError:   (e) => toast.error(e.response?.data?.message || 'Failed to set check-out date'),
  });

  return (
    <div className="space-y-4 pt-4">
      <div className="rounded-lg p-4 space-y-2" style={{ backgroundColor: 'var(--bg-subtle)' }}>
        {[
          ['Guest',      res.guests?.full_name],
          ['Room',       res.rooms?.number ? `Room ${res.rooms.number}` : '—'],
          ['Check-in',   formatDate(res.check_in_date)],
          ['Check-out',  'Not set (open stay)'],
          ['Rate/Night', formatCurrency(res.rate_per_night)],
        ].map(([label, value]) => (
          <div key={label} className="flex justify-between text-sm">
            <span style={{ color: 'var(--text-muted)' }}>{label}</span>
            <span className="font-medium" style={{ color: 'var(--text-base)' }}>{value}</span>
          </div>
        ))}
      </div>

      <div className="form-group">
        <label className="label" htmlFor="sco-date">Check-out Date *</label>
        <input id="sco-date" type="date" className="input" min={minDate}
          value={checkOut} onChange={e => setCheckOut(e.target.value)} />
        <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
          Nights keep being charged each day up to this date. If the guest leaves earlier, just check them out.
        </p>
      </div>

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        <button onClick={() => save.mutate()} disabled={save.isPending || !checkOut} className="btn-primary">
          {save.isPending ? 'Saving…' : 'Set Check-out Date'}
        </button>
      </div>
    </div>
  );
}
