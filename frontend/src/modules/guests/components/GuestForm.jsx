import { useState, useRef } from 'react';
import { useMutation } from '@tanstack/react-query';
import * as guestApi from '../../../lib/api/guestApi';
import * as resApi   from '../../../lib/api/reservationApi';
import RoomPicker    from '../../reservations/components/RoomPicker';
import DiscountFields from '../../reservations/components/DiscountFields';
import BackdateNotice, { BackdateBanner } from '../../reservations/components/BackdateNotice';
import { classifyStay } from '../../../utils/backdate';
import { effectiveRate, discountFromForm, discountPayload, NO_DISCOUNT } from '../../../utils/pricing';
import { formatCurrency } from '../../../utils/format';
import toast from 'react-hot-toast';

const ID_TYPES = [
  { value: 'passport',         label: 'Passport'          },
  { value: 'national_id',      label: 'National ID'       },
  { value: 'nin',              label: 'NIN'               },
  { value: 'drivers_license',  label: "Driver's License"  },
  { value: 'voters_card',      label: "Voter's Card"      },
  { value: 'residence_permit', label: 'Residence Permit'  },
  { value: 'other',            label: 'Other'             },
];

const CATEGORIES = [
  { value: 'regular',     label: 'Regular'     },
  { value: 'vip',         label: 'VIP'         },
  { value: 'corporate',   label: 'Corporate'   },
  { value: 'blacklisted', label: 'Blacklisted' },
];

// Local (not UTC) calendar date — avoids "yesterday" after midnight in Lagos
const toISODate = (d) => {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
};
const todayStr    = () => toISODate(new Date());
const tomorrowStr = () => { const d = new Date(); d.setDate(d.getDate() + 1); return toISODate(d); };

// Optional text fields: send null instead of '' so the API/DB never see blanks
const GUEST_FIELDS = ['full_name','email','phone','nationality','date_of_birth','address',
                      'company_name','id_type','id_number','occupation','visa_type','category','notes'];
const cleanGuestPayload = (form) => {
  const out = {};
  GUEST_FIELDS.forEach(k => {
    const v = typeof form[k] === 'string' ? form[k].trim() : form[k];
    if (k === 'full_name' || k === 'category') out[k] = v;
    else if (v !== '' && v != null) out[k] = v;   // omit blanks entirely
  });
  return out;
};

function Section({ title, children }) {
  return (
    <section style={{ marginBottom: 28 }}>
      <p style={{
        fontSize: 11, fontWeight: 600, textTransform: 'uppercase',
        letterSpacing: '.6px', color: 'var(--text-muted)',
        margin: '0 0 16px', paddingBottom: 8,
        borderBottom: '1px solid var(--border-soft)',
      }}>
        {title}
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {children}
      </div>
    </section>
  );
}

// A label + control pair with breathing room between them
function Field({ label, htmlFor, children }) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
      <label className="label" htmlFor={htmlFor} style={{ margin: 0 }}>{label}</label>
      {children}
    </div>
  );
}

const Row = ({ children }) => (
  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 18 }}>
    {children}
  </div>
);

export default function GuestForm({ guest, onSuccess, onClose }) {
  const isEdit = !!guest;

  const [form, setForm] = useState(() => ({
    full_name:     guest?.full_name     ?? '',
    email:         guest?.email         ?? '',
    phone:         guest?.phone         ?? '',
    nationality:   guest?.nationality   ?? '',
    date_of_birth: guest?.date_of_birth ?? '',
    address:       guest?.address       ?? '',
    company_name:  guest?.company_name  ?? '',
    id_type:       guest?.id_type       ?? '',
    id_number:     guest?.id_number     ?? '',
    occupation:    guest?.occupation    ?? '',
    visa_type:     guest?.visa_type     ?? '',
    category:      guest?.category      ?? 'regular',
    notes:         guest?.notes         ?? '',
  }));

  // New guests: step 1 = personal info, step 2 = room & stay. Editing is one step.
  const [step, setStep] = useState(1);

  // ── Walk-in stay (new guests only) ──────────────────────────────────────
  const [assignRoom, setAssignRoom] = useState(true);
  const [stay, setStay] = useState(() => ({
    check_in_date: todayStr(), check_out_date: tomorrowStr(), adults: '1', children: '0',
  }));
  const [typeId,     setTypeId]     = useState('');
  const [room,       setRoom]       = useState(null);     // selected room object
  const [ratePlan,   setRatePlan]   = useState(null);   // null = standard rate
  const [discount,   setDiscount]   = useState({ ...NO_DISCOUNT });
  const [checkInNow, setCheckInNow] = useState(false);
  const [past, setPast] = useState({ paid: '', method: 'cash' });   // back-dated payment
  const createdGuestId = useRef(null);                    // survives a failed booking so retry doesn't duplicate the guest

  const set      = (e) => setForm(p => ({ ...p, [e.target.name]: e.target.value }));
  const setStayF = (e) => setStay(p => ({ ...p, [e.target.name]: e.target.value }));

  const nights = stay.check_in_date && stay.check_out_date
    ? Math.ceil((new Date(stay.check_out_date) - new Date(stay.check_in_date)) / 86400000)
    : 0;
  const rate           = room ? effectiveRate(room, ratePlan) : 0;
  const gross          = rate * Math.max(nights, 0);
  // A rate plan's price already is the discount: no extra discount on top of it
  const discountAmount = ratePlan ? 0 : discountFromForm(gross, discount);
  const standardRate   = room?.room_types?.base_rate || 0;
  const total          = gross - discountAmount;
  const missingReason  = discountAmount > 0 && !discount.reason.trim();
  const kind          = classifyStay(stay.check_in_date, stay.check_out_date);
  const backdated     = kind === 'in_house' || kind === 'completed';
  const canCheckInNow = stay.check_in_date === todayStr();

  const save = useMutation({
    mutationFn: async ({ skipRoom = false } = {}) => {
      if (isEdit) {
        await guestApi.updateGuest(guest.id, cleanGuestPayload(form));
        return { type: 'edit' };
      }

      // 1) guest profile (skip if a previous attempt already created it)
      if (!createdGuestId.current) {
        const res = await guestApi.createGuest(cleanGuestPayload(form));
        createdGuestId.current = res.data.data.id;
      }

      if (!assignRoom || skipRoom) return { type: 'guest' };

      // 2) reservation with the chosen room
      try {
        // Past check-in date → record as history / in-house (migrating an existing hotel)
        if (backdated) {
          const r = await resApi.createBackdated({
            guest_id:       createdGuestId.current,
            room_id:        room.id,
            check_in_date:  stay.check_in_date,
            check_out_date: stay.check_out_date || null,
            adults:         Number(stay.adults)   || 1,
            children:       Number(stay.children) || 0,
            rate_per_night: rate,
            booking_source: 'walk_in',
            paid_amount:    Math.round((Number(past.paid) || 0) * 100),
            payment_method: past.method,
            ...(ratePlan ? { rate_plan_id: ratePlan.id } : {}),
            ...(ratePlan ? {} : discountPayload(discount)),
          });
          return { type: 'backdated', kind, room: room.number, data: r.data.data };
        }

        const resv = await resApi.createReservation({
          guest_id:       createdGuestId.current,
          room_id:        room.id,
          check_in_date:  stay.check_in_date,
          check_out_date: stay.check_out_date || null,
          adults:         Number(stay.adults)   || 1,
          children:       Number(stay.children) || 0,
          rate_per_night: rate,
          booking_source: 'walk_in',
          ...(ratePlan ? { rate_plan_id: ratePlan.id } : {}),
          ...(ratePlan ? {} : discountPayload(discount)),
        });

        // 3) optionally check straight in (payment can be settled on the folio)
        if (checkInNow && canCheckInNow) {
          await resApi.checkIn(resv.data.data.id, { payment_mode: 'pay_later' });
          return { type: 'checked_in', room: room.number };
        }
        return { type: 'booked', room: room.number };
      } catch (e) {
        e.stage = 'booking';
        throw e;
      }
    },
    onSuccess: (r) => {
      toast.success(
        r.type === 'edit'       ? 'Guest updated' :
        r.type === 'guest'      ? 'Guest added' :
        r.type === 'backdated'  ? (r.kind === 'completed'
                                    ? `Guest added — past stay in Room ${r.room} recorded`
                                    : `Guest added and checked in to Room ${r.room} (back-dated)`) :
        r.type === 'checked_in' ? `Guest added and checked in to Room ${r.room}` :
                                  `Guest added — Room ${r.room} reserved`
      );
      onSuccess();
    },
    onError: (e) => {
      const msg = e.response?.data?.message || 'Failed to save';
      if (e.stage === 'booking') {
        toast.error(`Guest saved, but the room couldn't be booked: ${msg}. Fix and press the button again.`, { duration: 6000 });
      } else {
        toast.error(msg);
      }
    },
  });

  const needsRoom = !isEdit && assignRoom;
  const submitDisabled = save.isPending || (needsRoom && (!room || nights < 1 || missingReason));

  const onSubmit = (e) => {
    e.preventDefault();
    if (!isEdit && step === 1) { setStep(2); return; }   // browser already validated step 1
    save.mutate({});
  };

  return (
    <form onSubmit={onSubmit}>

      {/* ── Step indicator (new guests) ─────────────────────── */}
      {!isEdit && (
        <ol style={{ display: 'flex', gap: 8, listStyle: 'none', margin: '0 0 24px', padding: 0 }}>
          {['Personal info', 'Room & stay'].map((label, i) => {
            const n = i + 1; const active = step === n; const done = step > n;
            return (
              <li key={label} style={{ flex: 1 }}>
                <div style={{ height: 3, borderRadius: 2, marginBottom: 8,
                  backgroundColor: active || done ? 'var(--brand)' : 'var(--border-soft)' }} />
                <span style={{ fontSize: 12, fontWeight: active ? 600 : 500,
                  color: active ? 'var(--text-base)' : 'var(--text-muted)' }}>
                  {n}. {label}
                </span>
              </li>
            );
          })}
        </ol>
      )}

      {(isEdit || step === 1) && (<>
      {/* ── Personal Info ─────────────────────────────────────── */}
      <Section title="Personal Info">
        <Field label="Full Name *" htmlFor="gf-name">
          <input id="gf-name" name="full_name" className="input" required
            placeholder="e.g. John Adeyemi" value={form.full_name} onChange={set} />
        </Field>

        <Row>
          <Field label="Phone" htmlFor="gf-phone">
            <input id="gf-phone" name="phone" className="input" type="tel"
              placeholder="080xxxxxxxx" value={form.phone} onChange={set} />
          </Field>
          <Field label="Email" htmlFor="gf-email">
            <input id="gf-email" name="email" className="input" type="email"
              placeholder="john@example.com" value={form.email} onChange={set} />
          </Field>
        </Row>

        <Row>
          <Field label="Date of Birth" htmlFor="gf-dob">
            <input id="gf-dob" name="date_of_birth" className="input" type="date"
              max={todayStr()} value={form.date_of_birth} onChange={set} />
          </Field>
          <Field label="Nationality" htmlFor="gf-nat">
            <input id="gf-nat" name="nationality" className="input"
              placeholder="e.g. Nigerian" value={form.nationality} onChange={set} />
          </Field>
        </Row>

        <Field label="Address" htmlFor="gf-addr">
          <input id="gf-addr" name="address" className="input"
            placeholder="Home or billing address" value={form.address} onChange={set} />
        </Field>

        <Field label="Occupation" htmlFor="gf-occ">
          <input id="gf-occ" name="occupation" className="input"
            placeholder="e.g. Student, Trader, Engineer" value={form.occupation} onChange={set} />
        </Field>
      </Section>

      {/* ── Identification ───────────────────────────────────── */}
      <Section title="Identification">
        <Row>
          <Field label="ID Type" htmlFor="gf-idtype">
            <select id="gf-idtype" name="id_type" className="input" value={form.id_type} onChange={set}>
              <option value="">— Select —</option>
              {ID_TYPES.map(t => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
          </Field>
          <Field label="ID Number" htmlFor="gf-idnum">
            <input id="gf-idnum" name="id_number" className="input"
              placeholder="Document number" value={form.id_number} onChange={set} />
          </Field>
        </Row>

        <Field label="Type of Visa" htmlFor="gf-visa">
          <input id="gf-visa" name="visa_type" className="input"
            placeholder="Foreign nationals only, e.g. Visitor, Business" value={form.visa_type} onChange={set} />
        </Field>
      </Section>

      {/* ── Classification ───────────────────────────────────── */}
      <Section title="Classification">
        <Row>
          <Field label="Category" htmlFor="gf-cat">
            <select id="gf-cat" name="category" className="input" value={form.category} onChange={set}>
              {CATEGORIES.map(c => <option key={c.value} value={c.value}>{c.label}</option>)}
            </select>
          </Field>
          <Field label="Company" htmlFor="gf-company">
            <input id="gf-company" name="company_name" className="input"
              placeholder="For corporate bookings" value={form.company_name} onChange={set} />
          </Field>
        </Row>

        <Field label="Notes" htmlFor="gf-notes">
          <textarea id="gf-notes" name="notes" className="input" rows={2}
            placeholder="Preferences, special requests, internal notes…"
            value={form.notes} onChange={set} />
        </Field>
      </Section>

      </>)}

      {/* ── Walk-in stay (new guests only) ───────────────────── */}
      {!isEdit && step === 2 && (
        <Section title="Room & Stay">
          <p className="text-sm" style={{ color: 'var(--text-sub)', margin: 0 }}>
            Booking for <strong style={{ color: 'var(--text-base)' }}>{form.full_name || 'this guest'}</strong>
          </p>
          <label className="flex items-center gap-2 text-sm cursor-pointer" style={{ color: 'var(--text-base)' }}>
            <input type="checkbox" checked={assignRoom}
              onChange={e => setAssignRoom(e.target.checked)} />
            Assign a room now (walk-in)
          </label>

          {assignRoom && (
            <>
              <Row>
                <Field label="Check-in *" htmlFor="gf-cin">
                  <input id="gf-cin" name="check_in_date" type="date" className="input" required
                    value={stay.check_in_date}
                    onChange={e => {
                      setStayF(e);
                      if (stay.check_out_date && stay.check_out_date <= e.target.value) {
                        const d = new Date(e.target.value); d.setDate(d.getDate() + 1);
                        setStay(p => ({ ...p, check_in_date: e.target.value, check_out_date: toISODate(d) }));
                      }
                    }} />
                </Field>
                <Field label="Check-out" htmlFor="gf-cout">
                  <input id="gf-cout" name="check_out_date" type="date" className="input"
                    min={stay.check_in_date || todayStr()} value={stay.check_out_date} onChange={setStayF} />
                </Field>
              </Row>

              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
                Leave check-out blank if the guest has no set departure — nights are charged daily until check-out.
              </p>

              <BackdateBanner kind={kind} />

              <Row>
                <Field label="Adults" htmlFor="gf-adults">
                  <input id="gf-adults" name="adults" type="number" min="1" className="input"
                    value={stay.adults} onChange={setStayF} />
                </Field>
                <Field label="Children" htmlFor="gf-children">
                  <input id="gf-children" name="children" type="number" min="0" className="input"
                    value={stay.children} onChange={setStayF} />
                </Field>
              </Row>

              <RoomPicker
                checkIn={stay.check_in_date} checkOut={stay.check_out_date}
                typeId={typeId} onTypeChange={setTypeId}
                roomId={room?.id || ''} onRoomChange={(id, r) => setRoom(r)}
                ratePlan={ratePlan}
                onRatePlanChange={p => { setRatePlan(p); if (p) setDiscount({ ...NO_DISCOUNT }); }}
              />

              {room && gross > 0 && (
                <DiscountFields gross={gross} value={discount} onChange={setDiscount}
                  ratePlan={ratePlan} standardRate={standardRate} planRate={rate} />
              )}

              {room && total > 0 && (
                <div className="rounded-lg px-4 py-3 flex items-center justify-between"
                  style={{ backgroundColor: 'var(--brand-subtle)' }}>
                  <div>
                    <p className="text-sm font-medium" style={{ color: 'var(--brand)' }}>
                      Room {room.number} · {room.room_types?.name}
                    </p>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--text-sub)' }}>
                      {nights} night{nights !== 1 ? 's' : ''} × {formatCurrency(rate)}
                      {ratePlan && <> · {ratePlan.name}</>}
                      {discountAmount > 0 && <> · discount −{formatCurrency(discountAmount)}</>}
                    </p>
                  </div>
                  <p className="text-lg font-bold" style={{ color: 'var(--brand)' }}>{formatCurrency(total)}</p>
                </div>
              )}

              {backdated && room && gross > 0 && (
                <BackdateNotice kind={kind} net={total} value={past} onChange={setPast} />
              )}

              {canCheckInNow && !backdated && (
                <label className="flex items-start gap-2 text-sm cursor-pointer" style={{ color: 'var(--text-base)' }}>
                  <input type="checkbox" className="mt-1" checked={checkInNow}
                    onChange={e => setCheckInNow(e.target.checked)} />
                  <span>
                    Check in now
                    <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                      Opens the folio; collect payment later from Billing or at check-out.
                    </span>
                  </span>
                </label>
              )}
            </>
          )}
        </Section>
      )}

      {/* ── Actions ──────────────────────────────────────────── */}
      <div className="flex justify-end gap-2 pt-2 flex-wrap">
        {!isEdit && step === 2 ? (
          <button type="button" className="btn-secondary" onClick={() => setStep(1)}>← Back</button>
        ) : (
          onClose && <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
        )}

        {!isEdit && step === 1 && (
          <>
            <button type="button" className="btn-secondary" disabled={save.isPending}
              onClick={() => {
                if (!form.full_name.trim()) { document.getElementById('gf-name')?.reportValidity(); return; }
                save.mutate({ skipRoom: true });
              }}>
              Save without room
            </button>
            <button type="submit" className="btn-primary">Next: Room &amp; Stay →</button>
          </>
        )}

        {(isEdit || step === 2) && (
          <button type="submit" disabled={submitDisabled} className="btn-primary">
            {save.isPending ? 'Saving…'
              : isEdit ? 'Save Changes'
              : assignRoom ? (backdated ? (kind === 'completed' ? 'Add Guest & Record Past Stay' : 'Add Guest & Check In')
                                        : checkInNow && canCheckInNow ? 'Add Guest & Check In' : 'Add Guest & Reserve Room')
              : 'Add Guest'}
          </button>
        )}
      </div>
    </form>
  );
}