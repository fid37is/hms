import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import * as resApi  from '../../../lib/api/reservationApi';
import GuestSearch  from './GuestSearch';
import RoomPicker   from './RoomPicker';
import DiscountFields from './DiscountFields';
import BackdateNotice, { BackdateBanner } from './BackdateNotice';
import { classifyStay, localToday } from '../../../utils/backdate';
import { formatCurrency } from '../../../utils/format';
import { effectiveRate, discountFromForm, discountPayload, NO_DISCOUNT } from '../../../utils/pricing';
import toast from 'react-hot-toast';

// 'online' is deliberately absent: it is stamped by the public website booking flow only.
const SOURCES = ['walk_in','phone','ota_booking_com','ota_expedia','corporate','referral'];

// groupWith: an existing reservation of the same guest — this room is added to its booking group
// (rooms in a group share one bill unless a room is set to pay separately).
export default function ReservationForm({ onSuccess, onClose, groupWith = null }) {
  const [form, setForm] = useState(() => {
    const today = localToday();
    const src   = groupWith?.check_in_date ? String(groupWith.check_in_date).slice(0, 10) : '';
    return {
      guest_id: groupWith?.guests?.id || '',
      check_in_date:  groupWith ? (src > today ? src : today) : '',
      check_out_date: groupWith?.check_out_date ? String(groupWith.check_out_date).slice(0, 10) : '',
      adults: '1', children: '0', booking_source: 'walk_in', special_requests: '',
    };
  });
  const [selectedGuest, setSelectedGuest] = useState(groupWith?.guests || null);
  const [typeId,   setTypeId]   = useState('');
  const [room,     setRoom]     = useState(null);   // selected room object
  const [ratePlan, setRatePlan] = useState(null);   // null = standard rate
  const [discount, setDiscount] = useState({ ...NO_DISCOUNT });
  const [past, setPast] = useState({ paid: '', method: 'cash' });   // back-dated payment
  const [ownerNote, setOwnerNote] = useState('');                    // note for a no-charge (owner) stay
  const qc = useQueryClient();

  const create = useMutation({
    mutationFn: ({ backdated, ...d }) => backdated ? resApi.createBackdated(d) : resApi.createReservation(d),
    onSuccess: (r, v) => {
      toast.success(!v.backdated ? 'Reservation created'
        : r.data.data?.backdated === 'completed' ? 'Past stay recorded' : 'Back-dated stay recorded — guest checked in');
      onSuccess();
    },
    onError:   (e) => toast.error(e.response?.data?.message || 'Failed to create reservation'),
  });

  // Owner is not paying: block the room out as in use (checked in now, nothing billed)
  const ownerUse = useMutation({
    mutationFn: (d) => resApi.createOwnerUse(d),
    onSuccess: () => {
      toast.success('Room marked in use — no charge');
      qc.invalidateQueries(['rooms']); qc.invalidateQueries(['rooms-available']);
      onSuccess();
    },
    onError: (e) => toast.error(e.response?.data?.message || 'Failed to mark room in use'),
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
  // An open stay (no check-out date) has no total: its discount is per night
  const openStay       = !!form.check_in_date && !form.check_out_date;
  const discountAmount = discountFromForm(openStay ? rate : gross, discount);
  const net            = gross - (openStay ? 0 : discountAmount);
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
        check_out_date:   form.check_out_date || null,
        adults:           Number(form.adults),
        children:         Number(form.children),
        booking_source:   form.booking_source,
        special_requests: form.special_requests || undefined,
        rate_per_night:   rate,
        ...(ratePlan ? { rate_plan_id: ratePlan.id } : {}),
        ...(groupWith ? { group_with: groupWith.id } : {}),
        ...discountPayload(discount),
      });
    }} className="flex flex-col gap-5">

      {/* Guest */}
      <div className="form-group" style={{ gap: 8 }}>
        <label className="label" style={{ margin: 0 }}>Guest *</label>
        {groupWith ? (
          <div className="px-3 py-2 rounded-md border" style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-soft)' }}>
            <p className="text-sm font-medium" style={{ color: 'var(--text-base)' }}>{groupWith.guests?.full_name}</p>
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              Adding another room to booking {groupWith.reservation_no}. Rooms booked together share one bill.
            </p>
          </div>
        ) : (
          <GuestSearch
            selected={selectedGuest}
            onSelect={g => { setSelectedGuest(g); setForm(prev => ({ ...prev, guest_id: g?.id ?? '' })); }}
          />
        )}
      </div>

      {/* Dates */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" htmlFor="rf-cin" style={{ margin: 0 }}>Check-in Date *</label>
          <input id="rf-cin" name="check_in_date" type="date" className="input" required
            value={form.check_in_date} onChange={handleDateChange} />
        </div>
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" htmlFor="rf-cout" style={{ margin: 0 }}>Check-out Date</label>
          <input id="rf-cout" name="check_out_date" type="date" className="input"
            min={form.check_in_date || undefined} value={form.check_out_date} onChange={handleDateChange} />
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Optional — leave blank if the guest has no set departure. Nights are charged daily until check-out.
          </p>
        </div>
      </div>

      {/* Context for past dates, right under the dates it explains */}
      <BackdateBanner kind={kind} />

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
      {room && (gross > 0 || (openStay && rate > 0)) && (
        <DiscountFields gross={openStay ? rate : gross} perNight={openStay} value={discount} onChange={setDiscount} />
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

      {/* Open stay: no check-out date, so show the nightly rate instead of a total */}
      {room && form.check_in_date && !form.check_out_date && rate > 0 && (
        <div className="rounded-lg px-4 py-3" style={{ backgroundColor: 'var(--brand-subtle)' }}>
          <p className="text-sm font-medium" style={{ color: 'var(--brand)' }}>
            {room?.room_types?.name} · Room {room?.number}
            {ratePlan && <span className="text-xs font-normal"> · {ratePlan.name}</span>}
          </p>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-sub)' }}>
            Open stay · {formatCurrency(rate)} per night, charged nightly until check-out
            {discountAmount > 0 && <> · discount −{formatCurrency(discountAmount)} per night</>}
          </p>
        </div>
      )}

      {/* Owner is not paying for this room: block it out as in use instead of reserving it */}
      {!groupWith && (
      <div className="rounded-lg px-4 py-3 flex flex-col gap-3" style={{ border: '1px dashed var(--border-base)' }}>
        <div>
          <p className="text-sm font-medium" style={{ color: 'var(--text-base)' }}>Owner covering this room?</p>
          <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
            If the owner is paying, use Create Reservation. If not, mark the room in use instead: the guest is
            checked in now, nothing is billed, and the room stays blocked out until you check them out.
          </p>
        </div>
        <input type="text" className="input" maxLength={500} aria-label="Note for no-charge stay"
          placeholder="Note (optional) — e.g. Owner's friend"
          value={ownerNote} onChange={e => setOwnerNote(e.target.value)} />
        <div className="flex items-center gap-3 flex-wrap">
          <button type="button" className="btn-secondary text-xs"
            disabled={ownerUse.isPending || !form.guest_id || !room || form.check_in_date !== localToday()}
            onClick={() => ownerUse.mutate({
              guest_id:       form.guest_id,
              room_id:        room.id,
              check_out_date: form.check_out_date || null,
              adults:         Number(form.adults),
              children:       Number(form.children),
              ...(ownerNote.trim() ? { notes: ownerNote.trim() } : {}),
            })}>
            {ownerUse.isPending ? 'Saving…' : 'Mark room in use (no charge)'}
          </button>
          {form.check_in_date && form.check_in_date !== localToday() && (
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              No-charge use starts today — set check-in to today.
            </span>
          )}
        </div>
      </div>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        <button
          type="submit"
          disabled={create.isPending || !form.guest_id || !room || !form.check_in_date || missingReason}
          className="btn-primary"
        >
          {create.isPending ? 'Saving…' : backdated ? (kind === 'completed' ? 'Record Past Stay' : 'Record Stay & Check In') : 'Create Reservation'}
        </button>
      </div>
    </form>
  );
}
