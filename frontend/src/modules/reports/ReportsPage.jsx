import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import OccupancyReport from './components/OccupancyReport';
import RevenueReport   from './components/RevenueReport';
import NightAudit      from './components/NightAudit';
import AuditLog        from './components/AuditLog';
import Exports         from './components/Exports';

const TABS = [
  { key: 'occupancy',   label: 'Occupancy'   },
  { key: 'revenue',     label: 'Revenue'     },
  { key: 'night-audit', label: 'Night Audit' },
  { key: 'exports',     label: 'Exports'     },
  { key: 'audit-log',   label: 'Audit Log'   },
];
const KEYS = TABS.map(t => t.key);
const STORAGE_KEY = 'hms.reports.tab';

const remembered = () => { try { return sessionStorage.getItem(STORAGE_KEY); } catch { return null; } };

// The active tab lives in the URL (?tab=exports), so opening a report and coming back —
// with the arrow or the browser's back button — lands on the same tab. With no tab in the
// URL (e.g. the sidebar link) the last tab the user chose is used.
export default function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const fromUrl = params.get('tab');
  const tab = KEYS.includes(fromUrl) ? fromUrl : KEYS.includes(remembered()) ? remembered() : 'occupancy';

  useEffect(() => {
    try { sessionStorage.setItem(STORAGE_KEY, tab); } catch { /* storage unavailable */ }
  }, [tab]);

  // replace: switching tabs should not add a history entry per click
  const selectTab = (key) => setParams({ tab: key }, { replace: true });

  return (
    <div className="space-y-4">
      <div className="overflow-x-auto pb-1">
        <div className="flex gap-1 p-1 rounded-lg w-max" style={{ backgroundColor: 'var(--bg-subtle)' }}>
          {TABS.map(t => (
            <button key={t.key} onClick={() => selectTab(t.key)}
              className="px-4 py-1.5 text-xs font-medium rounded-md transition-all whitespace-nowrap"
              style={{
                backgroundColor: tab === t.key ? 'var(--bg-surface)' : 'transparent',
                color:           tab === t.key ? 'var(--text-base)'  : 'var(--text-muted)',
                boxShadow:       tab === t.key ? 'var(--shadow-xs)'  : 'none',
              }}>
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'occupancy'   && <OccupancyReport />}
      {tab === 'revenue'     && <RevenueReport />}
      {tab === 'night-audit' && <NightAudit />}
      {tab === 'exports'     && <Exports />}
      {tab === 'audit-log'   && <AuditLog />}
    </div>
  );
}
