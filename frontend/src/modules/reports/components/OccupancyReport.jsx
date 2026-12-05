import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import * as reportApi from '../../../lib/api/reportApi';
import DataTable      from '../../../components/shared/DataTable';
import LoadingSpinner from '../../../components/shared/LoadingSpinner';
import StatusBadge    from '../../../components/shared/StatusBadge';
import InfoTip       from '../../../components/shared/InfoTip';
import { formatDate } from '../../../utils/format';

function today()      { return new Date().toISOString().split('T')[0]; }
function monthStart() { const d = new Date(); d.setDate(1); return d.toISOString().split('T')[0]; }

export default function OccupancyReport() {
  const [from, setFrom] = useState(monthStart());
  const [to,   setTo]   = useState(today());

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['report-occupancy', from, to],
    queryFn:  () => reportApi.getOccupancy({ date_from: from, date_to: to }).then(r => r.data.data),
    enabled:  !!(from && to),
  });

  const summary = data?.summary || {};

  // A "room night" is one room for one night. Nights = the days between From and To.
  const rooms     = summary.total_rooms || 0;
  const nights    = summary.nights ?? Math.max(0, Math.round((new Date(to) - new Date(from)) / 86400000));
  const available = summary.total_room_nights || 0;
  const occupied  = summary.occupied_nights   || 0;
  const plural    = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  const stats = [
    { label: 'Occupancy Rate', value: summary.occupancy_rate || '0%', align: 'left',
      sub: `${occupied} of ${available} room nights`,
      tip: 'How full the hotel was: room nights occupied divided by room nights available.' },
    { label: 'Room Nights Available', value: available, align: 'left',
      sub: `${plural(rooms, 'room')} × ${plural(nights, 'night')}`,
      tip: 'Every room for every night in the selected period, whether or not it was booked. One room for one night = 1 room night.' },
    { label: 'Room Nights Occupied', value: occupied, align: 'right',
      sub: 'Nights rooms were in use',
      tip: 'Nights a room was actually booked or in use. A guest in one room for 2 nights counts as 2. Open stays count up to the end of the period.' },
    { label: 'Total Rooms', value: rooms, align: 'right',
      sub: 'Rooms in the hotel',
      tip: 'The number of rooms set up in the hotel.' },
  ];

  const columns = [
    { key: 'reservation_no', label: 'Ref',
      render: r => <span className="font-mono text-xs" style={{ color: 'var(--brand)' }}>{r.reservation_no}</span> },
    { key: 'guest',      label: 'Guest',      render: r => r.guests?.full_name || '—' },
    { key: 'room',       label: 'Room',        render: r => r.rooms?.number || '—' },
    { key: 'check_in_date',  label: 'Check-in',   render: r => formatDate(r.check_in_date) },
    { key: 'check_out_date', label: 'Check-out',  render: r => formatDate(r.check_out_date) },
    { key: 'status',     label: 'Status',      render: r => <StatusBadge status={r.status} /> },
  ];

  return (
    <div className="space-y-5">
      <div className="flex items-end gap-3">
        {[['From', from, setFrom], ['To', to, setTo]].map(([label, val, setFn]) => (
          <div key={label} className="form-group">
            <label className="label">{label}</label>
            <input type="date" className="input w-40" value={val} onChange={e => setFn(e.target.value)} />
          </div>
        ))}
      </div>

      {isLoading ? <LoadingSpinner center /> : data && (
        <>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {stats.map(({ label, value, sub, tip, align }) => (
              <div key={label} className="stat-card">
                <div className="flex items-center gap-1.5">
                  <p className="stat-label">{label}</p>
                  <InfoTip text={tip} align={align} />
                </div>
                <p className="stat-value">{value}</p>
                <p className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{sub}</p>
              </div>
            ))}
          </div>
          <div className="card overflow-hidden">
            <div className="card-header">
              <span className="text-sm font-semibold" style={{ color: 'var(--text-base)' }}>Reservations</span>
            </div>
            <DataTable columns={columns} data={data.reservations || []} emptyTitle="No data" />
          </div>
        </>
      )}
    </div>
  );
}
