import { useState, useEffect } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import * as resApi  from '../../../lib/api/reservationApi';
import * as roomApi from '../../../lib/api/roomApi';
import { formatDate, formatCurrency } from '../../../utils/format';
import DiscountFields from './DiscountFields';
import { useAuthStore } from '../../../store/authStore';
import { discountFromForm, discountPayload, discountFormFromReservation, discountNote } from '../../../utils/pricing';
import toast from 'react-hot-toast';

const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'mobile_money'];
const today = () => new Date().toISOString().split('T')[0];

export default function CheckInForm({ reservation: res, onSuccess, onClose }) {
  const [roomId,        setRoomId]        = useState(res.rooms?.id || '');
  const [paymentMode,   setPaymentMode]   = useState('pay_later');
  const [paidAmount,    setPaidAmount]    = useState('');
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [paymentNotes,  setPaymentNotes]  = useState('');
  const canDiscount = useAuthStore(s => s.hasPermission('billing:discount'));
  const [discount, setDiscount] = useState(() => discountFormFromReservation(res));

  // A booking with no check-out date is an open stay: nothing to adjust, nights are charged daily
  const hasCheckOut = !!res.check_out_date;
  // If check_out_date is in the past, default to today + original duration
  const originalNights = hasCheckOut ? Math.ceil(
    (new Date(res.check_out_date) - new Date(res.check_in_date)) / 86400000
  ) : 0;
  const checkOutIsPast = hasCheckOut && res.check_out_date < today();
  const defaultCheckOut = !hasCheckOut ? '' : checkOutIsPast
    ? (() => {
        const d = new Date();
        d.setDate(d.getDate() + originalNights);
        return d.toISOString().split('T')[0];
      })()
    : res.check_out_date;

  const [checkOutDate, setCheckOutDate] = useState(defaultCheckOut);

  // Always calculate nights from check_in_date to the (possibly adjusted) checkout date
  const effectiveCheckIn = today() > res.check_in_date ? today() : res.check_in_date;
  const isOpen   = !checkOutDate;
  const nights   = isOpen ? 0 : Math.max(1, Math.ceil((new Date(checkOutDate) - new Date(effectiveCheckIn)) / 86400000));
  const grossDue       = res.rate_per_night * nights;
  // An open stay has no total, so its discount is per night (rate_per_night is the base)
  const discountAmount = discountFromForm(isOpen ? res.rate_per_night : grossDue, discount, nights);
  const totalDue       = isOpen ? 0 : grossDue - discountAmount;          // net payable for the room
  const deposit    = res.deposit_paid ? (res.deposit_amount || 0) : 0;
  // User types in Naira — convert to kobo (* 100) for comparison against DB values
  const parsedPaid = paymentMode !== 'pay_later' ? (parseInt(paidAmount, 10) || 0) * 100 : 0;
  const balance    = totalDue - deposit - parsedPaid;

  const isDatesStale = res.check_in_date < today() || checkOutIsPast;

  // 'Full payment' follows the discounted total as it changes
  useEffect(() => {
    if (paymentMode === 'full') setPaidAmount(String(Math.ceil(Math.max(0, totalDue - deposit) / 100)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [totalDue, deposit, paymentMode]);

  const discountChanged =
    canDiscount && JSON.stringify(discountPayload(discount)) !== JSON.stringify(discountPayload(discountFormFromReservation(res)));
  const discountMissingReason = discountAmount > 0 && !discount.reason.trim();

  const { data: availableRooms } = useQuery({
    queryKey: ['rooms-available-checkin', effectiveCheckIn, checkOutDate, res.room_type_id],
    queryFn:  () => roomApi.checkAvailability({
      check_in_date:  effectiveCheckIn,
      check_out_date: checkOutDate || undefined,
      type_id:        res.room_type_id || undefined,
    }).then(r => r.data.data),
    enabled: !res.rooms?.id,
  });

  const assignRoom = useMutation({
    mutationFn: (rid) => resApi.assignRoom(res.id, { room_id: rid }),
    onError: (e) => toast.error(e.response?.data?.message || 'Failed to assign room'),
  });

  // Update reservation dates if they've been adjusted, then check in
  const updateRes = useMutation({
    mutationFn: (d) => resApi.updateReservation(res.id, d),
  });

  const applyDiscount = useMutation({
    mutationFn: (d) => resApi.applyDiscount(res.id, d),
    onError:    (e) => toast.error(e.response?.data?.message || 'Failed to apply discount'),
  });

  const checkIn = useMutation({
    mutationFn: (payload) => resApi.checkIn(res.id, payload),
    onSuccess: () => { toast.success('Guest checked in'); onSuccess(); },
    onError:   (e) => toast.error(e.response?.data?.message || 'Check-in failed'),
  });

  const handleCheckIn = async () => {
    // Assign room if not already done
    if (!res.rooms?.id && roomId) {
      await assignRoom.mutateAsync(roomId);
    }
    // If dates changed, update reservation first
    if ((checkOutDate || null) !== (res.check_out_date || null) || effectiveCheckIn !== res.check_in_date) {
      await updateRes.mutateAsync({
        check_in_date:  effectiveCheckIn,
        ...(checkOutDate ? { check_out_date: checkOutDate } : {}),
      });
    }
    // Then apply a new/changed/removed discount so check-in posts the net charge
    if (discountChanged) {
      const p = discountPayload(discount);
      await applyDiscount.mutateAsync(
        p.discount_type
          ? { discount_type: p.discount_type, discount_value: p.discount_value, discount_scope: p.discount_scope, reason: p.discount_reason }
          : { discount_type: 'none' }
      );
    }
    await checkIn.mutateAsync({
      payment_mode:   paymentMode,
      paid_amount:    paymentMode !== 'pay_later' ? parsedPaid : 0,
      payment_method: paymentMethod,
      payment_notes:  paymentNotes,
    });
  };

  // Derive booked room type name — from assigned room, available rooms list, or reservation join
  const bookedTypeName = res.rooms?.room_types?.name
    || availableRooms?.[0]?.room_types?.name
    || null;

  const selectedRoom = res.rooms?.id
    ? res.rooms
    : (availableRooms || []).find(r => r.id === roomId) || null;

  const isBusy    = checkIn.isPending || assignRoom.isPending || updateRes.isPending || applyDiscount.isPending;
  const canCheckIn = (res.rooms?.id || roomId) && !discountMissingReason &&
    !(isOpen && paymentMode === 'full') &&
    (paymentMode === 'pay_later' || parsedPaid > 0);

  return (
    <div className="space-y-4" style={{paddingTop: 12}}>

      {/* Stale dates warning */}
      {isDatesStale && (
        <div className="flex gap-2 rounded-lg px-4 py-3 text-sm"
          style={{ backgroundColor: 'var(--s-yellow-bg)', color: 'var(--s-yellow-text)' }}>
          <AlertTriangle size={15} className="flex-shrink-0 mt-0.5" />
          <div>
            <p className="font-semibold">Reservation dates are in the past</p>
            <p className="text-xs mt-0.5">Dates have been adjusted to today. Review before confirming.</p>
          </div>
        </div>
      )}

      {/* Booking summary */}
      <div className="rounded-lg p-4 space-y-2" style={{ backgroundColor: 'var(--bg-subtle)' }}>
        {[
          ['Guest',       res.guests?.full_name],
          ['Reservation', res.reservation_no],
          ['Room',        selectedRoom
            ? `Room ${selectedRoom.number}${selectedRoom.room_types?.name ? ` — ${selectedRoom.room_types.name}` : ''}`
            : bookedTypeName ? `${bookedTypeName} · unassigned` : '—'],
          ['Check-in',    formatDate(effectiveCheckIn)],
          ['Check-out',   isOpen ? 'Not set — open stay' : formatDate(checkOutDate)],
          ['Duration',    isOpen
            ? `Open · ${formatCurrency(res.rate_per_night)}/night, charged nightly`
            : `${nights} night${nights > 1 ? 's' : ''} @ ${formatCurrency(res.rate_per_night)}/night`],
          ...(res.rate_plan_name ? [['Rate plan', res.rate_plan_name]] : []),
          ...(discountAmount > 0
            ? (isOpen
                ? [['Discount', `− ${formatCurrency(discountAmount)} per night`]]
                : [['Subtotal', formatCurrency(grossDue)], ['Discount', `− ${formatCurrency(discountAmount)}${discountNote(discount, nights)}`]])
            : []),
          ['Total',       isOpen ? 'Charged nightly' : formatCurrency(totalDue)],
          ...(deposit > 0 ? [['Deposit Paid', formatCurrency(deposit)]] : []),
        ].map(([label, value]) => (
          <div key={label} className="flex justify-between text-sm">
            <span style={{ color: 'var(--text-muted)' }}>{label}</span>
            <span className="font-medium" style={{ color: 'var(--text-base)' }}>{value}</span>
          </div>
        ))}
      </div>

      {/* Adjust checkout if dates are stale */}
      {isDatesStale && (
        <div className="form-group">
          <label className="label">Adjust Check-out Date</label>
          <input type="date" className="input"
            value={checkOutDate}
            min={new Date(new Date(effectiveCheckIn).getTime() + 86400000).toISOString().split('T')[0]}
            onChange={e => {
              setCheckOutDate(e.target.value);
              if (paymentMode === 'full' && e.target.value) {
                const newNights = Math.max(1, Math.ceil((new Date(e.target.value) - new Date(effectiveCheckIn)) / 86400000));
                setPaidAmount(String(Math.round((res.rate_per_night * newNights - deposit) / 100)));
              }
            }} />
        </div>
      )}

      {/* Room assignment */}
      {!res.rooms?.id && (
        <div className="form-group">
          <label className="label">
            Assign Room *
            {bookedTypeName && (
              <span className="ml-2 text-xs font-normal px-1.5 py-0.5 rounded-full"
                style={{ backgroundColor: 'var(--brand-subtle)', color: 'var(--brand)' }}>
                {bookedTypeName} only
              </span>
            )}
          </label>
          <select className="input" value={roomId} onChange={e => setRoomId(e.target.value)} required>
            <option value="">Select room…</option>
            {(availableRooms || []).map(r => (
              <option key={r.id} value={r.id}>
                Room {r.number}{r.floor ? ` · Floor ${r.floor}` : ''} — {r.room_types?.name}
              </option>
            ))}
          </select>
          {availableRooms?.length === 0 && (
            <p className="text-xs mt-1" style={{ color: 'var(--s-red-text)' }}>
              No available rooms of the booked type for these dates
            </p>
          )}
        </div>
      )}

      {/* Discount — adjust the price for this guest before collecting payment.
          A rate-plan booking already carries its discount, so none can be added. */}
      {res.rate_plan_id && !res.discount_type && (
        <DiscountFields ratePlan={{ name: res.rate_plan_name || 'Rate plan' }} />
      )}
      {!(res.rate_plan_id && !res.discount_type) && (canDiscount || discountAmount > 0) && (
        <div className="space-y-2">
          <DiscountFields gross={isOpen ? res.rate_per_night : grossDue} perNight={isOpen} nights={nights}
            value={discount} onChange={setDiscount} locked={!canDiscount} />
        </div>
      )}

      {/* Payment collection */}
      <div className="space-y-3">
        <p className="label">Payment at Check-in</p>
        <div className="grid grid-cols-3 gap-2">
          {[
            { value: 'full',      label: 'Full Payment',    sub: formatCurrency(totalDue - deposit) },
            { value: 'partial',   label: 'Partial Payment', sub: 'Collect now, rest later' },
            { value: 'pay_later', label: 'Pay Later',       sub: 'Settle at check-out' },
          ].filter(opt => !(isOpen && opt.value === 'full')).map(opt => (
            <button key={opt.value} type="button"
              onClick={() => {
                setPaymentMode(opt.value);
                if (opt.value === 'full')      setPaidAmount(String(Math.round((totalDue - deposit) / 100)));
                if (opt.value === 'pay_later') setPaidAmount('');
              }}
              className="rounded-lg p-3 text-left border transition-all"
              style={{
                borderColor:     paymentMode === opt.value ? 'var(--brand)' : 'var(--border-base)',
                backgroundColor: paymentMode === opt.value ? 'var(--brand-subtle)' : 'transparent',
              }}>
              <p className="text-xs font-semibold"
                style={{ color: paymentMode === opt.value ? 'var(--brand)' : 'var(--text-base)' }}>
                {opt.label}
              </p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{opt.sub}</p>
            </button>
          ))}
        </div>

        {paymentMode !== 'pay_later' && (
          <div className="grid grid-cols-2 gap-3">
            <div className="form-group">
              <label className="label">Amount (₦) *</label>
              <input
                type="text"
                inputMode="numeric"
                className="input"
                value={paidAmount}
                onChange={e => {
                  // Integers only — no kobo/decimal for Naira
                  const raw = e.target.value.replace(/[^0-9]/g, '');
                  setPaidAmount(raw);
                }}
                placeholder="0"
                disabled={paymentMode === 'full'}
              />
            </div>
            <div className="form-group">
              <label className="label">Method</label>
              <select className="input" value={paymentMethod} onChange={e => setPaymentMethod(e.target.value)}>
                {PAYMENT_METHODS.map(m => (
                  <option key={m} value={m}>{m.replace('_', ' ')}</option>
                ))}
              </select>
            </div>
          </div>
        )}
        {paymentMode !== 'pay_later' && (
          <div className="form-group">
            <label className="label">Receipt / Reference No.</label>
            <input type="text" className="input" value={paymentNotes}
              onChange={e => setPaymentNotes(e.target.value)} placeholder="e.g. RCP-001, POS ref, bank teller no." />
          </div>
        )}
      </div>

      {/* Balance summary */}
      {isOpen ? (
        <div className="rounded-lg p-3 text-sm" style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-sub)' }}>
          Open stay — room charges are added each night until check-out.
        </div>
      ) : (
      <div className="rounded-lg p-3 flex justify-between text-sm"
        style={{ backgroundColor: balance > 0 ? 'var(--s-yellow-bg)' : 'var(--s-green-bg)' }}>
        <span style={{ color: balance > 0 ? 'var(--s-yellow-text)' : 'var(--s-green-text)' }}>
          {balance > 0 ? 'Balance remaining after check-in' : 'Fully paid ✓'}
        </span>
        <span className="font-bold" style={{ color: balance > 0 ? 'var(--s-yellow-text)' : 'var(--s-green-text)' }}>
          {balance > 0 ? formatCurrency(balance) : ''}
        </span>
      </div>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        <button onClick={handleCheckIn} disabled={isBusy || !canCheckIn}
          className="btn-primary">
          {isBusy ? 'Processing…' : 'Confirm Check-in'}
        </button>
      </div>
    </div>
  );
}