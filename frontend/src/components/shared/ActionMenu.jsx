// src/components/shared/ActionMenu.jsx
//
// One dropdown for secondary actions, so a row of buttons never has to wrap or stack its labels.
// The menu is rendered in a portal (positioned from the trigger) so panels and tables with
// overflow:hidden/auto never clip it, and it flips upward near the bottom of the screen.
//
//   <ActionMenu label="More" items={[{ label: 'Extend Stay', icon: CalendarPlus, onClick }, …]} />
//   <ActionMenu iconOnly items={…} />            // compact "⋯" trigger for table rows
//
// items: { label, icon?, onClick, danger?, disabled?, hidden?, divider? }

import { useState, useRef, useEffect, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, MoreHorizontal } from 'lucide-react';

const ITEM_H = 36;

export default function ActionMenu({
  items = [], label = 'More', iconOnly = false, variant = 'secondary',
  className = '', style, disabled = false, align = 'right', title,
}) {
  const [open, setOpen] = useState(false);
  const [pos,  setPos]  = useState({ top: 0, left: 0, up: false });
  const btnRef  = useRef(null);
  const menuRef = useRef(null);

  const visible = items.filter(i => i && !i.hidden);

  const place = () => {
    const el = btnRef.current;
    if (!el) return;
    const r      = el.getBoundingClientRect();
    const width  = Math.max(menuRef.current?.offsetWidth || 190, 190);
    const height = menuRef.current?.offsetHeight || visible.length * ITEM_H + 8;
    const up     = window.innerHeight - r.bottom < height + 12 && r.top > height + 12;
    const left   = align === 'left'
      ? Math.min(r.left, window.innerWidth - width - 8)
      : Math.max(8, Math.min(r.right - width, window.innerWidth - width - 8));
    setPos({ top: up ? r.top - height - 4 : r.bottom + 4, left, up });
  };

  useLayoutEffect(() => { if (open) place(); }, [open, visible.length]);   // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!open) return;
    const close = (e) => {
      if (menuRef.current?.contains(e.target) || btnRef.current?.contains(e.target)) return;
      setOpen(false);
    };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    const away = () => setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    window.addEventListener('resize', away);
    window.addEventListener('scroll', away, true);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('resize', away);
      window.removeEventListener('scroll', away, true);
    };
  }, [open]);

  if (!visible.length) return null;

  const triggerClass = iconOnly
    ? 'btn-ghost px-2 py-1'
    : variant === 'badge'                     // a status badge that opens the menu
      ? 'badge text-xs whitespace-nowrap flex-shrink-0'
    : variant === 'card'                      // the small buttons on room / stat cards
      ? 'card-action-btn'
      : `${variant === 'ghost' ? 'btn-ghost' : 'btn-secondary'} text-sm whitespace-nowrap`;

  return (
    <>
      <button
        ref={btnRef} type="button" disabled={disabled}
        aria-haspopup="menu" aria-expanded={open}
        aria-label={iconOnly ? (title || 'More actions') : undefined}
        title={title}
        className={`${triggerClass} ${className}`}
        style={iconOnly ? { minHeight: 0, color: 'var(--text-muted)', ...style } : (variant === 'badge' ? { border: 'none', cursor: 'pointer', ...style } : style)}
        onClick={e => { e.stopPropagation(); setOpen(o => !o); }}>
        {iconOnly ? <MoreHorizontal size={16} /> : <>{label} <ChevronDown size={variant === 'badge' || variant === 'card' ? 11 : 14} /></>}
      </button>

      {open && createPortal(
        <div
          ref={menuRef} role="menu"
          // portal children still bubble through React: keep row / card click handlers out of it
          onClick={e => e.stopPropagation()}
          className="card"
          style={{
            position: 'fixed', top: pos.top, left: pos.left, minWidth: 190, maxWidth: 280,
            zIndex: 1000, padding: 4, boxShadow: 'var(--shadow-md)',
          }}>
          {visible.map((it, i) => {
            const Icon = it.icon;
            return (
              <div key={`${it.label}-${i}`}>
                {it.divider && i > 0 && <div style={{ height: 1, margin: '4px 0', backgroundColor: 'var(--border-soft)' }} />}
                <button
                  type="button" role="menuitem" disabled={it.disabled}
                  onClick={() => { setOpen(false); it.onClick?.(); }}
                  className="w-full text-left px-3 text-sm rounded-md flex items-center gap-2"
                  style={{
                    height: ITEM_H, whiteSpace: 'nowrap',
                    color: it.danger ? 'var(--s-red-text)' : 'var(--text-base)',
                    opacity: it.disabled ? 0.45 : 1,
                    cursor: it.disabled ? 'not-allowed' : 'pointer',
                  }}
                  onMouseEnter={e => { if (!it.disabled) e.currentTarget.style.backgroundColor = it.danger ? 'var(--s-red-bg)' : 'var(--bg-subtle)'; }}
                  onMouseLeave={e => { e.currentTarget.style.backgroundColor = 'transparent'; }}>
                  {Icon && <Icon size={14} style={{ flexShrink: 0 }} />}
                  <span>{it.label}</span>
                </button>
              </div>
            );
          })}
        </div>,
        document.body,
      )}
    </>
  );
}
