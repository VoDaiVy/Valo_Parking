import { useCallback, useEffect, useRef, useState } from 'react';
import { useSocket } from './useSocket';
import { notificationFromSocket } from '../utils/notificationSocketPayload';

const EXPIRED_BOOKING_PAYMENT_CREDIT = 'BOOKING_PAYMENT_EXPIRED_WALLET_CREDIT';

export function useNotificationDetails(markAsRead, { walletCreditUserId } = {}) {
  const socket = useSocket();
  const [manualNotification, setManualNotification] = useState(null);
  const [walletCredits, setWalletCredits] = useState(null);
  const receivedCreditIds = useRef(new Set());
  const pendingCredits = walletCreditUserId && walletCredits?.userId === walletCreditUserId
    ? walletCredits.notifications
    : [];

  useEffect(() => {
    if (!socket || !walletCreditUserId) return undefined;
    const handleCredit = (notification) => {
      if (notification?.metadata?.eventType !== EXPIRED_BOOKING_PAYMENT_CREDIT || !notification._id) return;
      const id = String(notification._id);
      if (receivedCreditIds.current.has(id)) return;
      receivedCreditIds.current.add(id);
      setWalletCredits(current => ({
        userId: walletCreditUserId,
        notifications: [
          ...(current?.userId === walletCreditUserId ? current.notifications : []),
          notificationFromSocket(notification),
        ],
      }));
    };
    socket.on('notification:new', handleCredit);
    return () => socket.off('notification:new', handleCredit);
  }, [socket, walletCreditUserId]);

  const openNotification = useCallback((notification) => {
    setManualNotification(notification);
    if (!notification.isRead) markAsRead(notification.notificationId || notification._id);
  }, [markAsRead]);
  const closeNotification = useCallback(() => {
    if (manualNotification) setManualNotification(null);
    else setWalletCredits(current => current?.userId === walletCreditUserId
      ? { ...current, notifications: current.notifications.slice(1) }
      : current);
  }, [manualNotification, walletCreditUserId]);
  return { selectedNotification: manualNotification ?? pendingCredits[0] ?? null, openNotification, closeNotification };
}
