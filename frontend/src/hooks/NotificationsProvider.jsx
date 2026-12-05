import { createContext, useContext } from 'react';
import { useNotifications } from './useNotifications';

// One notification state (and one socket) shared by the header popup and the Notifications page,
// so reading or dismissing in one place updates the badge and the other view straight away.
const NotificationsContext = createContext(null);

export function NotificationsProvider({ children }) {
  const value = useNotifications();
  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>;
}

export function useNotificationsContext() {
  const ctx = useContext(NotificationsContext);
  if (!ctx) throw new Error('useNotificationsContext must be used inside <NotificationsProvider>');
  return ctx;
}
