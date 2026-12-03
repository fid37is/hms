import { useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import * as resApi from '../../../lib/api/reservationApi';
import GuestSearch from './GuestSearch';
import LoadingSpinner from '../../../components/shared/LoadingSpinner';
import { formatDate } from '../../../utils/format';
import { groupTitle } from '../../../utils/group';
import toast from 'react-hot-toast';

// Ties this stay together with other stays that are already on the system, under one person in charge.
//   Hosting     – one person pays for everyone: all stays on their account, one bill, one invoice.
//   Introduced  – someone brought the guests in, but each is on the system under their own name and
//                 pays their own bill.
// Either way a stay can be moved on or off the group bill afterwards.
export default function GroupStaysForm({ reservation: res, onSuccess, onClose }) {
  const qc = useQueryClient();
  const anchorGuest = res.guests || null;

  const [kind,   setKind]   = useState('host');
  const [q,      setQ]      = useState('');
  const [search, setSearch] = useState('');
  const [picked, setPicked] = useState(null);          // null = untouched: use the defaults below
  const [holderId,   setHolderId]   = useState(anchorGuest?.id || '');
  const [introducer, setIntroducer] = useState(anchorGuest);

  useEffect(() => {
    const t = setTimeout(() => setSearch(q.trim()), 250);
    return () => clearTimeout(t);
  }, [q]);

  // Already in a group: more stays join it, and who is in charge stays as it is
  const { data: group } = useQuery({
    queryKey: ['res-group', res.id],
    queryFn:  () => resApi.getGroup(res.id).then(r => r.data.data),
    enabled:  !!res.group_id,
  });
  const locked = !!res.group_id && !!group?.group_id;
  const effKind = locked ? group.kind : kind;

  const { data: candidates = [], isLoading } = useQuery({
    queryKey: ['group-candidates', res.id, search],
    queryFn:  () => resApi.getGroupCandidates(res.id, search).then(r => r.data.data),
    keepPreviousData: true,
  });

  // Defaults: a host's own other rooms are ticked; introduced guests are picked one by one
  const defaults  = effKind === 'host' ? candidates.filter(c => c.same_guest).map(c => c.id) : [];
  const selected  = picked ?? new Set(defaults);
  const toggle    = (id) => {
    const next = new Set(selected);
    next.has(id) ? next.delete(id) : next.add(id);
    setPicked(next);
  };

  // Hosts can be any guest among the stays being grouped
  const holders = [];
  const seen = new Set();
  [anchorGuest, ...candidates.filter(c => selected.has(c.id)).map(c => c.guest)].forEach(g => {
    if (g?.id && !seen.has(g.id)) { seen.add(g.id); holders.push(g); }
  });
  const holder = holders.some(h => h.id === holderId) ? holderId : anchorGuest?.id;

  const save = useMutation({
    mutationFn: () => resApi.createGroup(res.id, {
      kind: effKind,
      ...(locked ? {} : (effKind === 'host'
        ? { payer_guest_id: holder }
        : (introducer?.id ? { payer_guest_id: introducer.id } : {}))),
      with: [...selected],
    }),
    onSuccess: () => {
      toast.success('Stays grouped');
      ['res-group', 'reservations', 'reservation', 'open-folios', 'group-candidates', 'folio-res']
        .forEach(k => qc.invalidateQueries([k]));
      onSuccess();
    },
    onError: (e) => toast.error(e.response?.data?.message || 'Failed to group stays'),
  });

  const cards = [
    { value: 'host', title: 'Hosting',
      text: `${anchorGuest?.full_name || 'One person'} is paying for the others. Every stay goes on one account, one bill and one invoice.` },
    { value: 'introducer', title: 'Introduced',
      text: 'Someone brought these guests in, but each guest is on the system under their own name and pays their own bill.' },
  ];

  return (
    <div className="flex flex-col gap-5" style={{ paddingTop: 12 }}>
      <div className="px-3 py-2 rounded-md border" style={{ backgroundColor: 'var(--bg-subtle)', borderColor: 'var(--border-soft)' }}>
        <p className="text-sm font-medium" style={{ color: 'var(--text-base)' }}>
          {anchorGuest?.full_name}{res.rooms?.number ? ` · Room ${res.rooms.number}` : ''}
        </p>
        <p className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {locked ? `Adding stays to this group — ${groupTitle(group.kind, group.payer)}` : `Group ${res.reservation_no} with other stays`}
        </p>
      </div>

      {!locked && (
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" style={{ margin: 0 }}>How are they being billed?</label>
          <div className="flex flex-col gap-2">
            {cards.map(c => (
              <label key={c.value} className="flex items-start gap-3 rounded-lg p-3 cursor-pointer"
                style={{
                  border: `1px solid ${kind === c.value ? 'var(--brand)' : 'var(--border-soft)'}`,
                  backgroundColor: kind === c.value ? 'var(--brand-subtle)' : 'var(--bg-surface)',
                }}>
                <input type="radio" name="gs-kind" value={c.value} checked={kind === c.value}
                  onChange={() => { setKind(c.value); setPicked(null); }}
                  style={{ accentColor: 'var(--brand)', marginTop: 3 }} />
                <span>
                  <span className="block text-sm font-medium" style={{ color: 'var(--text-base)' }}>{c.title}</span>
                  <span className="block text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>{c.text}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      {/* Stays to group with */}
      <div className="form-group" style={{ gap: 8 }}>
        <label className="label" style={{ margin: 0 }}>Stays to include</label>
        <div className="relative">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2" style={{ color: 'var(--text-muted)' }} />
          <input className="input pl-8" placeholder="Guest, room or reference…" value={q} onChange={e => setQ(e.target.value)} />
        </div>
        <div className="rounded-lg overflow-hidden" style={{ border: '1px solid var(--border-soft)', maxHeight: 260, overflowY: 'auto' }}>
          {isLoading ? (
            <div className="py-6"><LoadingSpinner center /></div>
          ) : candidates.length === 0 ? (
            <p className="text-sm text-center py-6" style={{ color: 'var(--text-muted)' }}>
              No other booked or in-house stays to group with.
            </p>
          ) : candidates.map(c => (
            <label key={c.id} className="flex items-center gap-3 px-3 py-2.5 cursor-pointer"
              style={{ borderBottom: '1px solid var(--border-soft)' }}>
              <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)}
                style={{ accentColor: 'var(--brand)' }} />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium truncate" style={{ color: 'var(--text-base)' }}>
                  {c.room_number ? `Room ${c.room_number}` : 'No room yet'} · {c.guest?.full_name || '—'}
                </span>
                <span className="block text-xs" style={{ color: 'var(--text-muted)' }}>
                  <span className="font-mono">{c.reservation_no}</span> · {formatDate(c.check_in_date)} → {c.check_out_date ? formatDate(c.check_out_date) : 'Open'} · {c.status.replace(/_/g, ' ')}
                </span>
              </span>
              {c.same_guest && (
                <span className="text-xs px-2 py-0.5 rounded-full whitespace-nowrap"
                  style={{ backgroundColor: 'var(--brand-subtle)', color: 'var(--brand)' }}>Same guest</span>
              )}
            </label>
          ))}
        </div>
      </div>

      {/* Who is in charge */}
      {!locked && effKind === 'host' && holders.length > 1 && (
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" htmlFor="gs-holder" style={{ margin: 0 }}>Who pays</label>
          <select id="gs-holder" className="input" value={holder} onChange={e => setHolderId(e.target.value)}>
            {holders.map(h => <option key={h.id} value={h.id}>{h.full_name}</option>)}
          </select>
        </div>
      )}
      {!locked && effKind === 'introducer' && (
        <div className="form-group" style={{ gap: 8 }}>
          <label className="label" style={{ margin: 0 }}>Introduced by</label>
          <GuestSearch selected={introducer} onSelect={setIntroducer} />
        </div>
      )}

      <div className="flex justify-end gap-2">
        <button type="button" onClick={onClose} className="btn-secondary">Cancel</button>
        <button type="button" className="btn-primary" disabled={save.isPending || selected.size === 0}
          onClick={() => save.mutate()}>
          {save.isPending ? 'Grouping…' : `Group ${selected.size + 1} stays`}
        </button>
      </div>
    </div>
  );
}
