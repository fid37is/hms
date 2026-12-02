import { useNavigate } from 'react-router-dom';
import { formatCurrency } from '../../../utils/format';

// Status line shown top-right of each card, e.g. "Available · Clean"
function statusInfo(room, hasUpcoming) {
  switch (room.status) {
    case 'available':    return hasUpcoming ? { text: 'Reserved · Clean',  tone: 'blue'   } : { text: 'Available · Clean', tone: 'green' };
    case 'clean':        return hasUpcoming ? { text: 'Reserved · Clean',  tone: 'blue'   } : { text: 'Available · Clean', tone: 'green' };
    case 'dirty':        return { text: 'Vacant · Dirty',  tone: 'yellow' };
    case 'occupied':     return { text: 'Occupied',        tone: 'brand'  };
    case 'maintenance':  return { text: 'Maintenance',     tone: 'red'    };
    case 'out_of_order': return { text: 'Out of Order',    tone: 'gray'   };
    default:             return { text: room.status || '—', tone: 'gray'   };
  }
}

const TONES = {
  green:  { color: 'var(--s-green-text)',  bg: 'var(--s-green-bg)'  },
  yellow: { color: 'var(--s-yellow-text)', bg: 'var(--s-yellow-bg)' },
  red:    { color: 'var(--s-red-text)',    bg: 'var(--s-red-bg)'    },
  blue:   { color: 'var(--s-blue-text)',   bg: 'var(--s-blue-bg)'   },
  gray:   { color: 'var(--s-gray-text)',   bg: 'var(--s-gray-bg)'   },
  brand:  { color: 'var(--brand)',         bg: 'var(--brand-subtle)' },
};

const fmtDate = (d) => d ? new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
const fmtTime = (t) => t || '';

// Bed size is not stored yet. The cell stays in the layout and fills in
// automatically if `bed_type` is ever added to rooms or room_types.
const getBed = (room) => room.bed_type || room.room_types?.bed_type || null;

function StripCell({ label, value }) {
  return (
    <div className="px-2 py-2 min-w-0 text-center" style={{ borderRight: '1px solid var(--border-soft)' }}>
      <p className="text-[10px] uppercase tracking-wider truncate" style={{ color: 'var(--text-muted)' }}>{label}</p>
      <p className="text-xs font-medium truncate mt-0.5" style={{ color: 'var(--text-base)' }}>{value}</p>
    </div>
  );
}

function Row({ label, children }) {
  return (
    <div className="flex items-baseline gap-2 h-5 min-w-0">
      <span className="text-xs w-12 flex-shrink-0" style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span className="text-xs truncate min-w-0" style={{ color: 'var(--text-base)' }}>{children}</span>
    </div>
  );
}

function RoomCard({ room, onView, onEdit }) {
  const navigate = useNavigate();
  const upcoming = room.upcoming_reservation;
  const current  = room.current_reservation;
  const status   = statusInfo(room, !!upcoming && ['available', 'clean'].includes(room.status));
  const tone     = TONES[status.tone];

  // Guest row
  const guest = current?.guest_name
    ? current.guest_name
    : room.status === 'occupied' ? '—'
    : '— (Vacant)';

  // Turn row: next movement for this room
  let turn = '—';
  if (current?.check_out_date) {
    turn = `Check-out ${fmtDate(current.check_out_date)}${current.guest_name ? ` (${current.guest_name})` : ''}`;
  } else if (upcoming) {
    turn = `Check-in ${fmtDate(upcoming.check_in_date)}${upcoming.guest_name ? ` (${upcoming.guest_name})` : ''}`;
  }

  // Notes row
  const notes = room.is_blocked
    ? `Blocked — ${room.block_reason || 'No reason'}`
    : (room.notes || '—');

  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };

  return (
    <div
      className="card room-card flex flex-col overflow-hidden cursor-pointer transition-shadow hover:shadow-md"
      style={{ borderTop: `3px solid ${tone.color}` }}
      onClick={() => onView(room)}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 pt-3 pb-3 flex-shrink-0">
        <p className="text-sm font-semibold truncate min-w-0" style={{ color: 'var(--text-base)' }}>
          Room {room.number}{room.room_types?.name ? ` · ${room.room_types.name}` : ''}
        </p>
        <span className="badge text-xs whitespace-nowrap flex-shrink-0"
          style={{ backgroundColor: tone.bg, color: tone.color }}>
          {status.text}
        </span>
      </div>

      {/* Stats strip */}
      <div className="grid grid-cols-4 flex-shrink-0"
        style={{ borderTop: '1px solid var(--border-soft)', borderBottom: '1px solid var(--border-soft)' }}>
        <StripCell label="Floor"  value={room.floor ?? 0} />
        <StripCell label="Max"    value={room.room_types?.max_occupancy ? `${room.room_types.max_occupancy} guests` : '—'} />
        <StripCell label="Bed"    value={getBed(room) || '—'} />
        <div className="px-2 py-2 min-w-0 text-center">
          <p className="text-[10px] uppercase tracking-wider truncate" style={{ color: 'var(--text-muted)' }}>Rate</p>
          <p className="text-xs font-medium truncate mt-0.5 font-mono" style={{ color: 'var(--text-base)' }}>
            {room.room_types?.base_rate ? formatCurrency(room.room_types.base_rate) : '—'}
          </p>
        </div>
      </div>

      {/* Detail rows */}
      <div className="px-3 py-2.5 flex-1 min-h-0 space-y-0.5">
        <Row label="Guest">{guest}</Row>
        <Row label="Turn">{turn}</Row>
        <Row label="Notes">{notes}</Row>
      </div>

      {/* Actions */}
      <div className="card-actions px-3 pb-3 pt-2 flex-shrink-0"
        style={{ borderTop: '1px solid var(--border-soft)' }}>
        <button className="card-action-btn" onClick={stop(() => navigate('/reservations'))}>Assign Guest</button>
        <button className="card-action-btn" onClick={stop(() => navigate('/housekeeping'))}>Housekeeping</button>
        <button className="card-action-btn" onClick={stop(() => navigate('/maintenance'))}>Maintenance</button>
        <button className="card-action-btn" onClick={stop(() => onEdit(room))}>Edit</button>
      </div>
    </div>
  );
}

export default function RoomGrid({ rooms, onView, onEdit }) {
  const floors = [...new Set(rooms.map(r => r.floor ?? 0))].sort((a, b) => a - b);

  if (!rooms.length) {
    return (
      <div className="card flex items-center justify-center py-16 text-sm" style={{ color: 'var(--text-muted)' }}>
        No rooms found
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {floors.map(floor => (
        <section key={floor}>
          <p className="text-xs font-semibold uppercase tracking-wider mb-2" style={{ color: 'var(--text-muted)' }}>
            {floor === 0 ? 'Ground Floor' : `Floor ${floor}`}
          </p>
          <div className="grid gap-3"
            style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 380px), 1fr))' }}>
            {rooms.filter(r => (r.floor ?? 0) === floor).map(room => (
              <RoomCard key={room.id} room={room} onView={onView} onEdit={onEdit} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
