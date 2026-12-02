import { useState, useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import SlidePanel from '../../components/shared/SlidePanel';
import { usePanelLayout }             from '../../hooks/usePanelLayout';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Search, ChevronUp, ChevronDown, CreditCard, FileText } from 'lucide-react';
import * as resApi        from '../../lib/api/reservationApi';
import { printInvoice }   from '../../lib/api/folioApi';
import DataTable          from '../../components/shared/DataTable';
import StatusBadge        from '../../components/shared/StatusBadge';
import ConfirmDialog      from '../../components/shared/ConfirmDialog';
import ReservationForm    from './components/ReservationForm';
import ReservationDetail  from './components/ReservationDetail';
import CheckInForm        from './components/CheckInForm';
import CheckOutForm       from './components/CheckOutForm';
import ExtendStayForm     from './components/ExtendStayForm';
import SetCheckOutForm    from './components/SetCheckOutForm';
import ChangeRoomForm     from './components/ChangeRoomForm';
import DiscountForm       from './components/DiscountForm';
import { formatDate, formatCurrency } from '../../utils/format';
import toast from 'react-hot-toast';
import { useSubscriptionGate }    from '../../hooks/useSubscriptionGate';
import SubscriptionPaywall         from '../../components/shared/SubscriptionPaywall';

const STATUS_TABS = [
  { label: 'All',         value: ''            },
  { label: 'Confirmed',   value: 'confirmed'   },
  { label: 'In House',    value: 'checked_in'  },
  { label: 'Checked Out', value: 'checked_out' },
  { label: 'Cancelled',   value: 'cancelled'   },
];

const SORT_OPTIONS = [
  { value: 'check_in_date',  label: 'Check-in'  },
  { value: 'check_out_date', label: 'Check-out' },
  { value: 'total_amount',   label: 'Amount'    },
  { value: 'created_at',     label: 'Created'   },
];


const PAYMENT_METHOD_LABEL = {
  on_arrival:    'On Arrival',
  bank_transfer: 'Bank Transfer',
  paystack:      'Card',
};

const PAYMENT_STATUS_STYLE = {
  pending:          { bg: 'var(--s-yellow-bg)', color: 'var(--s-yellow-text)', label: 'Pending'           },
  pending_transfer: { bg: 'var(--s-blue-bg)',   color: 'var(--s-blue-text)',   label: 'Awaiting Transfer' },
  paid:             { bg: 'var(--s-green-bg)',   color: 'var(--s-green-text)', label: 'Paid'              },
  refunded:         { bg: 'var(--s-red-bg)',     color: 'var(--s-red-text)',   label: 'Refunded'          },
};

function PaymentBadge({ status }) {
  const s = PAYMENT_STATUS_STYLE[status] || PAYMENT_STATUS_STYLE.pending;
  return (
    <span className="text-xs font-medium px-2 py-0.5 rounded-full whitespace-nowrap"
      style={{ backgroundColor: s.bg, color: s.color }}>
      {s.label}
    </span>
  );
}

function useIsMobile() {
    useEffect(() => {
    const fn = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', fn);
    return () => window.removeEventListener('resize', fn);
  }, []);
  return isMobile;
}

function MoreMenu({ r, onMarkPaid, onCancel }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);

  useEffect(() => {
    const handler = e => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const canMarkPaid = ['pending','pending_transfer'].includes(r.payment_status) && r.payment_method !== 'on_arrival';
  const canCancel   = r.status === 'confirmed';                       // a checked-in guest is checked out, not cancelled
  const canInvoice  = ['checked_in','checked_out'].includes(r.status); // a folio exists from check-in onwards

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button
        onClick={e => { e.stopPropagation(); setOpen(o => !o); }}
        className="text-xs px-2 py-1 rounded-md"
        style={{ color: 'var(--text-muted)', backgroundColor: open ? 'var(--bg-subtle)' : 'transparent', letterSpacing: 0, lineHeight: 1 }}
        onMouseEnter={e => e.currentTarget.style.backgroundColor = 'var(--bg-subtle)'}
        onMouseLeave={e => { if (!open) e.currentTarget.style.backgroundColor = 'transparent'; }}>
        ⋮
      </button>
      {open && (
        <div className="card" style={{
          position: 'absolute', right: 0, top: 'calc(100% + 4px)',
          minWidth: 140, zIndex: 50, padding: 4,
          boxShadow: 'var(--shadow-md)',
        }}>
          {canMarkPaid && (
            <button
              onClick={e => { e.stopPropagation(); setOpen(false); onMarkPaid(); }}
              className="w-full text-left px-3 py-2 text-xs rounded-md flex items-center gap-2"
              style={{ color: 'var(--s-green-text)' }}
              onMouseEnter={e => e.currentTarget.style.backgroundColor = 'var(--s-green-bg)'}
              onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}>
              <CreditCard size={11} /> Mark as Paid
            </button>
          )}
          {canInvoice && (
            <button
              onClick={e => { e.stopPropagation(); setOpen(false); printInvoice({ reservationId: r.id }); }}
              className="w-full text-left px-3 py-2 text-xs rounded-md flex items-center gap-2"
              style={{ color: 'var(--text-base)' }}
              onMouseEnter={e => e.currentTarget.style.backgroundColor = 'var(--bg-subtle)'}
              onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}>
              <FileText size={11} /> Print Invoice
            </button>
          )}
          {canCancel && (
            <button
              onClick={e => { e.stopPropagation(); setOpen(false); onCancel(); }}
              className="w-full text-left px-3 py-2 text-xs rounded-md"
              style={{ color: 'var(--s-red-text)' }}
              onMouseEnter={e => e.currentTarget.style.backgroundColor = 'var(--s-red-bg)'}
              onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}>
              Cancel
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export default function ReservationsPage() {
  const { isLocked } = useSubscriptionGate();
  const [panel,    setPanel]    = useState(null);
  const { contentStyle } = usePanelLayout(!!panel);
  const routeLocation = useLocation();
  const routeNavigate = useNavigate();
  useEffect(() => {
    if (routeLocation.state?.newReservation) {
      setPanel({ type: 'new', roomId: routeLocation.state.roomId || null });
      routeNavigate(routeLocation.pathname, { replace: true, state: null });
    }
  }, [routeLocation.state]);
  if (isLocked) return <SubscriptionPaywall />;

  const qc = useQueryClient();

  const [status,   setStatus]   = useState('');
  const [search,   setSearch]   = useState('');
  const [sort,     setSort]     = useState('check_in_date');
  const [order,    setOrder]    = useState('desc');
  const [cancel,   setCancel]   = useState(null);
  const [markPaid, setMarkPaid] = useState(null);

  const openPanel  = (type, res = null) => setPanel({ type, res });
  const closePanel = () => setPanel(null);
  const onDone     = () => { closePanel(); qc.invalidateQueries(['reservations']); };

  const { data, isLoading } = useQuery({
    queryKey: ['reservations', status],
    queryFn:  () => resApi.getReservations(status ? { status } : {}).then(r => r.data.data),
  });

  const doCancel = useMutation({
    mutationFn: ({ id, reason }) => resApi.cancelReservation(id, { reason }),
    onSuccess: () => { toast.success('Reservation cancelled'); setCancel(null); qc.invalidateQueries(['reservations']); },
    onError:   (e) => toast.error(e.response?.data?.message || 'Failed'),
  });

  const doMarkPaid = useMutation({
    mutationFn: (id) => resApi.markPaymentReceived(id, { payment_status: 'paid' }),
    onSuccess: () => { toast.success('Payment marked as received'); setMarkPaid(null); qc.invalidateQueries(['reservations']); },
    onError:   (e) => toast.error(e.response?.data?.message || 'Failed to update payment'),
  });

  const reservations = (data || [])
    .filter(r => {
      if (!search) return true;
      const q = search.toLowerCase();
      return (
        r.reservation_no?.toLowerCase().includes(q) ||
        r.guests?.full_name?.toLowerCase().includes(q) ||
        r.rooms?.number?.toLowerCase().includes(q)
      );
    })
    .sort((a, b) => {
      const av = a[sort] ?? '';
      const bv = b[sort] ?? '';
      if (typeof av === 'number') return order === 'asc' ? av - bv : bv - av;
      return order === 'asc'
        ? String(av).localeCompare(String(bv))
        : String(bv).localeCompare(String(av));
    });

  const panelTitle = { new: 'New Reservation', detail: 'Reservation', checkin: 'Check In', checkout: 'Check Out', extend: 'Extend Stay', setcheckout: 'Set Check-out', addroom: 'Add Room', changeroom: 'Change Room', discount: 'Discount' }[panel?.type] || '';

  const panelContent = () => {
    if (!panel) return null;
    switch (panel.type) {
      case 'detail':   return <ReservationDetail reservation={panel.res} onAction={(type) => openPanel(type, panel.res)} />;
      case 'new':      return <ReservationForm initialRoomId={panel.roomId} onSuccess={onDone} onClose={closePanel} />;
      case 'checkin':  return <CheckInForm reservation={panel.res} onSuccess={onDone} onClose={closePanel} />;
      case 'checkout': return <CheckOutForm reservation={panel.res} onSuccess={onDone} onExtend={() => openPanel(panel.res.check_out_date ? 'extend' : 'setcheckout', panel.res)} />;
      case 'extend':   return <ExtendStayForm reservation={panel.res} onSuccess={onDone} onClose={closePanel} />;
      case 'setcheckout': return <SetCheckOutForm reservation={panel.res} onSuccess={onDone} onClose={closePanel} />;
      case 'addroom':  return <ReservationForm groupWith={panel.res} onSuccess={onDone} onClose={closePanel} />;
      case 'discount':   return <DiscountForm reservation={panel.res} onSuccess={onDone} onClose={closePanel} />;
      case 'changeroom': return <ChangeRoomForm reservation={panel.res} onSuccess={() => { onDone(); qc.invalidateQueries(['rooms']); qc.invalidateQueries(['rooms-available']); }} onClose={closePanel} />;
      default:         return null;
    }
  };

  const columns = [
    { key: 'reservation_no', label: 'Ref',
      render: r => <span className="font-mono text-xs font-medium" style={{ color: 'var(--brand)' }}>{r.reservation_no}</span> },
    { key: 'guest', label: 'Guest',
      render: r => <span style={{ color: 'var(--text-base)' }}>{r.guests?.full_name || '—'}</span> },
    { key: 'room', label: 'Room',
      render: r => r.rooms?.number
        ? <span className="font-medium" style={{ color: 'var(--text-base)' }}>Room {r.rooms.number}</span>
        : <span style={{ color: 'var(--text-muted)' }}>Unassigned</span> },
    { key: 'check_in_date',  label: 'Check-in',  render: r => formatDate(r.check_in_date)   },
    { key: 'check_out_date', label: 'Check-out', render: r => r.check_out_date ? formatDate(r.check_out_date) : 'Open' },
    { key: 'total_amount',   label: 'Amount',    render: r => formatCurrency(r.total_amount) },
    { key: 'status',         label: 'Status',    render: r => <StatusBadge status={r.status} /> },

    // ── Payment ──────────────────────────────────────────────────────────
    { key: 'payment', label: 'Payment',
      render: r => {
        // Cancelled / no-show — never show payment info
        if (['cancelled', 'no_show'].includes(r.status)) {
          return <span className="text-xs" style={{ color: 'var(--text-muted)' }}>—</span>;
        }
        // Confirmed pay-on-arrival — payment hasn't happened yet, don't show a misleading badge
        if (r.status === 'confirmed' && r.payment_method === 'on_arrival' && r.payment_status !== 'paid') {
          return (
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              On Arrival
            </span>
          );
        }
        return (
          <div className="flex flex-col gap-1 items-start">
            <PaymentBadge status={r.payment_status || 'pending'} />
            {r.payment_method && r.payment_method !== 'on_arrival' && r.payment_status === 'pending_transfer' && (
              <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                {PAYMENT_METHOD_LABEL[r.payment_method] || r.payment_method}
              </span>
            )}
          </div>
        );
      },
    },

    { key: 'actions', label: '', width: '150px',
      render: r => {
        const isOpen = panel?.res?.id === r.id;
        const showMore = ['confirmed','checked_in','checked_out'].includes(r.status);
        return (
          <div className="flex items-center justify-end gap-1.5">
            {!isOpen && r.status === 'confirmed' && (
              <button onClick={e => { e.stopPropagation(); openPanel('checkin', r); }}
                className="btn-primary text-xs px-3 py-1.5 whitespace-nowrap">Check In</button>
            )}
            {!isOpen && r.status === 'checked_in' && (
              <button onClick={e => { e.stopPropagation(); openPanel('checkout', r); }}
                className="btn-secondary text-xs px-3 py-1.5 whitespace-nowrap">Check Out</button>
            )}
            {showMore && <MoreMenu r={r} onMarkPaid={() => setMarkPaid(r)} onCancel={() => setCancel(r)} />}
          </div>
        );
      },
    },
  ];

  const MobileCard = ({ row: r }) => (
    <div className="card p-4 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div>
          <span className="font-mono text-xs font-medium" style={{ color: 'var(--brand)' }}>{r.reservation_no}</span>
          <p className="text-sm font-medium mt-0.5" style={{ color: 'var(--text-base)' }}>{r.guests?.full_name || '—'}</p>
          <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
            {r.rooms?.number ? `Room ${r.rooms.number}` : 'Unassigned'} · {formatDate(r.check_in_date)} → {r.check_out_date ? formatDate(r.check_out_date) : 'Open'}
          </p>
        </div>
        <div className="text-right flex-shrink-0 flex flex-col gap-1 items-end">
          <StatusBadge status={r.status} />
          {!['cancelled','no_show'].includes(r.status) &&
           !(r.status === 'confirmed' && r.payment_method === 'on_arrival' && r.payment_status !== 'paid') && (
            <PaymentBadge status={r.payment_status || 'pending'} />
          )}
          {r.status === 'confirmed' && r.payment_method === 'on_arrival' && r.payment_status !== 'paid' && (
            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>On Arrival</span>
          )}
          <p className="text-xs font-mono mt-0.5" style={{ color: 'var(--text-base)' }}>{formatCurrency(r.total_amount)}</p>
          {r.payment_method && !['cancelled','no_show'].includes(r.status) && (
            <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {PAYMENT_METHOD_LABEL[r.payment_method] || r.payment_method}
            </p>
          )}
        </div>
      </div>
      <div className="flex gap-2 pt-1 flex-wrap" style={{ borderTop: '1px solid var(--border-soft)' }}>
        {r.status === 'confirmed' && (
          <button onClick={() => openPanel('checkin', r)} className="btn-primary text-xs px-3 py-1.5 flex-1 justify-center">Check In</button>
        )}
        {r.status === 'checked_in' && (
          <button onClick={() => openPanel('checkout', r)} className="btn-secondary text-xs px-3 py-1.5 flex-1 justify-center">Check Out</button>
        )}
        {['confirmed','checked_in'].includes(r.status) &&
         ['pending','pending_transfer'].includes(r.payment_status) &&
         r.payment_method !== 'on_arrival' && (
          <button onClick={() => setMarkPaid(r)}
            className="text-xs px-3 py-1.5 rounded-md flex items-center gap-1"
            style={{ backgroundColor: 'var(--s-green-bg)', color: 'var(--s-green-text)' }}>
            <CreditCard size={11} /> Mark Paid
          </button>
        )}
        {['checked_in','checked_out'].includes(r.status) && (
          <button onClick={() => printInvoice({ reservationId: r.id })}
            className="text-xs px-3 py-1.5 rounded-md flex items-center gap-1"
            style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-base)' }}>
            <FileText size={11} /> Invoice
          </button>
        )}
        {r.status === 'confirmed' && (
          <button onClick={() => setCancel(r)}
            className="text-xs px-3 py-1.5 rounded-md"
            style={{ backgroundColor: 'var(--s-red-bg)', color: 'var(--s-red-text)' }}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );

  const panelOpen = !!panel;

  return (
    <div style={{ display: 'flex', gap: 0, minHeight: 0, position: 'relative', overflow: 'hidden' }}>

      {/* ── Left: table area ── */}
      <div style={{
        flex: 1,
        minWidth: 0,
        ...contentStyle,
      }}>
        <div className="space-y-4">

          {/* Controls row */}
          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative" style={{ width: 200 }}>
              <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
              <input className="input pl-8 text-sm" placeholder="Search…"
                value={search} onChange={e => setSearch(e.target.value)} />
            </div>

            <div className="flex gap-0.5 p-1 rounded-lg overflow-x-auto" style={{ backgroundColor: 'var(--bg-subtle)' }}>
              {STATUS_TABS.map(t => (
                <button key={t.value} onClick={() => setStatus(t.value)}
                  className="px-3 py-1 text-xs font-medium rounded-md transition-all whitespace-nowrap"
                  style={{
                    backgroundColor: status === t.value ? 'var(--bg-surface)' : 'transparent',
                    color:           status === t.value ? 'var(--text-base)'  : 'var(--text-muted)',
                    boxShadow:       status === t.value ? 'var(--shadow-xs)'  : 'none',
                  }}>
                  {t.label}
                </button>
              ))}
            </div>

            <select className="input text-sm" style={{ width: 'auto' }}
              value={sort} onChange={e => setSort(e.target.value)}>
              {SORT_OPTIONS.map(o => (
                <option key={o.value} value={o.value}>Sort: {o.label}</option>
              ))}
            </select>

            <button onClick={() => setOrder(o => o === 'asc' ? 'desc' : 'asc')}
              className="btn-ghost px-2.5 py-1.5 flex items-center gap-1 text-xs"
              style={{ color: 'var(--text-muted)' }}>
              {order === 'asc' ? <><ChevronUp size={13} /> Asc</> : <><ChevronDown size={13} /> Desc</>}
            </button>

            <div style={{ flex: 1 }} />

            <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
              {reservations.length} record{reservations.length !== 1 ? 's' : ''}
            </span>

            {!panelOpen && (
              <button onClick={() => openPanel('new')} className="btn-primary text-xs">
                <Plus size={14} /> New
              </button>
            )}
          </div>

          <DataTable
            columns={columns}
            data={reservations}
            loading={isLoading}
            emptyTitle="No reservations found"
            mobileCard={MobileCard}
            onRowClick={r => openPanel('detail', r)}
          />
        </div>
      </div>

      {/* Mobile backdrop */}
      {/* ── Right: slide-in panel ── */}
      <SlidePanel open={panelOpen} onClose={closePanel} title={panelTitle}>
        {panelContent()}
      </SlidePanel>

      {/* Cancel confirm */}
      <ConfirmDialog
        open={!!cancel} onClose={() => setCancel(null)}
        onConfirm={() => doCancel.mutate({ id: cancel?.id, reason: 'Cancelled by staff' })}
        title="Cancel Reservation"
        message={`Cancel ${cancel?.reservation_no} for ${cancel?.guests?.full_name}?`}
        confirmLabel="Yes, Cancel" danger
      />

      {/* Mark as Paid confirm */}
      <ConfirmDialog
        open={!!markPaid} onClose={() => setMarkPaid(null)}
        onConfirm={() => doMarkPaid.mutate(markPaid?.id)}
        title="Confirm Payment Received"
        message={
          markPaid?.payment_method === 'bank_transfer'
            ? `Confirm bank transfer from ${markPaid?.guests?.full_name} has been received and verified?`
            : `Mark payment as received for ${markPaid?.guests?.full_name}?`
        }
        confirmLabel="Yes, Mark Paid"
      />
    </div>
  );
}