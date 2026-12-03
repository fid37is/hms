// src/components/shared/HotelDetailsCard.jsx
//
// Read-only summary of the hotel the signed-in user is working in: hotel ID, website address, plan and
// status, location and contact. Visible to every staff member (Settings → Hotel Config and My Profile).
// The hotel ID is what support asks for, so it has a copy button.

import { useQuery } from '@tanstack/react-query';
import { Building2, Hash, Globe, CreditCard, MapPin, Phone, Mail, CalendarDays, Copy } from 'lucide-react';
import toast from 'react-hot-toast';
import * as authApi   from '../../lib/api/authApi';
import * as configApi from '../../lib/api/configApi';
import { formatDate } from '../../utils/format';

const BASE_DOMAIN = import.meta.env.VITE_WEBSITE_BASE_DOMAIN || 'cierlo.app';

const STATUS_STYLE = {
  active:    { bg: 'var(--s-green-bg)', text: 'var(--s-green-text)' },
  trial:     { bg: 'var(--s-yellow-bg)', text: 'var(--s-yellow-text)' },
  expired:   { bg: 'var(--s-red-bg)',   text: 'var(--s-red-text)'   },
  suspended: { bg: 'var(--s-red-bg)',   text: 'var(--s-red-text)'   },
};

const copy = async (value, what) => {
  try { await navigator.clipboard.writeText(value); toast.success(`${what} copied`); }
  catch { toast.error('Could not copy — select the text and copy it manually'); }
};

function Row({ icon: Icon, label, value, mono, copyLabel }) {
  if (!value) return null;
  return (
    <div className="flex items-center gap-3 px-3 py-2.5 rounded-lg" style={{ backgroundColor: 'var(--bg-subtle)' }}>
      <Icon size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
      <span className="text-xs w-24 flex-shrink-0" style={{ color: 'var(--text-muted)' }}>{label}</span>
      <span className={`text-sm font-medium flex-1 min-w-0 break-all ${mono ? 'font-mono' : ''}`}
        style={{ color: 'var(--text-base)' }}>{value}</span>
      {copyLabel && (
        <button type="button" onClick={() => copy(value, copyLabel)} className="btn-ghost px-2 py-1 flex-shrink-0"
          style={{ minHeight: 0, color: 'var(--text-muted)' }} aria-label={`Copy ${copyLabel}`} title={`Copy ${copyLabel}`}>
          <Copy size={14} />
        </button>
      )}
    </div>
  );
}

export default function HotelDetailsCard({ title = 'Hotel Details', className = '' }) {
  const { data: org, isLoading } = useQuery({
    queryKey: ['org-profile'],
    queryFn:  () => authApi.getOrg().then(r => r.data.data),
    staleTime: 5 * 60 * 1000,
  });
  // address / contact come from the hotel configuration; the card still works without it
  const { data: config } = useQuery({
    queryKey: ['hotel-config'],
    queryFn:  () => configApi.getConfig().then(r => r.data.data),
    staleTime: 5 * 60 * 1000,
    retry: false,
  });

  if (isLoading) {
    return (
      <div className={`card p-5 ${className}`}>
        <div className="h-4 w-32 rounded animate-pulse" style={{ backgroundColor: 'var(--bg-subtle)' }} />
      </div>
    );
  }
  if (!org) return null;

  const status = org.status === 'active' && org.plan === 'trial' ? 'trial' : org.status;
  const sc     = STATUS_STYLE[status] || STATUS_STYLE.active;
  const place  = [config?.city, config?.state, config?.country].filter(Boolean).join(', ');
  const trialEnds = org.plan === 'trial' && org.trial_ends_at ? ` · ends ${formatDate(org.trial_ends_at)}` : '';

  return (
    <div className={`card p-5 space-y-4 ${className}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0"
            style={{ backgroundColor: 'var(--brand-subtle)' }}>
            <Building2 size={16} style={{ color: 'var(--brand)' }} />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wider" style={{ color: 'var(--text-muted)' }}>{title}</p>
            <p className="text-sm font-semibold truncate" style={{ color: 'var(--text-base)' }}>
              {config?.hotel_name || org.name}
            </p>
          </div>
        </div>
        <span className="text-xs px-2 py-0.5 rounded-full font-medium capitalize flex-shrink-0"
          style={{ backgroundColor: sc.bg, color: sc.text }}>{status}</span>
      </div>

      <div className="space-y-1">
        <Row icon={Hash}  label="Hotel ID" value={org.id} mono copyLabel="Hotel ID" />
        <Row icon={Globe} label="Website" value={`${org.slug}.${BASE_DOMAIN}`} copyLabel="Website address" />
        <Row icon={Globe} label="Custom domain" value={org.custom_domain} />
        <Row icon={CreditCard} label="Plan" value={`${String(org.plan || '').replace(/_/g, ' ')}${trialEnds}`} />
        <Row icon={MapPin} label="Location" value={[config?.address, place].filter(Boolean).join(', ')} />
        <Row icon={Phone}  label="Phone" value={config?.phone} />
        <Row icon={Mail}   label="Email" value={config?.email} />
        <Row icon={CalendarDays} label="Member since" value={org.created_at ? formatDate(org.created_at) : null} />
      </div>
    </div>
  );
}
