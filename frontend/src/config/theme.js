// src/config/theme.js
// ─────────────────────────────────────────────────────────────
// SINGLE SOURCE OF TRUTH for all visual tokens.
// Flame palette — warm, inviting, hospitality-first.
// "Your hotel, always on."
// ─────────────────────────────────────────────────────────────

export const lightTokens = {
  // Backgrounds — warm whites, not clinical
  '--bg-page':      '#FFFFFF',
  '--bg-surface':   '#FFFFFF',
  '--bg-subtle':    '#FEF6EC',
  '--bg-muted':     '#FDECD6',

  // Borders — warm sand
  '--border-soft':  '#F0E0C8',
  '--border-base':  '#E8CEAC',

  // Text — warm espresso tones
  '--text-base':    '#1C1208',
  '--text-sub':     '#6B4F35',
  '--text-muted':   '#B08060',
  '--text-on-brand':'#FFFFFF',

  // Brand — flame orange (hotel can override at runtime)
  '--brand':        '#EA6C0A',
  '--brand-hover':  '#C85A08',
  '--brand-subtle': '#FEF0E0',
  '--accent':       '#F5A623',

  // Sidebar — warm espresso wood, fixed brand element
  '--sidebar-bg':           '#1C1208',
  '--sidebar-border':       '#2C1E0F',
  '--sidebar-text':         'rgba(255,235,210,0.5)',
  '--sidebar-text-active':  '#FFEAD0',
  '--sidebar-item-active':  'rgba(234,108,10,0.18)',
  '--sidebar-item-hover':   'rgba(255,235,210,0.06)',

  // Status colours
  '--s-green-bg':   '#F0FDF4', '--s-green-text':  '#166534',
  '--s-yellow-bg':  '#FFFBEB', '--s-yellow-text': '#92400E',
  '--s-red-bg':     '#FFF5F0', '--s-red-text':    '#C2410C',
  '--s-blue-bg':    '#FFF7ED', '--s-blue-text':   '#9A3412',
  '--s-gray-bg':    '#FEF6EC', '--s-gray-text':   '#6B4F35',
  '--s-purple-bg':  '#FAF5FF', '--s-purple-text': '#6B21A8',

  // Elevation — warm shadows
  '--shadow-xs': '0 1px 2px rgba(60,20,0,0.05)',
  '--shadow-sm': '0 1px 3px rgba(60,20,0,0.08), 0 1px 2px rgba(60,20,0,0.05)',
  '--shadow-md': '0 4px 8px rgba(60,20,0,0.08), 0 2px 4px rgba(60,20,0,0.05)',
};

export const darkTokens = {
  // Neutral near-black built from the sidebar colour.
  // Page = sidebar; each step up (surface > subtle > muted) is a small lift of the same hue.
  '--bg-page':      '#0B0A09',
  '--bg-surface':   '#141210',
  '--bg-subtle':    '#1B1815',
  '--bg-muted':     '#242019',

  '--border-soft':  '#23201C',
  '--border-base':  '#332E28',

  '--text-base':    '#F4EEE8',
  '--text-sub':     '#B5AA9E',
  '--text-muted':   '#7C736A',
  '--text-on-brand':'#FFFFFF',

  '--brand':        '#F97316',
  '--brand-hover':  '#EA6C0A',
  '--brand-subtle': 'rgba(249,115,22,0.14)',
  '--accent':       '#F5A623',

  '--sidebar-bg':           '#0B0A09',
  '--sidebar-border':       '#1E1B18',
  '--sidebar-text':         'rgba(244,238,232,0.45)',
  '--sidebar-text-active':  '#FFEAD0',
  '--sidebar-item-active':  'rgba(249,115,22,0.18)',
  '--sidebar-item-hover':   'rgba(244,238,232,0.05)',

  '--s-green-bg':   'rgba(34,197,94,0.14)',   '--s-green-text':  '#4ADE80',
  '--s-yellow-bg':  'rgba(234,179,8,0.14)',   '--s-yellow-text': '#FCD34D',
  '--s-red-bg':     'rgba(239,68,68,0.14)',   '--s-red-text':    '#FB923C',
  '--s-blue-bg':    'rgba(249,115,22,0.13)',  '--s-blue-text':   '#FDBA74',
  '--s-gray-bg':    'rgba(168,162,158,0.14)', '--s-gray-text':   '#A8A29E',
  '--s-purple-bg':  'rgba(168,85,247,0.15)',  '--s-purple-text': '#C084FC',

  '--shadow-xs': '0 1px 2px rgba(0,0,0,0.4)',
  '--shadow-sm': '0 1px 3px rgba(0,0,0,0.5), 0 1px 2px rgba(0,0,0,0.4)',
  '--shadow-md': '0 4px 8px rgba(0,0,0,0.6), 0 2px 4px rgba(0,0,0,0.5)',
};

// ─── Runtime helpers ──────────────────────────────────────

/** Writes all tokens as CSS custom properties on <html> */
export const applyTokens = (tokens) => {
  const root = document.documentElement;
  Object.entries(tokens).forEach(([k, v]) => root.style.setProperty(k, v));
};

/**
 * Call once on app boot after fetching /api/v1/config.
 * primary / accent are plain hex strings.
 */
export const applyBrandColors = ({ primary, primaryHover, accent } = {}) => {
  const root = document.documentElement;
  if (primary)      root.style.setProperty('--brand', primary);
  if (primaryHover) root.style.setProperty('--brand-hover', primaryHover);
  else if (primary) root.style.setProperty('--brand-hover', primary);
  if (accent)       root.style.setProperty('--accent', accent);
};