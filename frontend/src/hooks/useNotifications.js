// src/hooks/useNotifications.js
//
// Single source of truth for all notification state.
// Listens on the shared socket (or creates one) for real-time pushes,
// and also loads historical notifications from REST on mount.

import { useState, useEffect, useRef, useCallback } from 'react';
import { io }               from 'socket.io-client';
import { useAuthStore }     from '../store/authStore';
import * as notifApi        from '../lib/api/notificationApi';

const FIRST_PAGE = 40;
const NEXT_PAGE  = 30;

const SOCKET_URL = import.meta.env.VITE_API_URL?.replace('/api/v1', '') || 'http://localhost:3000';

export function useNotifications() {
  const { token } = useAuthStore();
  const [notifications, setNotifications] = useState([]);
  const [loading,       setLoading]       = useState(true);
  const [hasMore,       setHasMore]       = useState(false);
  const [loadingMore,   setLoadingMore]   = useState(false);
  const socketRef = useRef(null);

  // ── Load from REST on mount ──────────────────────────────────────────────
  const loadNotifications = useCallback(async () => {
    try {
      const res  = await notifApi.getNotifications({ limit: FIRST_PAGE });
      const rows = res.data.data || [];
      setNotifications(rows);
      setHasMore(rows.length >= FIRST_PAGE);
    } catch (_) {}
    finally { setLoading(false); }
  }, []);

  useEffect(() => { loadNotifications(); }, [loadNotifications]);

  // ── Socket — listen for real-time pushes ────────────────────────────────
  useEffect(() => {
    if (!token) return;

    const s = io(SOCKET_URL, {
      auth:       { token },
      transports: ['websocket'],
      reconnectionDelay: 1000,
    });

    s.on('notification', ({ notification }) => {
      setNotifications(prev => {
        // Deduplicate
        if (prev.some(n => n.id === notification.id)) return prev;
        return [notification, ...prev];
      });
    });

    socketRef.current = s;
    return () => { s.disconnect(); socketRef.current = null; };
  }, [token]);

  // Older notifications, for the Notifications page
  const loadMore = useCallback(async () => {
    const oldest = notifications[notifications.length - 1]?.created_at;
    if (!oldest || loadingMore) return;
    setLoadingMore(true);
    try {
      const res  = await notifApi.getNotifications({ limit: NEXT_PAGE, before: oldest });
      const rows = res.data.data || [];
      setNotifications(prev => [...prev, ...rows.filter(r => !prev.some(n => n.id === r.id))]);
      setHasMore(rows.length >= NEXT_PAGE);
    } catch (_) {}
    finally { setLoadingMore(false); }
  }, [notifications, loadingMore]);

  // ── Actions ──────────────────────────────────────────────────────────────
  const markRead = useCallback(async (id) => {
    setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
    try { await notifApi.markRead(id); } catch (_) {}
  }, []);

  const markAllRead = useCallback(async () => {
    setNotifications(prev => prev.map(n => ({ ...n, read: true })));
    try { await notifApi.markAllRead(); } catch (_) {}
  }, []);

  const dismiss = useCallback(async (id) => {
    let removed = null;
    setNotifications(prev => { removed = prev.find(n => n.id === id) || null; return prev.filter(n => n.id !== id); });
    try { await notifApi.remove(id); }
    catch (_) { if (removed) setNotifications(prev => [removed, ...prev]); }
  }, []);

  const clearAll = useCallback(async () => {
    let before = [];
    setNotifications(prev => { before = prev; return []; });
    try { await notifApi.clearAll(); }
    catch (_) { setNotifications(before); }   // server refused: put them back instead of lying
  }, []);

  const unreadCount = notifications.filter(n => !n.read).length;

  return { notifications, loading, hasMore, loadingMore, loadMore, unreadCount, markRead, markAllRead, dismiss, clearAll };
}