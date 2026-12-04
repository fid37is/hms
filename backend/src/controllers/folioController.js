// src/controllers/folioController.js

import * as folioService from '../services/folioService.js';
import { sendSuccess, sendCreated } from '../utils/response.js';
import { getConfig } from '../services/configService.js';
import { generateFolioReceipt, generateFolioInvoice, generateGroupInvoice } from '../utils/generatePDF.js';

export const getFolioByReservation = async (req, res, next) => {
  try {
    const data = await folioService.getFolioByReservation(req.orgId, req.params.reservationId);
    return sendSuccess(res, data, 'Folio retrieved.');
  } catch (err) { next(err); }
};

export const getFolioById = async (req, res, next) => {
  try {
    const data = await folioService.getFolioById(req.orgId, req.params.id);
    return sendSuccess(res, data, 'Folio retrieved.');
  } catch (err) { next(err); }
};

export const getFolioSummary = async (req, res, next) => {
  try {
    const data = await folioService.getFolioSummary(req.orgId, req.params.id);
    return sendSuccess(res, data, 'Folio summary retrieved.');
  } catch (err) { next(err); }
};

export const addCharge = async (req, res, next) => {
  try {
    const data = await folioService.addCharge(req.orgId, req.params.id, req.body, req.user.sub);
    return sendCreated(res, data, 'Charge added.');
  } catch (err) { next(err); }
};

export const voidCharge = async (req, res, next) => {
  try {
    const data = await folioService.voidCharge(req.orgId, req.params.id, req.params.itemId, req.body.reason, req.user.sub);
    return sendSuccess(res, data, 'Charge voided.');
  } catch (err) { next(err); }
};

export const addPayment = async (req, res, next) => {
  try {
    const data = await folioService.addPayment(req.orgId, req.params.id, req.body, req.user.sub);
    return sendCreated(res, data, 'Payment recorded.');
  } catch (err) { next(err); }
};

export const refundPayment = async (req, res, next) => {
  try {
    const data = await folioService.refundPayment(req.orgId, req.params.id, req.params.paymentId, req.body.reason);
    return sendSuccess(res, data, 'Payment refunded.');
  } catch (err) { next(err); }
};

export const openShift = async (req, res, next) => {
  try {
    const data = await folioService.openShift(req.orgId, req.user.sub, req.body.opening_balance || 0);
    return sendCreated(res, data, 'Shift opened.');
  } catch (err) { next(err); }
};

export const closeShift = async (req, res, next) => {
  try {
    const data = await folioService.closeShift(req.orgId, req.user.sub, req.body.closing_balance, req.body.notes);
    return sendSuccess(res, data, 'Shift closed.');
  } catch (err) { next(err); }
};

export const getOpenFolios = async (req, res, next) => {
  try {
    const page  = parseInt(req.query.page)  || 1;
    const limit = parseInt(req.query.limit) || 25;
    const { view, from, to, search } = req.query;
    const data = await folioService.getOpenFolios(req.orgId, page, limit, { view, from, to, search });
    res.json({ success: true, data });
  } catch (err) { next(err); }
};

export const downloadReceipt = async (req, res, next) => {
  try {
    const [folio, config] = await Promise.all([
      folioService.getFolioById(req.orgId, req.params.id),
      getConfig(req.orgId),
    ]);

    const doc = generateFolioReceipt(folio, config);
    const filename = `receipt-${folio.folio_no || req.params.id}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    doc.pipe(res);
    doc.end();
  } catch (err) { next(err); }
};

// Streams the invoice PDF (paid or unpaid). ?download=1 forces a download; default opens inline so it can be printed.
// A stay on a group bill gets the whole group's invoice (?scope=room for just that room); a guest gets one
// invoice for everything billed to them.
const sendInvoice = async (req, res, bundle) => {
  const config   = await getConfig(req.orgId);
  const combined = bundle.folios.length > 1;
  const doc  = combined ? generateGroupInvoice(bundle, config) : generateFolioInvoice(bundle.folios[0], config);
  const slug = String(bundle.payer?.full_name || 'group').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const filename = combined
    ? `invoice-${slug || 'group'}.pdf`
    : `invoice-${bundle.folios[0].folio_no || bundle.folios[0].id}.pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `${req.query.download ? 'attachment' : 'inline'}; filename="${filename}"`);
  doc.pipe(res);
  doc.end();
};

const invoiceScope = (req) => (req.query.scope === 'room' ? 'room' : 'auto');

export const downloadInvoice = async (req, res, next) => {
  try {
    const bundle = await folioService.getInvoiceBundle(req.orgId, { folioId: req.params.id, scope: invoiceScope(req) });
    await sendInvoice(req, res, bundle);
  } catch (err) { next(err); }
};

export const downloadInvoiceByReservation = async (req, res, next) => {
  try {
    const bundle = await folioService.getInvoiceBundle(req.orgId, { reservationId: req.params.reservationId, scope: invoiceScope(req) });
    await sendInvoice(req, res, bundle);
  } catch (err) { next(err); }
};

export const downloadInvoiceByGuest = async (req, res, next) => {
  try {
    const bundle = await folioService.getInvoiceBundle(req.orgId, { guestId: req.params.guestId });
    await sendInvoice(req, res, bundle);
  } catch (err) { next(err); }
};