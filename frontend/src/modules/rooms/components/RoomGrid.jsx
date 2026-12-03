import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { UserPlus, Sparkles, Wrench, Pencil } from 'lucide-react';
import ActionMenu from '../../../components/shared/ActionMenu';
import { useAuthStore } from '../../../store/authStore';
import { roomStatusItems } from '../roomStatusItems';
import toast from 'react-hot-toast';
import * as roomApi from '../../../lib/api/roomApi';
import * as hkApi   from '../../../lib/api/housekeepingApi';
import * as maintApi from '../../../lib/api/maintenanceApi';
import ConfirmDialog from '../../../components/shared/ConfirmDialog';
import { formatRatePerNight } from '../../../utils/format';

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

function StripCell({ label, value }) {
  return (
    <div className="px-2 py-1.5 min-w-0 text-center" style={{ borderRight: '1px solid var(--border-soft)' }}>
      <p className="text-[10px] uppercase tracking-wider truncate" style={{ color: 'var(--text-muted)' }}>{label}</p>
      <p className="text-xs font-medium truncate mt-0.5" style={{ color: 'var(--text-base)' }}>{value}</p>
    </div>
  );
}

function Row({ label, children }) {
  return (
    <div className="flex items-baseline gap-2 h-[18px] min-w-0">
      <span className="text-xs w-12 flex-shrink-0" style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span className="text-xs truncate min-w-0" style={{ color: 'var(--text-base)' }}>{children}</span>
    </div>
  );
}

function RoomCard({ room, onView, onEdit }) {
  const navigate = useNavigate();
  const qc       = useQueryClient();
  const [confirm, setConfirm] = useState(null); // 'housekeeping' | 'maintenance'
  const [pendingStatus, setPendingStatus] = useState(null); // status waiting for confirmation (occupied rooms)
  const canSetStatus = useAuthStore(s => s.hasPermission('rooms:status'));

  const refresh = () => { qc.invalidateQueries(['rooms']); qc.invalidateQueries(['rooms-available']); };

  // The badge sets the status (dirty / out of order) or lifts a block. Clean is Housekeeping's job.
  const STATUS_LABEL = { dirty: 'dirty', out_of_order: 'out of order' };
  const setStatus = useMutation({
    mutationFn: (status) => roomApi.updateRoomStatus(room.id, { status }),
    onSuccess: (_r, status) => { refresh(); toast.success(`Room ${room.number} set to ${STATUS_LABEL[status] || status}`); setPendingStatus(null); },
    onError:   (e) => { refresh(); toast.error(e.response?.data?.message || 'Failed to change status'); setPendingStatus(null); },
  });
  const unblock = useMutation({
    mutationFn: () => roomApi.unblockRoom(room.id),
    onSuccess: () => { refresh(); toast.success(`Room ${room.number} unblocked`); },
    onError:   (e) => toast.error(e.response?.data?.message || 'Failed to unblock'),
  });
  // a room with a checked-in guest: changing its status does not check the guest out, so ask first
  const requestStatus = (status) => room.status === 'occupied' ? setPendingStatus(status) : setStatus.mutate(status);

  // Housekeeping: room -> dirty + a cleaning task on the Housekeeping page
  const sendToHousekeeping = useMutation({
    mutationFn: async () => {
      if (room.status !== 'dirty') await roomApi.updateRoomStatus(room.id, { status: 'dirty' });
      await hkApi.createTask({ room_id: room.id, task_type: 'checkout_clean', priority: 'normal' });
    },
    onSuccess: () => {
      refresh(); qc.invalidateQueries(['hk-tasks']);
      toast.success(`Room ${room.number} marked dirty — cleaning task created`);
      setConfirm(null);
    },
    onError: (e) => { refresh(); toast.error(e.response?.data?.message || 'Failed'); setConfirm(null); },
  });

  // Maintenance: room -> maintenance + a work order on the Maintenance page
  const sendToMaintenance = useMutation({
    mutationFn: async () => {
      await maintApi.createWO({
        title:       `Room ${room.number} maintenance`,
        description: `Room ${room.number} reported for maintenance`,
        room_id:     room.id,
        category:    'general',
        priority:    'normal',
      });
      await roomApi.updateRoomStatus(room.id, { status: 'maintenance' });
    },
    onSuccess: () => {
      refresh(); qc.invalidateQueries(['work-orders']);
      toast.success(`Room ${room.number} set to maintenance — work order created`);
      setConfirm(null);
      navigate('/maintenance');
    },
    onError: (e) => { refresh(); toast.error(e.response?.data?.message || 'Failed'); setConfirm(null); },
  });

  const hasUpcoming    = !!room.upcoming_reservation;
  const canAssign      = ['available', 'clean'].includes(room.status) && !room.is_blocked && !hasUpcoming;
  const canHousekeep   = room.status === 'dirty';          // clean, reserved and occupied rooms don't need it
  const canMaintenance = room.status !== 'maintenance';    // anything can break, even with a guest in
  const busy           = sendToHousekeeping.isPending || sendToMaintenance.isPending || setStatus.isPending || unblock.isPending;
  const upcoming = room.upcoming_reservation;
  const current  = room.current_reservation;
  const status   = statusInfo(room, !!upcoming && ['available', 'clean'].includes(room.status));
  const tone     = TONES[status.tone];

  // Guest row
  const guest = current?.guest_name
    ? current.guest_name
    : room.status === 'occupied' ? 'No name'
    : 'Vacant';

  // Turn row: next movement for this room
  let turn = 'Not yet';
  if (current?.check_out_date) {
    turn = `Check-out: ${fmtDate(current.check_out_date)}${current.guest_name ? ` (${current.guest_name})` : ''}`;
  } else if (upcoming) {
    turn = `Check-in: ${fmtDate(upcoming.check_in_date)}${upcoming.guest_name ? ` (${upcoming.guest_name})` : ''}`;
  }

  // Notes row
  const notes = room.is_blocked
    ? `Blocked: ${room.block_reason || 'no reason'}`
    : (room.notes || 'No notes');

  const stop = (fn) => (e) => { e.stopPropagation(); fn(); };

  return (
    <div
      className="card flex flex-col overflow-hidden cursor-pointer transition-shadow hover:shadow-md"
      style={{ borderTop: `3px solid ${tone.color}` }}
      onClick={() => onView(room)}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-3 pt-2.5 pb-2.5 flex-shrink-0">
        <p className="text-sm font-semibold truncate min-w-0" style={{ color: 'var(--text-base)' }}>
          Room {room.number}{room.room_types?.name ? ` · ${room.room_types.name}` : ''}
        </p>
        {canSetStatus ? (
          <ActionMenu variant="badge" label={status.text} disabled={busy} align="right"
            style={{ backgroundColor: tone.bg, color: tone.color }}
            items={roomStatusItems(room, { request: requestStatus, onUnblock: () => unblock.mutate() })} />
        ) : (
          <span className="badge text-xs whitespace-nowrap flex-shrink-0"
            style={{ backgroundColor: tone.bg, color: tone.color }}>
            {status.text}
          </span>
        )}
      </div>

      {/* Stats strip */}
      <div className="grid grid-cols-3 flex-shrink-0"
        style={{ borderTop: '1px solid var(--border-soft)', borderBottom: '1px solid var(--border-soft)' }}>
        <StripCell label="Floor"  value={room.floor ?? 0} />
        <StripCell label="Max"    value={room.room_types?.max_occupancy ? `${room.room_types.max_occupancy} guests` : '—'} />
        <div className="px-2 py-1.5 min-w-0 text-center">
          <p className="text-[10px] uppercase tracking-wider truncate" style={{ color: 'var(--text-muted)' }}>Rate</p>
          <p className="text-xs font-medium truncate mt-0.5 font-mono" style={{ color: 'var(--text-base)' }}>
            {formatRatePerNight(room.room_types?.base_rate)}
          </p>
        </div>
      </div>

      {/* Detail rows */}
      <div className="px-3 py-2 flex-1 min-h-0 space-y-0.5">
        <Row label="Guest">{guest}</Row>
        <Row label="Turn">{turn}</Row>
        <Row label="Notes">{notes}</Row>
      </div>

      {/* Actions — the status itself is changed from the badge above */}
      <div className="card-actions px-3 pb-2.5 pt-2 flex-shrink-0"
        style={{ borderTop: '1px solid var(--border-soft)', display: 'flex', flexWrap: 'nowrap', gap: 6 }}>
        <button style={{ flex: '1 1 0' }} className="card-action-btn" disabled={!canAssign || busy}
          title="Assign guest"
          onClick={stop(() => navigate('/reservations', { state: { newReservation: true, roomId: room.id } }))}>
          <UserPlus size={11} /> Assign
        </button>
        <button style={{ flex: '1 1 0' }} className="card-action-btn" disabled={!canHousekeep || busy}
          title="Housekeeping"
          onClick={stop(() => setConfirm('housekeeping'))}>
          <Sparkles size={11} /> HK
        </button>
        <button style={{ flex: '1 1 0' }} className="card-action-btn" disabled={!canMaintenance || busy}
          title="Maintenance"
          onClick={stop(() => setConfirm('maintenance'))}>
          <Wrench size={11} /> Maintain
        </button>
        <button style={{ flex: '1 1 0' }} className="card-action-btn" title="Edit" onClick={stop(() => onEdit(room))}>
          <Pencil size={11} /> Edit
        </button>
      </div>

      <div onClick={e => e.stopPropagation()}>
        <ConfirmDialog
          open={!!pendingStatus}
          onClose={() => setPendingStatus(null)}
          onConfirm={() => setStatus.mutate(pendingStatus)}
          title={`Change Room ${room.number} while a guest is checked in?`}
          message="This only changes the room's status. It does not check the guest out or move them."
          confirmLabel={setStatus.isPending ? 'Working…' : 'Change status'}
          danger
        />
        <ConfirmDialog
          open={confirm === 'housekeeping'}
          onClose={() => setConfirm(null)}
          onConfirm={() => sendToHousekeeping.mutate()}
          title={`Send Room ${room.number} to housekeeping?`}
          message="The room will be marked dirty and a cleaning task will be added to the Housekeeping page."
          confirmLabel={sendToHousekeeping.isPending ? 'Working…' : 'Mark dirty'}
        />
        <ConfirmDialog
          open={confirm === 'maintenance'}
          onClose={() => setConfirm(null)}
          onConfirm={() => sendToMaintenance.mutate()}
          title={`Send Room ${room.number} to maintenance?`}
          message={room.status === 'occupied'
            ? 'The room will be set to maintenance and a work order added. The current guest will need to be moved.'
            : 'The room will be set to maintenance and a work order will be added to the Maintenance page.'}
          confirmLabel={sendToMaintenance.isPending ? 'Working…' : 'Set to maintenance'}
        />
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
            style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))' }}>
            {rooms.filter(r => (r.floor ?? 0) === floor).map(room => (
              <RoomCard key={room.id} room={room} onView={onView} onEdit={onEdit} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}