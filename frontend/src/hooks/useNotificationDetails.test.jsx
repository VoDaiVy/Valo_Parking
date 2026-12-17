import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MemoryRouter, useLocation } from 'react-router-dom';
import NotificationDetailModal from '../components/notifications/NotificationDetailModal';
import { useNotifications } from './useNotifications';
import { useNotificationDetails } from './useNotificationDetails';

const { socket } = vi.hoisted(() => {
  const listeners = new Map();
  return {
    socket: {
      on(event, handler) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(handler);
      },
      off(event, handler) { listeners.get(event)?.delete(handler); },
      emit(event, data) { listeners.get(event)?.forEach(handler => handler(data)); },
    },
  };
});
vi.mock('./useSocket', () => ({ useSocket: () => socket }));

const expiredNotice = {
  _id: 'wallet-credit-1',
  title: 'Booking payment expired',
  content: '34,000 VND was credited to your VALO wallet.',
  type: 'WALLET',
  priority: 'INFO',
  metadata: { eventType: 'BOOKING_PAYMENT_EXPIRED_WALLET_CREDIT', deepLink: '/customer/wallet' },
};

function BellAndInbox({ walletCreditUserId = 'customer-1' }) {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const { notifications, unreadCount, markAsRead } = useNotifications({ autoFetch: false, contextRole: 'customer' });
  const { selectedNotification, closeNotification } = useNotificationDetails(markAsRead, { walletCreditUserId });
  return (
    <>
      <output>{location.pathname}</output>
      <button onClick={() => setOpen(true)}>Notifications ({unreadCount})</button>
      <NotificationDetailModal notification={selectedNotification} onClose={closeNotification} />
      {open && (
        <ul aria-label="Notifications">
          {notifications.map(item => <li key={item.notificationId}>{item.title} · {item.isRead ? 'Read' : 'Unread'}</li>)}
        </ul>
      )}
    </>
  );
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('automatically opens the detail dialog, keeps it open, and leaves the inbox notice unread', () => {
  render(<MemoryRouter><BellAndInbox /></MemoryRouter>);
  act(() => socket.emit('notification:new', expiredNotice));
  expect(within(screen.getByRole('dialog')).getByText(expiredNotice.content)).toBeTruthy();
  act(() => vi.advanceTimersByTime(5000));
  expect(screen.getByRole('dialog')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close notification details' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Notifications (1)' }));
  expect(within(screen.getByRole('list', { name: 'Notifications' })).getByText('Booking payment expired · Unread')).toBeTruthy();
});

it('filters unrelated events, opens each wallet credit once, and links to the VALO wallet', () => {
  render(<MemoryRouter><BellAndInbox /></MemoryRouter>);
  act(() => socket.emit('notification:new', { ...expiredNotice, _id: 'other', metadata: { eventType: 'TOPUP_SUCCESS' } }));
  expect(screen.queryByRole('dialog')).toBeNull();
  act(() => socket.emit('notification:new', expiredNotice));
  fireEvent.click(screen.getByRole('button', { name: 'View details' }));
  expect(screen.getByText('/customer/wallet')).toBeTruthy();
  act(() => socket.emit('notification:new', expiredNotice));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('keeps each new wallet credit in order if another one arrives while the dialog is open', () => {
  render(<MemoryRouter><BellAndInbox /></MemoryRouter>);
  act(() => {
    socket.emit('notification:new', expiredNotice);
    socket.emit('notification:new', { ...expiredNotice, _id: 'wallet-credit-2', content: '10,000 VND was credited.' });
  });
  expect(within(screen.getByRole('dialog')).getByText(expiredNotice.content)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Close notification details' }));
  expect(within(screen.getByRole('dialog')).getByText('10,000 VND was credited.')).toBeTruthy();
});
