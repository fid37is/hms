import { useMemo, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { CheckCircle, Tag } from 'lucide-react';
import * as roomApi from '../../../lib/api/roomApi';
import { formatCurrency } from '../../../utils/format';
import { planTerms } from '../../../utils/pricing';

// Shared "pick a room for these dates" control:
//   dates → available room types → specific room.
// Used by Add Guest (walk-in stay) and Change Room.
//
// Props
//   checkIn / checkOut  ISO dates (YYYY-MM-DD)
//   typeId / onTypeChange   selected room type id
//   roomId / onRoomChange   selected room id  (receives id, room)
//   excludeRoomId           hide this room (e.g. the faulty room being replaced)
//   ratePlan / onRatePlanChange  (optional) lets staff pick the room type's standard
//                           rate or one of its flexible rate plans. null = standard.
const NO_ROOMS = [];

export default function RoomPicker({
  checkIn, checkOut,
  typeId, onTypeChange,
  roomId, onRoomChange,
  excludeRoomId = null,
  ratePlan = null, onRatePlanChange = null,
}) {
  const datesValid = !!(checkIn && checkOut && new Date(checkOut) > new Date(checkIn));

  const { data: rooms = NO_ROOMS, isFetching } = useQuery({
    queryKey: ['rooms-available', checkIn, checkOut],
    queryFn:  () => roomApi.checkAvailability({ check_in_date: checkIn, check_out_date: checkOut })
                      .then(r => r.data.data),
    enabled:  datesValid,
  });

  // Rate plans for the chosen type (only when the parent wants to use them)
  const { data: ratePlans = NO_ROOMS } = useQuery({
    queryKey: ['rate-plans', typeId],
    queryFn:  () => roomApi.getRatePlans(typeId).then(r => r.data.data),
    enabled:  !!typeId && !!onRatePlanChange,
  });

  const availableRooms = useMemo(
    () => rooms.filter(r => r.id !== excludeRoomId),
    [rooms, excludeRoomId]
  );

  const types = useMemo(() => {
    const map = {};
    availableRooms.forEach(room => {
      const t = room.room_types;
      if (!t) return;
      if (!map[t.id]) map[t.id] = { ...t, count: 0 };
      map[t.id].count++;
    });
    return Object.values(map).sort((a, b) => a.base_rate - b.base_rate);
  }, [availableRooms]);

  const roomsOfType = useMemo(
    () => availableRooms.filter(r => r.room_types?.id === typeId),
    [availableRooms, typeId]
  );

  // If the selected type/room disappears (dates changed) clear the selection
  useEffect(() => {
    if (typeId && !types.some(t => t.id === typeId)) { onTypeChange(''); onRoomChange('', null); onRatePlanChange?.(null); }
    else if (roomId && !availableRooms.some(r => r.id === roomId)) onRoomChange('', null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableRooms]);

  if (!datesValid) {
    return (
      <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
        Choose check-in and check-out dates to see available rooms.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="form-group">
        <label className="label">
          Room Type *{isFetching && <span style={{ fontWeight: 400 }}> — checking availability…</span>}
        </label>

        {!isFetching && types.length === 0 && (
          <div className="rounded-lg p-3 text-sm"
            style={{ backgroundColor: 'var(--s-red-bg)', color: 'var(--s-red-text)' }}>
            No rooms available for these dates.
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {types.map(type => {
            const selected = typeId === type.id;
            return (
              <button key={type.id} type="button"
                onClick={() => { onTypeChange(type.id); onRoomChange('', null); onRatePlanChange?.(null); }}
                className="text-left p-3 rounded-lg border transition-all"
                style={{
                  backgroundColor: selected ? 'var(--brand-subtle)' : 'var(--bg-surface)',
                  borderColor:     selected ? 'var(--brand)' : 'var(--border-base)',
                  borderWidth:     selected ? '2px' : '1px',
                }}>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold truncate"
                      style={{ color: selected ? 'var(--brand)' : 'var(--text-base)' }}>{type.name}</p>
                    <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      {type.count} available · up to {type.max_occupancy} guests
                    </p>
                  </div>
                  <div className="flex-shrink-0 text-right">
                    <p className="text-sm font-semibold"
                      style={{ color: selected ? 'var(--brand)' : 'var(--text-base)' }}>
                      {formatCurrency(type.base_rate)}
                    </p>
                    <p className="text-xs" style={{ color: 'var(--text-muted)' }}>/night</p>
                  </div>
                </div>
                {selected && (
                  <div className="flex items-center gap-1 mt-2 text-xs font-medium" style={{ color: 'var(--brand)' }}>
                    <CheckCircle size={12} /> Selected
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {typeId && onRatePlanChange && ratePlans.length > 0 && (
        <div className="form-group">
          <label className="label">Rate</label>
          <div className="flex flex-col gap-2">
            {[null, ...ratePlans].map(plan => {
              const selected = (ratePlan?.id ?? null) === (plan?.id ?? null);
              const std = types.find(t => t.id === typeId);
              const price = plan ? plan.rate_per_night : std?.base_rate;
              return (
                <button key={plan?.id || 'standard'} type="button"
                  onClick={() => onRatePlanChange(plan)}
                  className="text-left p-3 rounded-lg border transition-all"
                  style={{
                    backgroundColor: selected ? 'var(--brand-subtle)' : 'var(--bg-surface)',
                    borderColor:     selected ? 'var(--brand)' : 'var(--border-base)',
                    borderWidth:     selected ? '2px' : '1px',
                  }}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold flex items-center gap-1.5"
                        style={{ color: selected ? 'var(--brand)' : 'var(--text-base)' }}>
                        {plan && <Tag size={12} />}{plan ? plan.name : 'Standard rate'}
                      </p>
                      <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{planTerms(plan)}</p>
                    </div>
                    <p className="text-sm font-semibold flex-shrink-0"
                      style={{ color: selected ? 'var(--brand)' : 'var(--text-base)' }}>
                      {formatCurrency(price)}<span className="text-xs font-normal" style={{ color: 'var(--text-muted)' }}> /night</span>
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {typeId && (
        <div className="form-group">
          <label className="label" htmlFor="rp-room">Room *</label>
          <select id="rp-room" className="input" value={roomId} required
            onChange={e => onRoomChange(e.target.value, availableRooms.find(r => r.id === e.target.value) || null)}>
            <option value="">Choose a specific room…</option>
            {roomsOfType.map(r => (
              <option key={r.id} value={r.id}>
                Room {r.number}{r.floor ? ` — Floor ${r.floor}` : ''}{r.status === 'clean' ? ' ✓ Ready' : r.status === 'dirty' ? ' (needs cleaning)' : ''}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
