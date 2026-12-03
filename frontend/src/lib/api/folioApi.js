import api from '../axios';
import toast from 'react-hot-toast';
export const getFolioByReservation = (resId) => api.get(`/folio/reservation/${resId}`);
export const getFolioById          = (id)    => api.get(`/folio/${id}`);
export const getFolioSummary       = (id)    => api.get(`/folio/${id}/summary`);
export const addCharge             = (id, d) => api.post(`/folio/${id}/charges`, d);
export const voidCharge            = (id, itemId, d) => api.patch(`/folio/${id}/charges/${itemId}/void`, d);
export const addPayment            = (id, d) => api.post(`/folio/${id}/payments`, d);
export const refundPayment         = (id, payId, d) => api.patch(`/folio/${id}/payments/${payId}/refund`, d);
export const openShift             = (d)    => api.post('/folio/shift/open', d);
export const closeShift            = (d)    => api.post('/folio/shift/close', d);
export const getOpenFolios      = (params) => api.get('/folio/open', { params });
// Opens the invoice PDF in a new tab so it can be printed or saved and sent on.
// Works for settled and unsettled bills. Pass { folioId }, { reservationId } or { guestId }.
//   • a stay on a group bill prints the whole group's invoice; pass scope: 'room' for just that room
//   • { guestId } prints one invoice for everything billed to that guest
export const printInvoice = async ({ folioId, reservationId, guestId, scope }) => {
  const url = guestId     ? `/folio/guest/${guestId}/invoice`
            : folioId     ? `/folio/${folioId}/invoice`
            :               `/folio/reservation/${reservationId}/invoice`;
  const win = window.open('', '_blank'); // open synchronously so the popup isn't blocked
  try {
    const res = await api.get(url, { responseType: 'blob', params: scope ? { scope } : undefined });
    const blobUrl = URL.createObjectURL(new Blob([res.data], { type: 'application/pdf' }));
    if (win) win.location.href = blobUrl;
    else { const a = document.createElement('a'); a.href = blobUrl; a.download = 'invoice.pdf'; a.click(); }
    setTimeout(() => URL.revokeObjectURL(blobUrl), 120000);
  } catch (e) {
    if (win) win.close();
    let msg = 'Could not generate invoice';
    try { msg = JSON.parse(await e.response.data.text()).message || msg; } catch { /* keep default */ }
    toast.error(msg);
  }
};
