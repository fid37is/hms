import { useEffect, useRef, useState } from 'react';
import { X, Printer, Download, ExternalLink } from 'lucide-react';
import { registerPdfViewer, closePdf } from '../../utils/pdfViewer';

// Mounted once (App.jsx). Shows any PDF inside the app so it can be checked before printing or downloading.
export default function PdfViewer() {
  const [doc, setDoc] = useState(null);       // { title, filename, loading, url }
  const frame = useRef(null);

  useEffect(() => registerPdfViewer(setDoc), []);

  // free the PDF from memory when it is replaced or closed
  useEffect(() => {
    const url = doc?.url;
    return () => { if (url) URL.revokeObjectURL(url); };
  }, [doc?.url]);

  useEffect(() => {
    if (!doc) return undefined;
    const onKey = (e) => e.key === 'Escape' && closePdf();
    window.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [doc]);

  if (!doc) return null;

  const print = () => {
    const w = frame.current?.contentWindow;
    if (w) { w.focus(); w.print(); } else window.open(doc.url, '_blank');
  };
  const download = () => {
    const a = document.createElement('a');
    a.href = doc.url; a.download = doc.filename || 'document.pdf';
    document.body.appendChild(a); a.click(); a.remove();
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center sm:p-4">
      <div className="absolute inset-0 backdrop-blur-sm" style={{ backgroundColor: 'rgba(0,0,0,0.6)' }} onClick={closePdf} />
      <div className="relative w-full h-full sm:max-w-5xl sm:h-[94vh] flex flex-col sm:rounded-2xl shadow-2xl overflow-hidden"
        style={{ backgroundColor: 'var(--bg-surface)', border: '1px solid var(--border-soft)' }}>

        <div className="flex items-center gap-2 px-4 py-3 flex-shrink-0" style={{ borderBottom: '1px solid var(--border-soft)' }}>
          <h2 className="text-sm font-semibold flex-1 truncate" style={{ color: 'var(--text-base)' }}>{doc.title}</h2>
          <button onClick={print} disabled={!doc.url} className="btn-primary text-xs px-3 py-1.5"><Printer size={13} /> Print</button>
          <button onClick={download} disabled={!doc.url} className="btn-secondary text-xs px-3 py-1.5"><Download size={13} /> Download</button>
          <button onClick={() => window.open(doc.url, '_blank')} disabled={!doc.url}
            className="btn-ghost px-2 py-1.5 hidden sm:inline-flex" title="Open in a new tab"><ExternalLink size={14} /></button>
          <button onClick={closePdf} className="btn-ghost px-2 py-1.5" title="Close"><X size={16} /></button>
        </div>

        <div className="flex-1 min-h-0" style={{ backgroundColor: 'var(--bg-subtle)' }}>
          {doc.loading ? (
            <div className="h-full flex flex-col items-center justify-center gap-3">
              <div className="w-8 h-8 rounded-full border-2 animate-spin"
                style={{ borderColor: 'var(--border-soft)', borderTopColor: 'var(--brand)' }} />
              <p className="text-xs" style={{ color: 'var(--text-muted)' }}>Preparing PDF…</p>
            </div>
          ) : (
            <iframe ref={frame} src={doc.url} title={doc.title} className="w-full h-full" style={{ border: 0, backgroundColor: '#fff' }} />
          )}
        </div>
      </div>
    </div>
  );
}