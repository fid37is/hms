import { Link } from 'react-router-dom';
import { EXPORT_META, EXPORT_ORDER } from '../exportMeta';

// The report list. Click a report to open it: filters, the table, and export options are on its page.
export default function Exports() {
  return (
    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
      {EXPORT_ORDER.map(type => {
        const m = EXPORT_META[type];
        const Icon = m.icon;
        return (
          <Link key={type} to={`/reports/exports/${type}`}
            className="rounded-xl p-5 flex items-start gap-3 transition-colors hover:brightness-110"
            style={{ border: '1px solid var(--border-soft)', backgroundColor: 'var(--bg-surface)' }}>
            <div className="w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0"
              style={{ backgroundColor: 'var(--brand-subtle)', color: 'var(--brand)' }}>
              <Icon size={18} />
            </div>
            <div className="flex-1 min-w-0 space-y-1">
              <p className="text-sm font-semibold" style={{ color: 'var(--text-base)' }}>{m.title}</p>
              <span className="text-[10px] uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>{m.tag}</span>
              <p className="text-xs pt-1" style={{ color: 'var(--text-muted)' }}>{m.text}</p>
            </div>
          </Link>
        );
      })}
    </div>
  );
}