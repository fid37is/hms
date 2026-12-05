// Shared in-app PDF viewer: any code (not just React components) can call showPdf(...) and the
// <PdfViewer /> host mounted once in App.jsx shows it in a window with Print / Download.
import toast from 'react-hot-toast';

let setter = null;
let seq = 0;

export const registerPdfViewer = (fn) => { setter = fn; return () => { if (setter === fn) setter = null; }; };
export const closePdf = () => { seq += 1; setter?.(null); };

// fetchPdf: () => axios response fetched with responseType: 'blob'
export const showPdf = async ({ title, filename = 'document.pdf', fetchPdf, errorText = 'Could not generate the PDF' }) => {
  const mine = ++seq;
  setter?.({ title, filename, loading: true, url: null });
  try {
    const res = await fetchPdf();
    const url = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
    if (mine !== seq) { URL.revokeObjectURL(url); return; }           // closed (or replaced) while loading
    const fromHeader = /filename="?([^";]+)"?/i.exec(res.headers?.['content-disposition'] || '')?.[1];
    setter?.({ title, filename: fromHeader || filename, loading: false, url });
  } catch (e) {
    if (mine === seq) setter?.(null);
    let msg = errorText;
    try { msg = JSON.parse(await e.response.data.text()).message || msg; } catch { /* keep default */ }
    toast.error(msg);
  }
};