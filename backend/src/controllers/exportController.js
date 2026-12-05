// src/controllers/exportController.js
import * as exportService from '../services/exportService.js';
import { sendSuccess } from '../utils/response.js';

// GET /api/v1/reports/export/:type?date_from=&date_to=&status=&format=json|pdf|csv
//   json → the report as data (what the on-screen page shows) · pdf / csv → a file download
export const exportPdf = async (req, res, next) => {
  try {
    const format = ['json', 'csv'].includes(req.query.format) ? req.query.format : 'pdf';
    const out = await exportService.buildExport(req.orgId, req.params.type, req.query, format);

    if (out.kind === 'json') return sendSuccess(res, out.data, 'Report retrieved.');

    if (out.kind === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
      return res.send('\uFEFF' + out.csv);   // BOM so Excel reads accents correctly
    }

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${out.filename}"`);
    out.doc.pipe(res);
    out.doc.end();
  } catch (err) { next(err); }
};