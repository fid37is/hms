import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bell, CheckCheck, Trash2, ArrowRight } from 'lucide-react';
import { useNotificationsContext } from '../../hooks/NotificationsProvider';
import { NOTIF_TYPE_META, typeMeta, timeAgo } from '../../components/shared/notificationMeta';
import ConfirmDialog   from '../../components/shared/ConfirmDialog';
import LoadingSpinner  from '../../components/shared/LoadingSpinner';

const dayKey = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; };
function dayLabel(iso) {
  const d = new Date(iso), now = new Date();
  const yesterday = new Date(now); yesterday.setDate(now.getDate() - 1);
  if (dayKey(iso) === dayKey(now)) return 'Today';
  if (dayKey(iso) === dayKey(yesterday)) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
}

// The full list behind the header popup: every notification, filterable, grouped by day.
export default function NotificationsPage() {
  const navigate = useNavigate();
  const { notifications, loading, hasMore, loadingMore, loadMore, unreadCount,
          markRead, markAllRead, dismiss, clearAll } = useNotificationsContext();

  const [filter,  setFilter]  = useState('all');   // 'all' | 'unread'
  const [type,    setType]    = useState('');      // '' = every type
  const [confirm, setConfirm] = useState(false);

  const visible = useMemo(() => notifications.filter(n =>
    (filter === 'all' || !n.read) && (!type || n.type === type)), [notifications, filter, type]);

  const groups = useMemo(() => {
    const out = [];
    for (const n of visible) {
      const key = dayKey(n.created_at);
      const last = out[out.length - 1];
      if (last && last.key === key) last.items.push(n);
      else out.push({ key, label: dayLabel(n.created_at), items: [n] });
    }
    return out;
  }, [visible]);

  const open = (n) => {
    if (!n.read) markRead(n.id);
    if (n.link) navigate(n.link);
  };

  return (
    <div className="space-y-4 mx-auto">
      {/* Filters (left) and actions (right) */}
      <div className="flex items-center gap-3 flex-wrap">
        <div className="flex gap-1 p-1 rounded-lg" style={{ backgroundColor: 'var(--bg-subtle)' }}>
          {['all', 'unread'].map(f => (
            <button key={f} onClick={() => setFilter(f)}
              className="px-3 py-1 text-xs font-medium rounded-md transition-all whitespace-nowrap"
              style={{
                backgroundColor: filter === f ? 'var(--bg-surface)' : 'transparent',
                color:           filter === f ? 'var(--text-base)'  : 'var(--text-muted)',
                boxShadow:       filter === f ? 'var(--shadow-xs)'  : 'none',
              }}>
              {f === 'all' ? 'All' : `Unread${unreadCount > 0 ? ` (${unreadCount})` : ''}`}
            </button>
          ))}
        </div>
        <select className="input text-xs w-auto" value={type} onChange={e => setType(e.target.value)} aria-label="Filter by type">
          <option value="">All types</option>
          {Object.entries(NOTIF_TYPE_META).map(([k, m]) => <option key={k} value={k}>{m.label}</option>)}
        </select>

        <div className="flex-1" />

        <button onClick={markAllRead} disabled={unreadCount === 0} className="btn-secondary text-xs px-3 py-1.5 whitespace-nowrap">
          <CheckCheck size={13} /> Mark all read
        </button>
        <button onClick={() => setConfirm(true)} disabled={notifications.length === 0}
          className="btn-secondary text-xs px-3 py-1.5 whitespace-nowrap" style={{ color: 'var(--s-red-text)' }}>
          <Trash2 size={13} /> Clear all
        </button>
      </div>

      {/* List */}
      {loading ? <LoadingSpinner center /> : (
        <div className="card overflow-hidden">
          {groups.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 gap-2">
              <Bell size={28} style={{ color: 'var(--text-muted)', opacity: 0.3 }} />
              <p className="text-sm" style={{ color: 'var(--text-muted)' }}>
                {filter === 'unread' ? 'All caught up!' : type ? 'No notifications of this type' : 'No notifications yet'}
              </p>
            </div>
          ) : groups.map(g => (
            <div key={g.key}>
              <div className="px-4 py-2 text-[11px] font-semibold uppercase tracking-wider"
                style={{ backgroundColor: 'var(--bg-subtle)', color: 'var(--text-muted)', borderBottom: '1px solid var(--border-soft)' }}>
                {g.label}
              </div>
              {g.items.map(n => {
                const meta = typeMeta(n.type);
                const Icon = meta.icon;
                return (
                  <div key={n.id} className="flex items-start gap-3 px-4 py-3"
                    style={{ borderBottom: '1px solid var(--border-soft)', backgroundColor: n.read ? 'transparent' : 'var(--brand-subtle)' }}>
                    <div className="flex-shrink-0 w-9 h-9 rounded-full flex items-center justify-center mt-0.5"
                      style={{ backgroundColor: meta.bg, color: meta.color }}>
                      <Icon size={15} />
                    </div>

                    <button className="flex-1 min-w-0 text-left" onClick={() => { if (!n.read) markRead(n.id); }}>
                      <div className="flex items-center gap-2">
                        <p className="text-sm font-semibold" style={{ color: n.read ? 'var(--text-sub)' : 'var(--text-base)' }}>{n.title}</p>
                        {!n.read && <span className="w-2 h-2 rounded-full flex-shrink-0" style={{ backgroundColor: 'var(--brand)' }} />}
                      </div>
                      <p className="text-xs mt-1 whitespace-pre-wrap" style={{ color: 'var(--text-base)' }}>{n.body}</p>
                      <p className="text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>
                        {meta.label} · {timeAgo(n.created_at)} · {new Date(n.created_at).toLocaleString()}
                      </p>
                    </button>

                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      {n.link && (
                        <button onClick={() => open(n)} className="btn-secondary text-xs px-2.5 py-1.5 whitespace-nowrap">
                          View <ArrowRight size={12} />
                        </button>
                      )}
                      <button onClick={() => dismiss(n.id)} className="btn-ghost px-2 py-1.5"
                        style={{ color: 'var(--text-muted)' }} title="Dismiss" aria-label="Dismiss notification">
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}

          {hasMore && (
            <div className="flex justify-center px-4 py-3">
              <button onClick={loadMore} disabled={loadingMore} className="btn-secondary text-xs px-4 py-1.5">
                {loadingMore ? 'Loading…' : 'Load older notifications'}
              </button>
            </div>
          )}
        </div>
      )}

      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={clearAll} danger
        title="Clear all notifications?" message="Every notification will be removed. This cannot be undone."
        confirmLabel="Clear all" />
    </div>
  );
}
