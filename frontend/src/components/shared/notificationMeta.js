// Shared by the notification popup and the Notifications page.
import { Bell, Calendar, LogIn, LogOut, Wrench, Brush } from 'lucide-react';

export const NOTIF_TYPE_META = {
  checkin:      { icon: LogIn,    color: 'var(--s-green-text)',  bg: 'var(--s-green-bg)',   label: 'Check-in' },
  checkout:     { icon: LogOut,   color: 'var(--s-yellow-text)', bg: 'var(--s-yellow-bg)',  label: 'Check-out' },
  reservation:  { icon: Calendar, color: 'var(--brand)',         bg: 'var(--brand-subtle)', label: 'Reservation' },
  maintenance:  { icon: Wrench,   color: 'var(--s-red-text)',    bg: 'var(--s-red-bg)',     label: 'Maintenance' },
  housekeeping: { icon: Brush,    color: 'var(--text-sub)',      bg: 'var(--bg-subtle)',    label: 'Housekeeping' },
  fnb:          { icon: Bell,     color: 'var(--accent)',        bg: 'var(--brand-subtle)', label: 'F&B' },
};

export const typeMeta = (type) => NOTIF_TYPE_META[type] || NOTIF_TYPE_META.reservation;

export function timeAgo(iso) {
  const diff = Math.floor((Date.now() - new Date(iso)) / 1000);
  if (diff < 60)    return `${Math.max(0, diff)}s ago`;
  if (diff < 3600)  return `${Math.floor(diff / 60)}m ago`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
  return `${Math.floor(diff / 86400)}d ago`;
}
