import api from '../axios';
import { showPdf } from '../../utils/pdfViewer';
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
// Shows the invoice PDF inside the app (with Print / Download), for settled and unsettled bills.
// Pass { folioId }, { reservationId } or { guestId }.
//   • a stay on a group bill shows the whole group's invoice; pass scope: 'room' for just that room
//   • { guestId } shows one invoice for everything billed to that guest
export const printInvoice = ({ folioId, reservationId, guestId, scope }) => {
  const url = guestId     ? `/folio/guest/${guestId}/invoice`
            : folioId     ? `/folio/${folioId}/invoice`
            :               `/folio/reservation/${reservationId}/invoice`;
  return showPdf({
    title: 'Invoice', filename: 'invoice.pdf', errorText: 'Could not generate invoice',
    fetchPdf: () => api.get(url, { responseType: 'blob', params: scope ? { scope } : undefined }),
  });
};