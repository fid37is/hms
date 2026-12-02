// src/hooks/usePanelLayout.js
//
// Shared hook used by every module page that has a SlidePanel.
// Tracks mobile/desktop. The panel overlays the page, so contentStyle no longer
// reserves space for it.
//
// Usage:
//   const { contentStyle } = usePanelLayout(panelOpen);
//   <div style={contentStyle}>...</div>

import { useState, useEffect } from 'react';

export function usePanelLayout(open) {
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768);

  useEffect(() => {
    const h = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', h);
    return () => window.removeEventListener('resize', h);
  }, []);

  const contentStyle = {
    flex:       1,
    minWidth:   0,
    // The panel is position:fixed and slides OVER the page, so content is never
    // pushed or reflowed when it opens.
  };

  return { isMobile, contentStyle };
}