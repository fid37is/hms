import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import * as resApi from '../../../lib/api/reservationApi';
import DiscountFields from './DiscountFields';
import { formatCurrency, formatDate } from '../../../utils/format';
import { discountFromForm, discountPayload, discountFormFromReservation, discountNote } from '../../../utils/pricing';
import toast from 'react-hot-toast';

// Add, change or remove a discount on an existing reservation — before arrival,
// or mid-stay (the room charge on the open folio is reduced to match).
export default function DiscountForm({ reservation: res, onSuccess, onClose }) {
  const inHouse = res.status === 'checked_in';
  // An open stay (started with no check-out date) has no stay total: its discount is per night,
  // and every night stays charged at the full rate with the discount shown as its own line.
  const isOpen  = !res.check_out_date || !!res.open_stay;
  const nights  = res.check_out_date ? Math.ceil((new Date(res.check_out_date) - new Date(res.check_in_date)) / 86400000) : 0;
  const gross   = isOpen ? res.rate_per_night : res.rate_per_night * nights;

  const [discount, setDiscount] = useState(() => discountFormFromReservation(res));

  const amount        = discountFromForm(gross, discount, nights);
  const missingReason = amount > 0 && !discount.reason.trim();
  const hadDiscount   = (res.discount_amount || 0) > 0;
  const unchanged     =
    JSON.stringify(discountPayload(discount)) === JSON.stringify(discountPayload(discountFormFromReservation(res)));

  const save = useMutation({
    mutationFn: () => {
      const p = discountPayload(discount);
      return resApi.applyDiscount(res.id,
        p.discount_type
          ? { discount_type: p.discount_type, discount_value: p.discount_value, discount_scope: p.discount_scope, reason: p.discount_reason }
          : { discount_type: 'none' });
    },
    onSuccess: (r) => { toast.success(r.data.message || 'Discount updated'); onSuccess(); },
    onError:   (e) => toast.error(e.response?.data?.message || 'Failed to update discount'),
  });

  // Booked on a rate plan (and no earlier discount): its price already is the discount
  if (res.rate_plan_id && !res.discount_type) {
    return (
      <div className="flex flex-col gap-5" style={{ paddingTop: 12 }}>
        <div className="rounded-lg p-4 space-y-2" style={{ backgroundColor: 'var(--bg-subtle)' }}>
          {[
            ['Guest', res.guests?.full_name],
            ['Rate',  `${formatCurrency(res.rate_per_night)}/night · ${res.rate_plan_name || 'Rate plan'}`],
          ].map(([label, value]) => (
            <div key={label} className="flex justify-between text-sm gap-4">
              <span style={{ color: 'var(--text-muted)' }}>{label}</span>
              <span className="font-medium text-right" style={{ color: 'var(--text-base)' }}>{value}</span>
            </div>
          ))}
        </div>
        <DiscountFields ratePlan={{ name: res.rate_plan_name || 'Rate plan' }} />
        <div className="flex justify-end">
          <button type="button" onClick={onClose} className="btn-secondary">Close</button>
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={e => { e.preventDefault(); save.mutate(); }}
      className="flex flex-col gap-5" style={{ paddingTop: 12 }}>

      <div className="rounded-lg p-4 space-y-2" style={{ backgroundColor: 'var(--bg-subtle)' }}>
        {[
          ['Guest',   res.guests?.full_name],
          ['Stay',    isOpen
            ? `${formatDate(res.check_in_date)} → ${res.check_out_date ? formatDate(res.check_out_date) : 'Open'} (charged nightly)`
            : `${formatDate(res.check_in_date)} → ${formatDate(res.check_out_date)} (${nights} night${nights !== 1 ? 's' : ''})`],
          ['Rate',    `${formatCurrency(res.rate_per_night)}/night${res.rate_plan_name ? ` · ${res.rate_plan_name}` : ''}`],
          ...(isOpen ? [] : [['Subtotal', formatCurrency(gross)]]),
          ...(hadDiscount ? [['Current discount', `− ${formatCurrency(res.discount_amount)}${isOpen ? ' per night' : discountNote(discountFormFromReservation(res), nights)}`]] : []),
        ].map(([label, value]) => (
          <div key={label} className="flex justify-between text-sm gap-4">
            <span style={{ color: 'var(--text-muted)' }}>{label}</span>
            <span className="font-medium text-right" style={{ color: 'var(--text-base)' }}>{value}</span>
          </div>
        ))}
      </div>

      <DiscountFields gross={gross} perNight={isOpen} nights={nights} value={discount} onChange={setDiscount} />

      {inHouse && (
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {isOpen
            ? 'The guest is in-house: every night already charged gets the discount as its own line, and later nights follow it. The full rate stays visible on each night.'
            : 'The guest is in-house: the room charge on their folio will be adjusted and the balance recalculated.'}
        </p>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        {hadDiscount && (
          <button type="button" className="btn-ghost" disabled={save.isPending}
            onClick={() => { setDiscount({ type: '', value: '', reason: '', scope: 'per_night' }); }}>
            Remove discount
          </button>
        )}
        <button type="submit" disabled={save.isPending || unchanged || missingReason} className="btn-primary">
          {save.isPending ? 'Saving…' : discount.type ? 'Apply Discount' : 'Save'}
        </button>
      </div>
    </form>
  );
}