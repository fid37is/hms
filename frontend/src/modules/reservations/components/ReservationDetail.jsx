// src/modules/reservations/components/ReservationDetail.jsx
import { useQuery } from '@tanstack/react-query';
import { LogIn, LogOut, BedDouble, ArrowLeftRight, Percent, User, UserPlus, Users, Calendar, CreditCard, FileText } from 'lucide-react';
import { printInvoice } from '../../../lib/api/folioApi';
import GroupBilling from './GroupBilling';
import ActionMenu from '../../../components/shared/ActionMenu';
import * as resApi from '../../../lib/api/reservationApi';
import StatusBadge from '../../../components/shared/StatusBadge';
import { formatCurrency, formatDate, formatDateTime } from '../../../utils/format';
import { useAuthStore } from '../../../store/authStore';

const PAYMENT_STATUS_STYLE = {
  pending:          { color: 'var(--s-yellow-text)', bg: 'var(--s-yellow-bg)', label: 'Pending' },
  pending_transfer: { color: 'var(--s-blue-text)',   bg: 'var(--s-blue-bg)',   label: 'Awaiting Transfer' },
  paid:             { color: 'var(--s-green-text)',  bg: 'var(--s-green-bg)',  label: 'Paid' },
  refunded:         { color: 'var(--s-red-text)',    bg: 'var(--s-red-bg)',    label: 'Refunded' },
};

function InfoRow({ label, value }) {
  if (!value && value !== 0) return null;
  return (
    <div className="flex justify-between items-start py-2" style={{ borderBottom: '1px solid var(--border-soft)' }}>
      <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span className="text-xs font-medium text-right ml-4" style={{ color: 'var(--text-base)' }}>{value}</span>
    </div>
  );
}

function Section({ icon: Icon, title, children }) {
  return (
    <div>
      <div className="flex items-center gap-2 mb-2">
        <Icon size={12} style={{ color: 'var(--text-muted)' }} />
        <p className="text-xs font-semibold uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>{title}</p>
      </div>
      {children}
    </div>
  );
}

export default function ReservationDetail({ reservation: r, onAction }) {
  // Fetch full detail
  const { data, isLoading } = useQuery({
    queryKey: ['reservation', r.id],
    queryFn:  () => resApi.getReservationById(r.id).then(res => res.data.data),
  });

  const res = data || r;
  const canDiscount = useAuthStore(s => s.hasPermission('billing:discount'));
  const canInvoice  = useAuthStore(s => s.hasPermission('billing:read')) && ['checked_in','checked_out'].includes(res.status);
  // No check-out date = open stay: runs until the guest is checked out
  const isOpenStay = !res.check_out_date;
  const nights = isOpenStay ? 0 : Math.ceil((new Date(res.check_out_date) - new Date(res.check_in_date)) / 86400000);
  const payStyle = PAYMENT_STATUS_STYLE[res.payment_status] || PAYMENT_STATUS_STYLE.pending;

  if (isLoading && !data) return (
    <div className="flex items-center justify-center h-40">
      <div className="animate-spin rounded-full h-7 w-7 border-2"
        style={{ borderColor: 'var(--brand)', borderTopColor: 'transparent' }} />
    </div>
  );

  return (
    <div className="flex flex-col h-full">
      {/* Subheader */}
      <div className="px-5 py-3 flex-shrink-0"
        style={{ borderBottom: '1px solid var(--border-soft)', backgroundColor: 'var(--bg-subtle)' }}>
        <div className="flex items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold" style={{ color: 'var(--text-base)' }}>
              {res.guests?.full_name || '—'}
            </p>
            <p className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{res.reservation_no}</p>
          </div>
          <div className="flex items-center gap-2 flex-shrink-0">
            <StatusBadge status={res.status} />
            {!['cancelled','no_show'].includes(res.status) && (
              <span className="text-xs px-2 py-0.5 rounded-full font-medium"
                style={{ backgroundColor: payStyle.bg, color: payStyle.color }}>
                {payStyle.label}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Scrollable body */}
      <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">

        {/* Stay */}
        <Section icon={Calendar} title="Stay">
          <InfoRow label="Room"      value={res.rooms?.number ? `Room ${res.rooms.number}${res.rooms.room_types?.name ? ` — ${res.rooms.room_types.name}` : ''}` : 'Unassigned'} />
          <InfoRow label="Check-in"  value={formatDate(res.check_in_date)} />
          <InfoRow label="Check-out" value={isOpenStay ? 'Not set (open stay)' : formatDate(res.check_out_date)} />
          <InfoRow label="Duration"  value={isOpenStay ? 'Open — charged nightly until check-out' : `${nights} night${nights !== 1 ? 's' : ''}`} />
          <InfoRow label="Adults"    value={res.adults} />
          {res.children > 0 && <InfoRow label="Children" value={res.children} />}
          <InfoRow label="Source"    value={res.booking_source?.replace(/_/g, ' ')} />
          <InfoRow label="Rate plan" value={res.rate_plan_name || 'Standard rate'} />
        </Section>

        {/* Guest */}
        <Section icon={User} title="Guest">
          <InfoRow label="Name"  value={res.guests?.full_name} />
          <InfoRow label="Email" value={res.guests?.email} />
          <InfoRow label="Phone" value={res.guests?.phone} />
          {res.guests?.nationality && <InfoRow label="Nationality" value={res.guests.nationality} />}
        </Section>

        {/* Financials */}
        <Section icon={CreditCard} title="Financials">
          <InfoRow label="Rate / night"  value={formatCurrency(res.rate_per_night)} />
          {res.discount_amount > 0 && (isOpenStay || res.open_stay) && (
            <>
              <InfoRow
                label={`Discount${res.discount_type === 'percent' ? ` (${res.discount_value}%)` : ''} per night`}
                value={`− ${formatCurrency(res.discount_amount)}`} />
              <InfoRow label="Payable / night" value={formatCurrency(Math.max(0, res.rate_per_night - res.discount_amount))} />
              <InfoRow label="Reason" value={res.discount_reason} />
            </>
          )}
          {res.discount_amount > 0 && !(isOpenStay || res.open_stay) && (
            <>
              <InfoRow label="Subtotal" value={formatCurrency((res.total_amount || 0) + res.discount_amount)} />
              <InfoRow
                label={`Discount${res.discount_type === 'percent' ? ` (${res.discount_value}%)` : ''}`}
                value={`− ${formatCurrency(res.discount_amount)}`} />
              {res.discount_type === 'fixed' && (
                <InfoRow label="Discount type"
                  value={res.discount_scope === 'per_night'
                    ? `${formatCurrency(res.discount_value)} off each night`
                    : 'Off the total bill'} />
              )}
              <InfoRow label="Reason" value={res.discount_reason} />
            </>
          )}
          <InfoRow label={res.discount_amount > 0 ? 'Total payable' : 'Total'}
            value={isOpenStay && res.status !== 'checked_out' ? 'Charged nightly' : formatCurrency(res.total_amount)} />
          {res.deposit_amount > 0 && <InfoRow label="Deposit" value={formatCurrency(res.deposit_amount)} />}
          {res.amount_paid > 0    && <InfoRow label="Paid"    value={formatCurrency(res.amount_paid)} />}
          <InfoRow label="Payment method" value={res.payment_method?.replace(/_/g, ' ')} />
        </Section>

        {/* Rooms booked together with this one */}
        {res.group_id && <GroupBilling reservation={res} />}

        {/* Timestamps */}
        {(res.actual_check_in || res.actual_check_out) && (
          <Section icon={FileText} title="Activity">
            {res.actual_check_in  && <InfoRow label="Checked in"  value={formatDateTime(res.actual_check_in)} />}
            {res.actual_check_out && <InfoRow label="Checked out" value={formatDateTime(res.actual_check_out)} />}
          </Section>
        )}

        {/* Notes */}
        {(res.special_requests || res.notes) && (
          <Section icon={FileText} title="Notes">
            {res.special_requests && (
              <div className="rounded-md p-3 text-xs" style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-sub)' }}>
                <p className="font-medium mb-1" style={{ color: 'var(--text-muted)' }}>Special Requests</p>
                {res.special_requests}
              </div>
            )}
            {res.notes && (
              <div className="rounded-md p-3 text-xs mt-2" style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-sub)' }}>
                <p className="font-medium mb-1" style={{ color: 'var(--text-muted)' }}>Notes</p>
                {res.notes}
              </div>
            )}
          </Section>
        )}
      </div>

      {/* Invoice — available once a folio exists, whether or not the bill is settled */}
      {canInvoice && res.status === 'checked_out' && (
        <div className="px-5 py-3 flex items-center gap-2 flex-shrink-0"
          style={{ borderTop: '1px solid var(--border-soft)' }}>
          <button className="btn-secondary text-sm flex items-center gap-2 flex-1 justify-center"
            onClick={() => printInvoice({ reservationId: res.id })}>
            <FileText size={14} /> Print Invoice
          </button>
        </div>
      )}

      {/* Action footer — main actions side by side, everything else in the More menu.
          Without onAction (e.g. opened from a guest's profile) only the invoice is offered. */}
      {['confirmed','checked_in'].includes(res.status) && (onAction || canInvoice) && (
        <div className="px-5 py-3 flex items-center gap-2 flex-shrink-0"
          style={{ borderTop: '1px solid var(--border-soft)' }}>
          {onAction && (
            <ActionMenu label="More" className="flex-1" items={[
              { label: res.discount_amount > 0 ? 'Edit Discount' : 'Discount', icon: Percent, hidden: !canDiscount,
                onClick: () => onAction('discount') },
              { label: res.rooms?.number ? 'Change Room' : 'Assign Room', icon: ArrowLeftRight, onClick: () => onAction('changeroom') },
              { label: 'Set Check-out', icon: Calendar, hidden: !isOpenStay, onClick: () => onAction('setcheckout') },
              { label: 'Add Room (same guest)', icon: BedDouble, divider: true, onClick: () => onAction('addroom') },
              { label: "Add Another Guest's Room", icon: UserPlus, onClick: () => onAction('addguest') },
              { label: res.group_id ? 'Add Stays to Group' : 'Group with Other Stays', icon: Users, onClick: () => onAction('group') },
              { label: 'Invoice (this room only)', icon: FileText, divider: true,
                hidden: !(canInvoice && res.group_id && !res.pay_separately),
                onClick: () => printInvoice({ reservationId: res.id, scope: 'room' }) },
            ]} />
          )}
          {canInvoice && res.status === 'checked_in' && (
            <button className="btn-secondary text-sm flex-1 whitespace-nowrap"
              title={res.group_id && !res.pay_separately ? 'One invoice for every stay on the group bill' : undefined}
              onClick={() => printInvoice({ reservationId: res.id })}>
              <FileText size={14} /> Invoice
            </button>
          )}
          {onAction && res.status === 'confirmed' && (
            <button className="btn-primary text-sm flex-1 whitespace-nowrap" onClick={() => onAction('checkin')}>
              <LogIn size={14} /> Check In
            </button>
          )}
          {onAction && res.status === 'checked_in' && (
            <button className="btn-primary text-sm flex-1 whitespace-nowrap" onClick={() => onAction('checkout')}>
              <LogOut size={14} /> Check Out
            </button>
          )}
        </div>
      )}
    </div>
  );
}