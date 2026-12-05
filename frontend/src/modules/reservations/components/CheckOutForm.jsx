import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import * as resApi   from '../../../lib/api/reservationApi';
import * as folioApi from '../../../lib/api/folioApi';
import { printInvoice } from '../../../lib/api/folioApi';
import { formatDate, formatCurrency } from '../../../utils/format';
import LoadingSpinner from '../../../components/shared/LoadingSpinner';
import { FileText, Percent, Eye, CalendarPlus } from 'lucide-react';
import ActionMenu from '../../../components/shared/ActionMenu';
import { groupTitle } from '../../../utils/group';
import { useAuthStore } from '../../../store/authStore';
import { calcDiscount } from '../../../utils/pricing';
import toast from 'react-hot-toast';

const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'mobile_money'];

export default function CheckOutForm({ reservation: res, onSuccess, onExtend }) {
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [payAmount,   setPayAmount]   = useState('');
  const [payMethod,   setPayMethod]   = useState('cash');
  const [payNotes,    setPayNotes]    = useState('');
  const [showPay,     setShowPay]     = useState(false);
  const [payScope,    setPayScope]    = useState('room');   // 'room' | 'group' — when the stay is on a group bill

  // Goodwill discount: a one-off reduction of what is still owed (e.g. the bill was a surprise)
  const canDiscount = useAuthStore(st => st.hasPermission('billing:discount'));
  const [showDisc,   setShowDisc]   = useState(false);
  const [discType,   setDiscType]   = useState('fixed');
  const [discValue,  setDiscValue]  = useState('');
  const [discReason, setDiscReason] = useState('');

  const { data: folio, isLoading, refetch } = useQuery({
    queryKey: ['folio-res', res.id],
    queryFn:  () => folioApi.getFolioByReservation(res.id).then(r => r.data.data),
    retry: false,
    // folio only exists after check-in — don't throw, just return null
    throwOnError: false,
  });

  // Booked together with other stays: when this stay is on the group's bill, payment can cover the whole group
  const { data: group } = useQuery({
    queryKey: ['res-group', res.id],
    queryFn:  () => resApi.getGroup(res.id).then(r => r.data.data),
    enabled:  !!res.group_id,
  });
  const me           = group?.members?.find(m => m.id === res.id);
  const onGroupBill  = !!group?.group_id && !!me && !me.pay_separately;
  const groupBalance = group?.combined_balance || 0;
  const groupSize    = group?.members?.filter(m => !m.pay_separately).length || 0;

  const afterPayment = () => {
    setPayAmount(''); setPayNotes(''); setShowPay(false); setPayScope('room');
    refetch();
    ['folio-res', 'res-group', 'open-folios', 'folio'].forEach(k => qc.invalidateQueries([k]));
    qc.invalidateQueries(['reservations']);
    qc.invalidateQueries(['reservation', res.id]);
  };

  const addPayment = useMutation({
    mutationFn: ({ scope, ...d }) => scope === 'group' ? resApi.payGroup(res.id, d) : folioApi.addPayment(folio.id, d),
    onSuccess: (_r, v) => { toast.success(v.scope === 'group' ? 'Group payment recorded' : 'Payment recorded'); afterPayment(); },
    onError: (e) => toast.error(e.response?.data?.message || 'Payment failed'),
  });

  const goodwill = useMutation({
    mutationFn: (d) => resApi.applyGoodwillDiscount(res.id, d),
    onSuccess: (r) => {
      toast.success(`Discount of ${formatCurrency(r?.data?.data?.amount || 0)} applied`);
      setShowDisc(false); setDiscValue(''); setDiscReason('');
      refetch();
      qc.invalidateQueries(['folio-res', res.id]);
      qc.invalidateQueries(['reservations']);
      qc.invalidateQueries(['reservation', res.id]);
    },
    onError: (e) => toast.error(e.response?.data?.message || 'Failed to apply discount'),
  });

  const checkOut = useMutation({
    mutationFn: () => resApi.checkOut(res.id),
    onSuccess: (r) => {
      const due = r?.data?.data?.balance_due || 0;
      toast.success(due > 0 ? `Guest checked out — ${formatCurrency(due)} still unsettled` : 'Guest checked out');
      qc.invalidateQueries(['folio-res', res.id]);
      qc.invalidateQueries(['rooms']);
      qc.invalidateQueries(['hk-tasks']); // the room is now dirty with a cleaning task
      onSuccess();
    },
    // For an open stay the server posts any outstanding nights before checking the balance — reload the folio
    onError:   (e) => { toast.error(e.response?.data?.message || 'Check-out failed'); refetch(); },
  });

  if (isLoading) return <LoadingSpinner center />;

  const totalCharges  = folio?.total_charges  || 0;
  const totalPayments = folio?.total_payments  || 0;
  const balance       = folio?.balance         || 0;

  const discKobo   = discType === 'fixed' ? Math.round((Number(discValue) || 0) * 100) : Number(discValue) || 0;
  const discAmount = calcDiscount(balance, discType, discKobo);

  const confirmCheckOut = () => {
    if (balance > 0 && !window.confirm(
      `${formatCurrency(balance)} is still unpaid. Check out ${res.guests?.full_name || 'the guest'} anyway?\n\nThe bill stays open and you can print an invoice and collect payment later.`
    )) return;
    checkOut.mutate();
  };

  return (
    <div className="space-y-4" style={{paddingTop: 12}}>

      {/* Summary */}
      <div className="rounded-lg p-4 space-y-2" style={{ backgroundColor: 'var(--bg-subtle)' }}>
        {[
          ['Guest',         res.guests?.full_name],
          ['Room',          res.rooms?.number ? `Room ${res.rooms.number}` : '—'],
          ['Checked in',    formatDate(res.actual_check_in || res.check_in_date)],
          ['Check-out',     res.check_out_date ? formatDate(res.check_out_date) : 'Today (open stay)'],
          ['Total Charges', formatCurrency(totalCharges)],
          ['Total Paid',    formatCurrency(totalPayments)],
        ].map(([label, value]) => (
          <div key={label} className="flex justify-between text-sm">
            <span style={{ color: 'var(--text-muted)' }}>{label}</span>
            <span className="font-medium" style={{ color: 'var(--text-base)' }}>{value}</span>
          </div>
        ))}
        <div className="flex justify-between text-sm font-semibold pt-2"
          style={{ borderTop: '1px solid var(--border-soft)' }}>
          <span style={{ color: 'var(--text-base)' }}>Balance Due</span>
          <span style={{ color: balance > 0 ? 'var(--s-red-text)' : 'var(--s-green-text)' }}>
            {balance > 0 ? formatCurrency(balance) : '✓ Settled'}
          </span>
        </div>
        {onGroupBill && groupSize > 1 && (
          <div className="flex justify-between text-xs">
            <span style={{ color: 'var(--text-muted)' }}>{groupTitle(group.kind, group.payer)} · {groupSize} stays</span>
            <span className="font-medium" style={{ color: 'var(--text-sub)' }}>
              Group balance {groupBalance > 0 ? formatCurrency(groupBalance) : 'settled'}
            </span>
          </div>
        )}
      </div>

      {/* Outstanding balance — collect payment inline */}
      {balance > 0 && (
        <div className="space-y-3 rounded-lg p-4"
          style={{ backgroundColor: 'var(--s-yellow-bg)', border: '1px solid var(--s-yellow-text)' }}>
          <p className="text-sm font-semibold" style={{ color: 'var(--s-yellow-text)' }}>
            Outstanding balance of {formatCurrency(balance)}. Collect payment now, or check out and settle later — print an invoice to send to whoever is paying.
          </p>
          {!showPay && !showDisc && (
            <div className="flex gap-2">
              <button onClick={() => { setShowPay(true); setPayScope('room'); setPayAmount(String(Math.round(balance / 100))); }}
                className="btn-primary text-xs flex-1 whitespace-nowrap">
                Collect Payment
              </button>
              {canDiscount && (
                <button onClick={() => setShowDisc(true)} className="btn-secondary text-xs flex-1 whitespace-nowrap">
                  <Percent size={12} /> Give Discount
                </button>
              )}
            </div>
          )}
          {showDisc && (
            <div className="space-y-3">
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                One-off goodwill discount off the {formatCurrency(balance)} still owed. It is added to the bill
                on top of any discount already agreed.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="form-group">
                  <label className="label">Type</label>
                  <select className="input" value={discType} onChange={e => { setDiscType(e.target.value); setDiscValue(''); }}>
                    <option value="fixed">Fixed amount (₦)</option>
                    <option value="percent">Percentage (%)</option>
                  </select>
                </div>
                <div className="form-group">
                  <label className="label">{discType === 'percent' ? 'Percent off' : 'Amount off (₦)'}</label>
                  <input type="number" className="input" min="0" max={discType === 'percent' ? 100 : Math.floor(balance / 100)}
                    value={discValue} onChange={e => setDiscValue(e.target.value)} />
                </div>
              </div>
              <input type="text" className="input" placeholder="Reason (required) — e.g. goodwill, manager approval"
                value={discReason} onChange={e => setDiscReason(e.target.value)} />
              {discAmount > 0 && (
                <div className="flex justify-between text-sm">
                  <span style={{ color: 'var(--text-muted)' }}>Discount −{formatCurrency(discAmount)}</span>
                  <span className="font-semibold" style={{ color: 'var(--text-base)' }}>
                    New balance {formatCurrency(balance - discAmount)}
                  </span>
                </div>
              )}
              <div className="flex gap-2 justify-end">
                <button
                  onClick={() => goodwill.mutate({ discount_type: discType, discount_value: discKobo, reason: discReason.trim() })}
                  disabled={goodwill.isPending || discAmount <= 0 || !discReason.trim()}
                  className="btn-primary text-xs">
                  {goodwill.isPending ? 'Applying…' : 'Apply Discount'}
                </button>
                <button onClick={() => setShowDisc(false)} className="btn-secondary text-xs">Cancel</button>
              </div>
            </div>
          )}
          {showPay && (
            <div className="space-y-3">
              {onGroupBill && groupBalance > balance && (
                <div className="form-group">
                  <label className="label">Apply payment to</label>
                  <select className="input" value={payScope}
                    onChange={e => {
                      setPayScope(e.target.value);
                      setPayAmount(String(Math.round((e.target.value === 'group' ? groupBalance : balance) / 100)));
                    }}>
                    <option value="room">This room only — {formatCurrency(balance)}</option>
                    <option value="group">All {groupSize} stays on the group bill — {formatCurrency(groupBalance)}</option>
                  </select>
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                <div className="form-group">
                  <label className="label">Amount (₦)</label>
                  <input type="number" className="input" min="1" max={(payScope === 'group' ? groupBalance : balance) / 100}
                    value={payAmount} onChange={e => setPayAmount(e.target.value)} />
                </div>
                <div className="form-group">
                  <label className="label">Method</label>
                  <select className="input" value={payMethod} onChange={e => setPayMethod(e.target.value)}>
                    {PAYMENT_METHODS.map(m => (
                      <option key={m} value={m}>{m.replace('_', ' ')}</option>
                    ))}
                  </select>
                </div>
              </div>
              <input type="text" className="input" placeholder="Notes (optional)"
                value={payNotes} onChange={e => setPayNotes(e.target.value)} />
              <div className="flex gap-2 justify-end">
                <button
                  onClick={() => addPayment.mutate({ scope: payScope, amount: Math.round(Number(payAmount) * 100), method: payMethod, notes: payNotes })}
                  disabled={addPayment.isPending || !payAmount}
                  className="btn-primary text-xs">
                  {addPayment.isPending ? 'Recording…' : 'Record Payment'}
                </button>
                <button onClick={() => setShowPay(false)} className="btn-secondary text-xs">Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Actions — Print Invoice and the rest in one menu, the main action on its own full-width row */}
      <div className="flex flex-col gap-2">
        {(folio || onExtend) && (
          <div className="flex gap-2">
            {folio && (
              <button onClick={() => printInvoice({ folioId: folio.id })}
                className="btn-secondary text-sm flex-1 whitespace-nowrap">
                <FileText size={14} /> {onGroupBill && groupSize > 1 ? 'Group Invoice' : 'Print Invoice'}
              </button>
            )}
            <ActionMenu label="More" className="flex-1" items={[
              { label: 'View Folio', icon: Eye, hidden: !folio, onClick: () => navigate(`/folio/${folio.id}`) },
              { label: res.check_out_date ? 'Extend Stay' : 'Set Check-out', icon: CalendarPlus, hidden: !onExtend, onClick: onExtend },
              { label: 'Print invoice (this room only)', icon: FileText, hidden: !(folio && onGroupBill && groupSize > 1),
                onClick: () => printInvoice({ folioId: folio.id, scope: 'room' }) },
            ]} />
          </div>
        )}
        <button
          onClick={confirmCheckOut}
          disabled={checkOut.isPending}
          className="btn-primary text-sm w-full whitespace-nowrap"
        >
          {checkOut.isPending ? 'Checking out…' : balance > 0 ? 'Check Out (Unsettled)' : 'Confirm Check-out'}
        </button>
      </div>
    </div>
  );
}