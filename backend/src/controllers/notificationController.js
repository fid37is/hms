// src/controllers/notificationController.js

import * as notifService from '../services/notificationService.js';
import { sendSuccess }   from '../utils/response.js';

export const getNotifications = async (req, res, next) => {
  try {
    const { unread_only, limit, before } = req.query;
    const data = await notifService.getNotifications(
      req.orgId,
      req.user.sub,
      { unreadOnly: unread_only === 'true', limit: Math.min(Number(limit || 30), 100), before: before || null }
    );
    return sendSuccess(res, data, 'Notifications retrieved.');
  } catch (err) { next(err); }
};

export const getUnreadCount = async (req, res, next) => {
  try {
    const count = await notifService.getUnreadCount(req.orgId, req.user.sub);
    return sendSuccess(res, { count }, 'Unread count retrieved.');
  } catch (err) { next(err); }
};

export const markRead = async (req, res, next) => {
  try {
    const data = await notifService.markRead(req.orgId, req.user.sub, req.params.id);
    return sendSuccess(res, data, 'Notification marked as read.');
  } catch (err) { next(err); }
};

export const remove = async (req, res, next) => {
  try {
    await notifService.deleteNotification(req.orgId, req.user.sub, req.params.id);
    return sendSuccess(res, null, 'Notification deleted.');
  } catch (err) { next(err); }
};

export const clearAll = async (req, res, next) => {
  try {
    await notifService.clearAll(req.orgId, req.user.sub);
    return sendSuccess(res, null, 'Notifications cleared.');
  } catch (err) { next(err); }
};

export const markAllRead = async (req, res, next) => {
  try {
    await notifService.markAllRead(req.orgId, req.user.sub);
    return sendSuccess(res, null, 'All notifications marked as read.');
  } catch (err) { next(err); }
};