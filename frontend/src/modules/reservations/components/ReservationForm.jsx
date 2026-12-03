import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import * as resApi  from '../../../lib/api/reservationApi';
import GuestSearch  from './GuestSearch';
import RoomPicker   from './RoomPicker';
import DiscountFields from './DiscountFields';
import BackdateNotice, { BackdateBanner } from './BackdateNotice';
import { classifyStay, localToday } from '../../../utils/backdate';
import { formatCurrency } from '../../../utils/format';
import { effectiveRate, discountFromForm, discountPayload, discountNote, NO_DISCOUNT } from '../../../utils/pricing';
import { Info, X } from 'lucide-react';
import { groupTitle } from '../../../utils/group';
import toast from 'react-hot-toast';

// 'online' is deliberately absent: it is stamped by the public website booking flow only.
const SOURCES = ['walk_in','phone','ota_booking_com','ota_expedia','corporate','referral'];

// Next calendar day (local) as YYYY-MM-DD
const addDay = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(y, m - 1, d + 1);
  const z = (n) => String(n).padStart(2, '0');
  return `${t.getFullYear()}-${z(t.getMonth() + 1)}-${z(t.getDate())}`;
};

// Small "i" icon that shows a hint on hover / focus / tap.
//   align: 'right' opens leftward (icon near the right edge), 'left' opens rightward
//   side:  'bottom' opens below the icon, 'top' opens above it
function InfoTip({ text, align = 'right', side = 'bottom' }) {
  const [open, setOpen] = useState(false);
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }}
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label={text}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onClick={() => setOpen(o => !o)}
        style={{ display: 'inline-flex', padding: 0, border: 0, background: 'none', cursor: 'help', color: 'var(--text-muted)' }}>
        <Info size={13} />
      </button>
      {open && (
        <span role="tooltip" style={{
          position: 'absolute', zIndex: 40, width: 220, maxWidth: '70vw',
          ...(align === 'left' ? { left: 0 } : { right: 0 }),
          ...(side === 'top' ? { bottom: 'calc(100% + 6px)' } : { top: 'calc(100% + 6px)' }),
          padding: '8px 10px', borderRadius: 8, fontSize: 12, lineHeight: 1.4, fontWeight: 400,
          textTransform: 'none', letterSpacing: 0, whiteSpace: 'normal',
          background: 'var(--bg-surface)', color: 'var(--text-base)', border: '1px solid var(--border-base)',
        }}>
          {text}
        </span>
      )}
    </span>
  );
}

// Compact on/off switch
function Switch({ id, checked, onChange }) {
  return (
    <button id={id} type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)}
      style={{
        position: 'relative', width: 36, height: 20, flexShrink: 0, borderRadius: 999, border: 0, cursor: 'pointer',
        backgroundColor: checked ? 'var(--brand)' : 'var(--border-base)', transition: 'background-color 150ms',
      }}>
      <span style={{
        position: 'absolute', top: 2, left: checked ? 18 : 2, width: 16, height: 16, borderRadius: '50%',
        backgroundColor: '#fff', transition: 'left 150ms',
      }} />
    </button>
  );
}

// groupWith: an existing reservation this stay is added to (its booking group).
//   otherGuest = false  another room for the same guest: one account, one bill.
//   otherGuest = true   a different guest on the system under their own name: either the person in charge
//                       pays for them (hosting) or they pay their own bill (introduced).
export default function ReservationForm({ onSuccess, onClose, groupWith = null, otherGuest = false, initialRoomId = null }) {
  const [form, setForm] = useState(() => {
    const today = localToday();
    const src   = groupWith?.check_in_date ? String(groupWith.check_in_date).slice(0, 10) : '';
    return {
      guest_id: otherGuest ? '' : (groupWith?.guests?.id || ''),
      check_in_date:  groupWith ? (src > today ? src : today) : today,
      check_out_date: groupWith
        ? (groupWith.check_out_date ? String(groupWith.check_out_date).slice(0, 10) : '')
        : addDay(today),
      adults: '1', children: '0', booking_source: 'walk_in', special_requests: '',
    };
  });
  const [selectedGuest, setSelectedGuest] = useState(otherGuest ? null : (groupWith?.guests || null));
  // other guest added to a booking: who pays for them
  const [chargeTo, setChargeTo] = useState('host');          // 'host' = on the host's account · 'own' = pays their own bill
  // a plain new reservation for a guest who is already staying: put it on the same bill?
  const [sameBill, setSameBill] = useState(true);
  const [typeId,   setTypeId]   = useState('');
  const [room,     setRoom]     = useState(null);   // selected room object
  const [ratePlan, setRatePlan] = useState(null);   // null = standard rate
  const [discount, setDiscount] = useState({ ...NO_DISCOUNT });
  const [past, setPast] = useState({ paid: '', method: 'cash' });   // back-dated payment
  const [ownerNote, setOwnerNote] = useState('');                    // note for a no-charge (owner) stay
  const [noCharge,  setNoCharge]  = useState(false);                // no-charge stay: room in use, nothing billed
  const qc = useQueryClient();

  // The guest already has a booked / in-house stay that overlaps these dates → offer one shared bill
  const { data: guestStays } = useQuery({
    queryKey: ['guest-active-stays', form.guest_id],
    queryFn:  () => resApi.getReservations({ guest_id: form.guest_id }).then(r => r.data.data?.data || r.data.data || []),
    enabled:  !groupWith && !!form.guest_id,
  });
  const overlapping = (Array.isArray(guestStays) ? guestStays : []).filter(s =>
    ['confirmed', 'checked_in'].includes(s.status)
    && String(s.check_in_date).slice(0, 10) <= (form.check_out_date || '9999-12-31')
    && (!s.check_out_date || String(s.check_out_date).slice(0, 10) > form.check_in_date));
  const sameBillWith = overlapping[0] || null;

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
    setForm(prev => {
      const next = { ...prev, [name]: value };
      // moving check-in past an existing check-out pushes check-out to the next day
      if (name === 'check_in_date' && value && next.check_out_date && next.check_out_date <= value) {
        next.check_out_date = addDay(value);
      }
      return next;
    });
  };

  const nights = form.check_in_date && form.check_out_date
    ? Math.ceil((new Date(form.check_out_date) - new Date(form.check_in_date)) / 86400000)
    : 0;

  const rate           = room ? effectiveRate(room, ratePlan) : 0;
  const gross          = rate * Math.max(nights, 0);
  // An open stay (no check-out date) has no total: its discount is per night
  const openStay       = !!form.check_in_date && !form.check_out_date;
  // A rate plan's price already is the discount: no extra discount on top of it
  const discountAmount = ratePlan ? 0 : discountFromForm(openStay ? rate : gross, discount, nights);
  const net            = gross - (openStay ? 0 : discountAmount);
  const maxOcc         = room?.room_types?.max_occupancy;
  const standardRate   = room?.room_types?.base_rate || 0;
  const missingReason  = discountAmount > 0 && !discount.reason.trim();
  const kind           = classifyStay(form.check_in_date, form.check_out_date);
  const backdated      = kind === 'in_house' || kind === 'completed';

  return (
    <form onSubmit={e => {
      e.preventDefault();
      if (noCharge) {
        ownerUse.mutate({
          guest_id:       form.guest_id,
          room_id:        room.id,
          check_out_date: form.check_out_date || null,
          adults:         Number(form.adults),
          children:       Number(form.children),
          ...(ownerNote.trim() ? { notes: ownerNote.trim() } : {}),
        });
        return;
      }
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
        ...(groupWith && otherGuest && selectedGuest?.id !== groupWith.guests?.id
          ? { group_kind: chargeTo === 'own' ? 'introducer' : 'host', pay_separately: chargeTo === 'own' } : {}),
        ...(!groupWith && sameBillWith && sameBill ? { group_with: sameBillWith.id } : {}),
        ...(ratePlan ? {} : discountPayload(discount)),
      });
    }} className="flex flex-col gap-5">

      {/* Guest */}
      <div className="form-group" style={{ gap: 8 }}>
        <label className="label" style={{ margin: 0 }}>Guest *</label>
        {groupWith && !otherGuest ? (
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

      {/* Another guest joining a booking: who pays for them */}
      {groupWith && otherGuest && selectedGuest && selectedGuest.id !== groupWith.guests?.id && (
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" style={{ margin: 0 }}>Who pays for {selectedGuest.full_name}?</label>
          {[
            { value: 'host', title: `${groupWith.guests?.full_name} pays`,
              text: `Charged to ${groupWith.guests?.full_name}'s account — one bill and one invoice for the group.` },
            { value: 'own',  title: `${selectedGuest.full_name} pays their own bill`,
              text: `Introduced by ${groupWith.guests?.full_name}, but has their own bill and invoice.` },
          ].map(o => (
            <label key={o.value} className="flex items-start gap-3 rounded-lg p-3 cursor-pointer"
              style={{
                border: `1px solid ${chargeTo === o.value ? 'var(--brand)' : 'var(--border-soft)'}`,
                backgroundColor: chargeTo === o.value ? 'var(--brand-subtle)' : 'var(--bg-surface)',
              }}>
              <input type="radio" name="rf-chargeto" value={o.value} checked={chargeTo === o.value}
                onChange={() => setChargeTo(o.value)} style={{ accentColor: 'var(--brand)', marginTop: 3 }} />
              <span>
                <span className="block text-sm font-medium" style={{ color: 'var(--text-base)' }}>{o.title}</span>
                <span className="block text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{o.text}</span>
              </span>
            </label>
          ))}
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            Adding to booking {groupWith.reservation_no}. You can change this later for any stay in the group.
          </p>
        </div>
      )}

      {/* Same guest already staying: keep everything on one bill */}
      {!groupWith && sameBillWith && !noCharge && (
        <label className="flex items-start gap-3 rounded-lg p-3 cursor-pointer"
          style={{ border: '1px solid var(--border-soft)', backgroundColor: 'var(--bg-subtle)' }}>
          <input type="checkbox" checked={sameBill} onChange={e => setSameBill(e.target.checked)}
            style={{ accentColor: 'var(--brand)', marginTop: 3 }} />
          <span>
            <span className="block text-sm font-medium" style={{ color: 'var(--text-base)' }}>
              Same bill as {sameBillWith.rooms?.number ? `Room ${sameBillWith.rooms.number}` : sameBillWith.reservation_no}
            </span>
            <span className="block text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
              {selectedGuest?.full_name} already has this stay ({sameBillWith.reservation_no}). Rooms on one bill are paid and invoiced together.
            </span>
          </span>
        </label>
      )}

      {/* Dates */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" htmlFor="rf-cin" style={{ margin: 0 }}>Check-in Date *</label>
          <input id="rf-cin" name="check_in_date" type="date" className="input" required
            value={form.check_in_date} onChange={handleDateChange} />
        </div>
        <div className="form-group" style={{ gap: 8 }}>
          <div className="flex items-center gap-1.5">
            <label className="label" htmlFor="rf-cout" style={{ margin: 0 }}>Check-out Date</label>
            <InfoTip text="Optional — leave blank if the guest has no set departure. Nights are charged daily until check-out." />
          </div>
          <div style={{ position: 'relative' }}>
            <input id="rf-cout" name="check_out_date" type="date" className="input"
              min={form.check_in_date || undefined} value={form.check_out_date} onChange={handleDateChange} />
            {form.check_out_date && (
              <button type="button" aria-label="Clear check-out date" title="Clear (no set departure)"
                onClick={() => setForm(prev => ({ ...prev, check_out_date: '' }))}
                style={{
                  position: 'absolute', right: 34, top: '50%', transform: 'translateY(-50%)',
                  display: 'inline-flex', padding: 2, border: 0, background: 'transparent',
                  cursor: 'pointer', color: 'var(--text-muted)',
                }}>
                <X size={14} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Context for past dates, right under the dates it explains */}
      <BackdateBanner kind={kind} />

      {/* Room type → rate → room */}
      <RoomPicker
        checkIn={form.check_in_date} checkOut={form.check_out_date}
        typeId={typeId} onTypeChange={setTypeId}
        roomId={room?.id || ''} onRoomChange={(id, r) => setRoom(r)}
        initialRoomId={initialRoomId}
        ratePlan={ratePlan}
        onRatePlanChange={p => { setRatePlan(p); if (p) setDiscount({ ...NO_DISCOUNT }); }}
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

      {/* Discount: locked to the rate plan's saving when a plan is chosen, otherwise needs billing:discount */}
      {!noCharge && room && (gross > 0 || (openStay && rate > 0)) && (
        <DiscountFields gross={openStay ? rate : gross} perNight={openStay} nights={nights} value={discount} onChange={setDiscount}
          ratePlan={ratePlan} standardRate={standardRate} planRate={rate} />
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
      {!noCharge && gross > 0 && (
        <div className="rounded-lg px-4 py-3" style={{ backgroundColor: 'var(--brand-subtle)' }}>
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm font-medium" style={{ color: 'var(--brand)' }}>
                {room?.room_types?.name} · Room {room?.number}
                {ratePlan && <span className="text-xs font-normal"> · {ratePlan.name}</span>}
              </p>
              <p className="text-xs mt-0.5" style={{ color: 'var(--text-sub)' }}>
                {nights} night{nights !== 1 ? 's' : ''} × {formatCurrency(rate)}
                {discountAmount > 0 && <> · discount −{formatCurrency(discountAmount)}{discountNote(discount, nights)}</>}
              </p>
            </div>
            <p className="text-lg font-bold" style={{ color: 'var(--brand)' }}>{formatCurrency(net)}</p>
          </div>
        </div>
      )}

      {/* Open stay: no check-out date, so show the nightly rate instead of a total */}
      {!noCharge && room && form.check_in_date && !form.check_out_date && rate > 0 && (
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

      {/* No-charge stay (e.g. owner's guest): room marked in use today, nothing billed */}
      {!groupWith && (
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <label htmlFor="rf-nocharge" className="text-sm font-medium cursor-pointer" style={{ color: 'var(--text-base)' }}>
                No charge
              </label>
              <InfoTip align="left" side="top" text="Marks the room in use today with nothing billed (e.g. the owner's guest). The room stays blocked until check-out." />
            </div>
            <Switch id="rf-nocharge" checked={noCharge} onChange={setNoCharge} />
          </div>
          {noCharge && (
            <>
              <input type="text" className="input" maxLength={500} aria-label="Note for no-charge stay"
                placeholder="Note (optional) — e.g. Owner's friend"
                value={ownerNote} onChange={e => setOwnerNote(e.target.value)} />
              {form.check_in_date && form.check_in_date !== localToday() && (
                <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Starts today — set check-in to today.</p>
              )}
            </>
          )}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        <button
          type="submit"
          disabled={noCharge
            ? (ownerUse.isPending || !form.guest_id || !room || form.check_in_date !== localToday())
            : (create.isPending || !form.guest_id || !room || !form.check_in_date || missingReason)}
          className="btn-primary"
        >
          {noCharge ? (ownerUse.isPending ? 'Saving…' : 'Mark Room In Use') : create.isPending ? 'Saving…' : backdated ? (kind === 'completed' ? 'Record Past Stay' : 'Record Stay & Check In') : 'Create Reservation'}
        </button>
      </div>
    </form>
  );
}