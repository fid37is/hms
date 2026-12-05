import { useState } from 'react';
import { Info } from 'lucide-react';

// Small "i" icon that shows a hint on hover / focus / tap.
//   align: 'right' opens leftward (icon near the right edge), 'left' opens rightward
//   side:  'bottom' opens below the icon, 'top' opens above it
export default function InfoTip({ text, align = 'right', side = 'bottom' }) {
  const [open, setOpen] = useState(false);
  return (
    <span style={{ position: 'relative', display: 'inline-flex' }}
      onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button type="button" aria-label={text}
        onFocus={() => setOpen(true)} onBlur={() => setOpen(false)} onClick={() => setOpen(o => !o)}
        style={{ display: 'inline-flex', padding: 0, border: 0, background: 'none', cursor: 'help', color: 'var(--text-muted)' }}>
        <Info size={13} />
      </button>
      {open && (
        <span role="tooltip" style={{
          position: 'absolute', zIndex: 40, width: 220, maxWidth: '70vw',
          ...(align === 'left' ? { left: 0 } : { right: 0 }),
          ...(side === 'top' ? { bottom: 'calc(100% + 6px)' } : { top: 'calc(100% + 6px)' }),
          padding: '8px 10px', borderRadius: 8, fontSize: 12, lineHeight: 1.4, fontWeight: 400,
          textTransform: 'none', letterSpacing: 0, whiteSpace: 'normal',
          background: 'var(--bg-surface)', color: 'var(--text-base)', border: '1px solid var(--border-base)',
        }}>
          {text}
        </span>
      )}
    </span>
  );
}
