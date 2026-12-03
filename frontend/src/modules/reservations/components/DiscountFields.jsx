import { Percent } from 'lucide-react';
import { useAuthStore } from '../../../store/authStore';
import { formatCurrency } from '../../../utils/format';
import { discountFromForm, discountValueKobo, NO_DISCOUNT } from '../../../utils/pricing';

// Reusable discount input: none / percentage / fixed ₦ amount, with a required
// reason. Hidden for staff without the billing:discount permission.
//
//   gross     stay total before discount (kobo) — or one night's rate when perNight is set
//   perNight  open stay (no check-out date): the discount is per night, not off a stay total
//   nights    nights in a fixed-date stay. A fixed amount can then be agreed two ways: off every
//             night ("Per night"), or once off the whole bill ("Off total bill")
//   value     { type: '' | 'percent' | 'fixed', value: string, reason: string }
//   onChange  (nextValue) => void
//   ratePlan  { name } — a rate plan is chosen: its price already IS the discount, so no extra
//             discount can be added (switch to the standard rate to apply one)
//   standardRate / planRate  nightly rates (kobo) used to show how much the plan saves
export default function DiscountFields({
  gross, value, onChange, locked = false, perNight = false, nights = 1,
  ratePlan = null, standardRate = 0, planRate = 0,
}) {
  const canDiscount = useAuthStore(s => s.hasPermission('billing:discount'));

  if (ratePlan) {
    const saving = standardRate > planRate ? standardRate - planRate : 0;
    const pct    = saving ? Math.round((saving / standardRate) * 100) : 0;
    return (
      <div className="flex flex-col gap-3">
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 18 }}>
          <div className="form-group" style={{ gap: 8 }}>
            <label className="label" htmlFor="df-type" style={{ margin: 0 }}>Discount</label>
            <select id="df-type" className="input" value="plan" disabled onChange={() => {}}>
              <option value="plan">{ratePlan.name} (rate plan)</option>
            </select>
          </div>
          <div className="form-group" style={{ gap: 8 }}>
            <label className="label" htmlFor="df-value" style={{ margin: 0 }}>Value</label>
            <input id="df-value" className="input" disabled readOnly
              value={saving ? `${formatCurrency(saving)} / night (${pct}%)` : 'Built into rate'} />
          </div>
        </div>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          Already applied through the rate plan, so no extra discount. Choose the standard rate to apply one.
        </p>
      </div>
    );
  }

  if (!canDiscount && !locked) return null;

  const d        = value || NO_DISCOUNT;
  // A per-night scope only exists for a fixed amount on a fixed-date stay (open stays are always per night)
  const showScope  = !perNight && d.type === 'fixed' && nights > 0;
  const nightly    = showScope && d.scope === 'per_night';
  const amount   = discountFromForm(gross, d, nights);
  const net      = Math.max(0, (gross || 0) - amount);
  const set      = (patch) => onChange({ ...d, ...patch });
  const disabled = locked || !canDiscount;

  return (
    <div className="flex flex-col gap-3">
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 18 }}>
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" htmlFor="df-type" style={{ margin: 0 }}>Discount</label>
          <select id="df-type" className="input" value={d.type} disabled={disabled}
            onChange={e => set({ type: e.target.value, value: e.target.value ? d.value : '' })}>
            <option value="">No discount</option>
            <option value="percent">Percentage (%)</option>
            <option value="fixed">Fixed amount (₦)</option>
          </select>
        </div>

        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" htmlFor="df-value" style={{ margin: 0 }}>
            {d.type === 'percent' ? 'Percent off'
              : d.type === 'fixed' ? (nightly || perNight ? 'Amount off per night (₦)' : 'Amount off bill (₦)')
              : 'Value'}
          </label>
          <input id="df-value" className="input" type="number" min="0"
            max={d.type === 'percent' ? 100 : undefined}
            step={d.type === 'percent' ? '0.5' : '1'}
            disabled={disabled || !d.type}
            placeholder={d.type === 'percent' ? 'e.g. 10' : d.type === 'fixed' ? 'e.g. 5000' : '—'}
            value={d.value} onChange={e => set({ value: e.target.value })} />
        </div>
      </div>

      {showScope && (
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" style={{ margin: 0 }}>Applies</label>
          <div className="flex gap-1 p-1 rounded-lg w-fit" style={{ backgroundColor: 'var(--bg-subtle)' }}>
            {[['per_night', 'Per night'], ['total', 'Off total bill']].map(([v, label]) => (
              <button key={v} type="button" disabled={disabled} onClick={() => set({ scope: v })}
                className="px-3 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap"
                style={{
                  backgroundColor: d.scope === v ? 'var(--bg-surface)' : 'transparent',
                  color:           d.scope === v ? 'var(--text-base)'  : 'var(--text-muted)',
                  boxShadow:       d.scope === v ? 'var(--shadow-xs)'  : 'none',
                }}>
                {label}
              </button>
            ))}
          </div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {nightly
              ? 'The amount is taken off every night of the stay.'
              : 'The amount is taken off once, from the whole stay total.'}
          </p>
        </div>
      )}

      {d.type && Number(d.value) > 0 && (
        <>
          <div className="form-group" style={{ gap: 8 }}>
            <label className="label" htmlFor="df-reason" style={{ margin: 0 }}>Reason *</label>
            <input id="df-reason" className="input" required disabled={disabled}
              placeholder="e.g. Loyal guest, corporate rate, manager approval"
              value={d.reason} onChange={e => set({ reason: e.target.value })} />
          </div>

          <div className="rounded-lg px-4 py-3 flex items-center justify-between"
            style={{ backgroundColor: 'var(--s-green-bg)', color: 'var(--s-green-text)' }}>
            <span className="text-sm flex items-center gap-2">
              <Percent size={13} />
              {nightly
                ? <>Discount −{formatCurrency(discountValueKobo(d) > (gross || 0) / nights ? Math.round((gross || 0) / nights) : discountValueKobo(d))}/night × {nights} = −{formatCurrency(amount)}</>
                : <>Discount −{formatCurrency(amount)}{perNight ? ' per night' : ''}</>}
            </span>
            <span className="text-sm font-semibold">Payable {formatCurrency(net)}{perNight ? ' / night' : ''}</span>
          </div>
          {d.type === 'fixed' && discountValueKobo(d) > (nightly ? (gross || 0) / nights : (gross || 0)) && (
            <p className="text-xs" style={{ color: 'var(--s-yellow-text)' }}>
              Discount is capped at the {perNight || nightly ? 'nightly rate' : 'stay total'}.
            </p>
          )}
        </>
      )}
    </div>
  );
}