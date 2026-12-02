import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ArrowRight, AlertTriangle } from 'lucide-react';
import * as resApi from '../../../lib/api/reservationApi';
import RoomPicker from './RoomPicker';
import { formatCurrency } from '../../../utils/format';
import toast from 'react-hot-toast';

const REASONS = [
  { value: 'faulty',  label: 'Room fault / maintenance issue', oldStatus: 'maintenance' },
  { value: 'request', label: 'Guest request',                  oldStatus: 'dirty'       },
  { value: 'upgrade', label: 'Upgrade / downgrade',            oldStatus: 'dirty'       },
  { value: 'other',   label: 'Other',                          oldStatus: 'dirty'       },
];

const OLD_ROOM_OPTIONS = [
  { value: 'dirty',        label: 'Needs cleaning' },
  { value: 'maintenance',  label: 'Under maintenance' },
  { value: 'out_of_order', label: 'Out of order' },
];

const localISO = (d) => {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`;
};

// Move a reservation to a different room — before arrival, or mid-stay when
// a room goes bad.
export default function ChangeRoomForm({ reservation: res, onSuccess, onClose }) {
  const inHouse    = res.status === 'checked_in';
  const currentRoom = res.rooms;

  // For an in-house guest only the remaining nights need to be free
  const today    = localISO(new Date());
  const fromDate = inHouse && today > res.check_in_date ? today : res.check_in_date;

  const [typeId,    setTypeId]    = useState('');
  const [room,      setRoom]      = useState(null);
  const [reason,    setReason]    = useState(inHouse ? 'faulty' : 'request');
  const [note,      setNote]      = useState('');
  const [oldStatus, setOldStatus] = useState(inHouse ? 'maintenance' : 'dirty');
  const [keepRate,  setKeepRate]  = useState(true);

  const onReason = (v) => {
    setReason(v);
    setOldStatus(REASONS.find(r => r.value === v)?.oldStatus || 'dirty');
  };

  const newRate    = room?.room_types?.base_rate;
  const rateDiffers = room && newRate != null && newRate !== res.rate_per_night;

  const change = useMutation({
    mutationFn: () => resApi.assignRoom(res.id, {
      room_id:         room.id,
      reason:          [REASONS.find(r => r.value === reason)?.label, note.trim()].filter(Boolean).join(' — '),
      old_room_status: inHouse && currentRoom ? oldStatus : undefined,
      keep_rate:       keepRate,
    }),
    onSuccess: () => { toast.success(`Moved to Room ${room.number}`); onSuccess(); },
    onError:   (e) => toast.error(e.response?.data?.message || 'Failed to change room'),
  });

  return (
    <form onSubmit={e => { e.preventDefault(); change.mutate(); }}
      className="flex flex-col gap-5" style={{ paddingTop: 12 }}>

      {/* Current → new */}
      <div className="rounded-lg p-4 flex items-center justify-between gap-3"
        style={{ backgroundColor: 'var(--bg-subtle)' }}>
        <div>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>{res.guests?.full_name} · {res.reservation_no}</p>
          <p className="text-sm font-semibold mt-1" style={{ color: 'var(--text-base)' }}>
            {currentRoom?.number ? `Room ${currentRoom.number}` : 'No room yet'}
          </p>
        </div>
        <ArrowRight size={16} style={{ color: 'var(--text-muted)' }} />
        <p className="text-sm font-semibold" style={{ color: room ? 'var(--brand)' : 'var(--text-muted)' }}>
          {room ? `Room ${room.number}` : 'Select below'}
        </p>
      </div>

      <div className="form-group" style={{ gap: 8 }}>
        <label className="label" htmlFor="cr-reason" style={{ margin: 0 }}>Reason</label>
        <select id="cr-reason" className="input" value={reason} onChange={e => onReason(e.target.value)}>
          {REASONS.map(r => <option key={r.value} value={r.value}>{r.label}</option>)}
        </select>
        <input className="input" placeholder="Details (optional) e.g. AC not cooling"
          value={note} onChange={e => setNote(e.target.value)} />
      </div>

      <RoomPicker
        checkIn={fromDate} checkOut={res.check_out_date}
        typeId={typeId} onTypeChange={setTypeId}
        roomId={room?.id || ''} onRoomChange={(id, r) => setRoom(r)}
        excludeRoomId={currentRoom?.id}
      />

      {rateDiffers && (
        <div className="rounded-lg p-3 text-sm flex flex-col gap-2"
          style={{ backgroundColor: 'var(--s-yellow-bg)', color: 'var(--s-yellow-text)' }}>
          <p>
            New room rate is {formatCurrency(newRate)}/night; this booking is at {formatCurrency(res.rate_per_night)}/night.
          </p>
          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input type="checkbox" checked={keepRate} onChange={e => setKeepRate(e.target.checked)} />
            Keep the original rate (recommended when moving a guest because of a fault)
          </label>
          {!keepRate && inHouse && (
            <p className="text-xs">The new rate applies to remaining nights only. The folio charge is not recalculated automatically.</p>
          )}
        </div>
      )}

      {inHouse && currentRoom?.number && (
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" htmlFor="cr-old" style={{ margin: 0 }}>
            Mark Room {currentRoom.number} as
          </label>
          <select id="cr-old" className="input" value={oldStatus} onChange={e => setOldStatus(e.target.value)}>
            {OLD_ROOM_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          {oldStatus !== 'dirty' && (
            <p className="text-xs flex items-start gap-1" style={{ color: 'var(--text-muted)' }}>
              <AlertTriangle size={12} className="mt-0.5 flex-shrink-0" />
              The room won't be offered for new bookings until its status is changed back.
            </p>
          )}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        <button type="submit" disabled={!room || change.isPending} className="btn-primary">
          {change.isPending ? 'Moving…' : 'Confirm Room Change'}
        </button>
      </div>
    </form>
  );
}
