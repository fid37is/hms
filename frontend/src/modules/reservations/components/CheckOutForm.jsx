import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import * as resApi   from '../../../lib/api/reservationApi';
import * as folioApi from '../../../lib/api/folioApi';
import { printInvoice } from '../../../lib/api/folioApi';
import { formatDate, formatCurrency } from '../../../utils/format';
import LoadingSpinner from '../../../components/shared/LoadingSpinner';
import { FileText, Percent } from 'lucide-react';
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

  const addPayment = useMutation({
    mutationFn: (d) => folioApi.addPayment(folio.id, d),
    onSuccess: () => {
      toast.success('Payment recorded');
      setPayAmount(''); setPayNotes(''); setShowPay(false);
      refetch();
      qc.invalidateQueries(['folio-res', res.id]);
      qc.invalidateQueries(['reservations']);
      qc.invalidateQueries(['reservation', res.id]);
    },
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
              <button onClick={() => { setShowPay(true); setPayAmount(String(Math.round(balance / 100))); }}
                className="btn-primary text-xs">
                Collect Payment
              </button>
              {canDiscount && (
                <button onClick={() => setShowDisc(true)} className="btn-secondary text-xs flex items-center gap-1.5">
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
              <div className="grid grid-cols-2 gap-3">
                <div className="form-group">
                  <label className="label">Amount (₦)</label>
                  <input type="number" className="input" min="1" max={balance}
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
                  onClick={() => addPayment.mutate({ amount: Math.round(Number(payAmount) * 100), method: payMethod, notes: payNotes })}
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

      {/* Actions */}
      <div className="flex gap-2 justify-end">
        {folio && (
          <button onClick={() => printInvoice({ folioId: folio.id })} className="btn-secondary text-sm flex items-center gap-1.5">
            <FileText size={14} /> Print Invoice
          </button>
        )}
        {folio && (
          <button onClick={() => navigate(`/folio/${folio.id}`)} className="btn-secondary text-sm">
            View Folio
          </button>
        )}
        {onExtend && (
          <button onClick={onExtend} className="btn-secondary text-sm">
            Extend Stay
          </button>
        )}
        <button
          onClick={confirmCheckOut}
          disabled={checkOut.isPending}
          className="btn-primary text-sm"
        >
          {checkOut.isPending ? 'Checking out…' : balance > 0 ? 'Check Out (Unsettled)' : 'Confirm Check-out'}
        </button>
      </div>
    </div>
  );
}