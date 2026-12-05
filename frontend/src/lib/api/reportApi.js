import api from '../axios';
import toast from 'react-hot-toast';
export const getDashboard    = ()       => api.get('/reports/dashboard');
export const getOccupancy    = (params) => api.get('/reports/occupancy', { params });
export const getRevenue      = (params) => api.get('/reports/revenue', { params });
export const getNightAudit   = (params) => api.get('/reports/night-audit', { params });
export const getGuestReport  = (params) => api.get('/reports/guests', { params });
export const getAuditLog     = (params) => api.get('/reports/audit-log', { params });
export const getGroupSummary = (orgIds) => api.get(`/reports/group-summary?org_ids=${orgIds.join(',')}`);

// Reports for external use. getExport returns the report as data (what the on-screen page shows);
// downloadExport saves the same report as a file.   type: immigration | reservations | guests | payments | outstanding
export const getExport = (type, params = {}) => api.get(`/reports/export/${type}`, { params: { ...params, format: 'json' } });

export const downloadExport = async (type, params = {}, format = 'pdf') => {
  try {
    const res = await api.get(`/reports/export/${type}`, { params: { ...params, format, download: 1 }, responseType: 'blob' });
    const name = /filename="?([^";]+)"?/i.exec(res.headers?.['content-disposition'] || '')?.[1] || `${type}.${format}`;
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  } catch (e) {
    let msg = 'Could not export the report';
    try { msg = JSON.parse(await e.response.data.text()).message || msg; } catch { /* keep default */ }
    toast.error(msg);
  }
};