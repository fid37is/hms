import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import * as resApi  from '../../../lib/api/reservationApi';
import GuestSearch  from './GuestSearch';
import RoomPicker   from './RoomPicker';
import DiscountFields from './DiscountFields';
import BackdateNotice from './BackdateNotice';
import { classifyStay } from '../../../utils/backdate';
import { formatCurrency } from '../../../utils/format';
import { effectiveRate, discountFromForm, discountPayload, NO_DISCOUNT } from '../../../utils/pricing';
import toast from 'react-hot-toast';

const SOURCES = ['walk_in','phone','online','ota_booking_com','ota_expedia','corporate','referral'];

export default function ReservationForm({ onSuccess, onClose }) {
  const [form, setForm] = useState(() => ({
    guest_id: '', check_in_date: '', check_out_date: '',
    adults: '1', children: '0', booking_source: 'walk_in', special_requests: '',
  }));
  const [selectedGuest, setSelectedGuest] = useState(null);
  const [typeId,   setTypeId]   = useState('');
  const [room,     setRoom]     = useState(null);   // selected room object
  const [ratePlan, setRatePlan] = useState(null);   // null = standard rate
  const [discount, setDiscount] = useState({ ...NO_DISCOUNT });
  const [past, setPast] = useState({ paid: '', method: 'cash' });   // back-dated payment

  const create = useMutation({
    mutationFn: ({ backdated, ...d }) => backdated ? resApi.createBackdated(d) : resApi.createReservation(d),
    onSuccess: (r, v) => {
      toast.success(!v.backdated ? 'Reservation created'
        : r.data.data?.backdated === 'completed' ? 'Past stay recorded' : 'Back-dated stay recorded — guest checked in');
      onSuccess();
    },
    onError:   (e) => toast.error(e.response?.data?.message || 'Failed to create reservation'),
  });

  const handleChange = (e) => {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value }));
  };

  // Changing dates invalidates the room choice (RoomPicker also clears it when it
  // is no longer available); the rate plan is per type so it can stay.
  const handleDateChange = (e) => {
    const { name, value } = e.target;
    setForm(prev => ({ ...prev, [name]: value }));
  };

  const nights = form.check_in_date && form.check_out_date
    ? Math.ceil((new Date(form.check_out_date) - new Date(form.check_in_date)) / 86400000)
    : 0;

  const rate           = room ? effectiveRate(room, ratePlan) : 0;
  const gross          = rate * Math.max(nights, 0);
  const discountAmount = discountFromForm(gross, discount);
  const net            = gross - discountAmount;
  const maxOcc         = room?.room_types?.max_occupancy;
  const missingReason  = discountAmount > 0 && !discount.reason.trim();
  const kind           = classifyStay(form.check_in_date, form.check_out_date);
  const backdated      = kind === 'in_house' || kind === 'completed';

  return (
    <form onSubmit={e => {
      e.preventDefault();
      create.mutate({
        backdated,
        ...(backdated ? { paid_amount: Math.round((Number(past.paid) || 0) * 100), payment_method: past.method } : {}),
        guest_id:         form.guest_id,
        room_id:          room.id,
        check_in_date:    form.check_in_date,
        check_out_date:   form.check_out_date,
        adults:           Number(form.adults),
        children:         Number(form.children),
        booking_source:   form.booking_source,
        special_requests: form.special_requests || undefined,
        rate_per_night:   rate,
        ...(ratePlan ? { rate_plan_id: ratePlan.id } : {}),
        ...discountPayload(discount),
      });
    }} className="flex flex-col gap-5">

      {/* Guest */}
      <div className="form-group" style={{ gap: 8 }}>
        <label className="label" style={{ margin: 0 }}>Guest *</label>
        <GuestSearch
          selected={selectedGuest}
          onSelect={g => { setSelectedGuest(g); setForm(prev => ({ ...prev, guest_id: g?.id ?? '' })); }}
        />
      </div>

      {/* Dates */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" htmlFor="rf-cin" style={{ margin: 0 }}>Check-in Date *</label>
          <input id="rf-cin" name="check_in_date" type="date" className="input" required
            value={form.check_in_date} onChange={handleDateChange} />
        </div>
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" htmlFor="rf-cout" style={{ margin: 0 }}>Check-out Date *</label>
          <input id="rf-cout" name="check_out_date" type="date" className="input" required
            min={form.check_in_date || undefined} value={form.check_out_date} onChange={handleDateChange} />
        </div>
      </div>

      {/* Room type → rate → room */}
      <RoomPicker
        checkIn={form.check_in_date} checkOut={form.check_out_date}
        typeId={typeId} onTypeChange={setTypeId}
        roomId={room?.id || ''} onRoomChange={(id, r) => setRoom(r)}
        ratePlan={ratePlan} onRatePlanChange={setRatePlan}
      />

      {/* Guests */}
      <div className="grid grid-cols-2 gap-4">
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" htmlFor="rf-adults" style={{ margin: 0 }}>Adults</label>
          <input id="rf-adults" name="adults" type="number" min="1" max={maxOcc || 10}
            className="input" value={form.adults} onChange={handleChange} />
        </div>
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" htmlFor="rf-children" style={{ margin: 0 }}>Children</label>
          <input id="rf-children" name="children" type="number" min="0" className="input"
            value={form.children} onChange={handleChange} />
        </div>
      </div>

      {/* Booking source */}
      <div className="form-group" style={{ gap: 8 }}>
        <label className="label" htmlFor="rf-source" style={{ margin: 0 }}>Booking Source</label>
        <select id="rf-source" name="booking_source" className="input"
          value={form.booking_source} onChange={handleChange}>
          {SOURCES.map(s => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
        </select>
      </div>

      {/* Discount (needs billing:discount) */}
      {room && gross > 0 && (
        <DiscountFields gross={gross} value={discount} onChange={setDiscount} />
      )}

      {backdated && room && gross > 0 && (
        <BackdateNotice kind={kind} net={net} value={past} onChange={setPast} />
      )}

      {/* Special requests */}
      <div className="form-group" style={{ gap: 8 }}>
        <label className="label" htmlFor="rf-requests" style={{ margin: 0 }}>Special Requests</label>
        <textarea id="rf-requests" name="special_requests" rows={2} className="input"
          value={form.special_requests} onChange={handleChange} />
      </div>

      {/* Total estimate */}
      {gross > 0 && (
        <div className="rounded-lg px-4 py-3" style={{ backgroundColor: 'var(--brand-subtle)' }}>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium" style={{ color: 'var(--brand)' }}>
                {room?.room_types?.name} · Room {room?.number}
                {ratePlan && <span className="text-xs font-normal"> · {ratePlan.name}</span>}
              </p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-sub)' }}>
                {nights} night{nights !== 1 ? 's' : ''} × {formatCurrency(rate)}
                {discountAmount > 0 && <> · discount −{formatCurrency(discountAmount)}</>}
              </p>
            </div>
            <p className="text-lg font-bold" style={{ color: 'var(--brand)' }}>{formatCurrency(net)}</p>
          </div>
        </div>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        <button
          type="submit"
          disabled={create.isPending || !form.guest_id || !room || !form.check_in_date || !form.check_out_date || missingReason}
          className="btn-primary"
        >
          {create.isPending ? 'Saving…' : backdated ? (kind === 'completed' ? 'Record Past Stay' : 'Record Stay & Check In') : 'Create Reservation'}
        </button>
      </div>
    </form>
  );
}
