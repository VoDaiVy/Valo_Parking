import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ViolationNotifyModal from './ViolationNotifyModal';

const mocks = vi.hoisted(() => ({ getRecipient: vi.fn(), notify: vi.fn() }));
vi.mock('../../../services/aiSurveillanceService', () => ({
  getViolationRecipient: mocks.getRecipient,
  notifyViolationUser: mocks.notify,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ i18n: { language: 'en' } }) }));

const recipient = {
  logId: 'log-1', recipient: { id: 'user-1', name: 'Nguyen Van An', email: 'an@example.test', phone: '0901234567' },
  vehicle: { plate: '43B20408', actualSlot: 'A5', expectedSlot: 'A1', floorName: 'Floor 1' },
  content: 'Vehicle 43B-204.08 is parked in A5. Please return to A1.',
  channels: { app: { available: true }, email: { available: true }, telegram: { available: false, reason: 'Telegram not linked' } },
  delivery: null,
};
const completed = {
  id: 'delivery-1', notifiedAt: '2026-12-10T08:00:00Z',
  channels: { app: { status: 'sent' }, email: { status: 'sent' }, telegram: { status: 'skipped', reason: 'Telegram not linked' } },
};
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

beforeEach(() => {
  mocks.getRecipient.mockReset().mockResolvedValue({ success: true, data: structuredClone(recipient) });
  mocks.notify.mockReset().mockResolvedValue({ success: true, data: structuredClone(completed) });
});
afterEach(() => { cleanup(); document.body.style.overflow = ''; });

async function open(props = {}) {
  const onClose = vi.fn();
  const onNotified = vi.fn();
  const view = render(<ViolationNotifyModal logId="log-1" onClose={onClose} onNotified={onNotified} {...props} />);
  await screen.findByText('Nguyen Van An');
  return { ...view, onClose, onNotified };
}

it('shows walk-in session details and unavailable channels without an account lookup error', async () => {
  mocks.getRecipient.mockResolvedValue({ success: true, data: {
    ...structuredClone(recipient),
    recipient: { id: null, kind: 'WALK_IN', name: null, email: '', phone: '0912345678' },
    vehicle: { ...recipient.vehicle, checkInTime: '2026-12-10T04:00:00Z' },
    channels: {
      app: { available: false, reason: 'No app account' },
      email: { available: false, reason: 'No session email' },
      telegram: { available: false, reason: 'No linked account' },
    },
  } });
  const onClose = vi.fn();
  render(<ViolationNotifyModal logId="guest-log" onClose={onClose} />);
  await screen.findByText('Walk-in guest');
  expect(screen.getByText('0912345678')).toBeTruthy();
  expect(screen.getByText('43B-204.08')).toBeTruthy();
  expect(screen.getByText('A1')).toBeTruthy();
  expect(screen.getByText('A5')).toBeTruthy();
  expect(screen.getByText('Checked in')).toBeTruthy();
  expect(screen.getByText(/This guest has no account/)).toBeTruthy();
  expect(screen.getAllByRole('button')).toHaveLength(2);
  const send = screen.getByRole('button', { name: 'Send notification' });
  expect(send.disabled).toBe(true);
  fireEvent.click(send);
  expect(mocks.notify).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(onClose).toHaveBeenCalledOnce();
});

it('shows verified owner, offending vehicle, spaces and preview with exactly two actions', async () => {
  await open();
  expect(screen.getByText('an@example.test')).toBeTruthy();
  expect(screen.getByText('0901234567')).toBeTruthy();
  expect(screen.getByText('43B-204.08')).toBeTruthy();
  expect(screen.getByText('A5')).toBeTruthy();
  expect(screen.getByText('A1')).toBeTruthy();
  expect(screen.getByDisplayValue(recipient.content)).toBeTruthy();
  expect(screen.getAllByRole('button')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Send notification' }).disabled).toBe(false);
  expect(screen.getByText('Telegram not linked')).toBeTruthy();
});

it('Cancel closes without sending and restores focus to the trigger', async () => {
  const trigger = document.createElement('button');
  trigger.textContent = 'Notify / Issue Warning';
  document.body.appendChild(trigger);
  trigger.focus();
  const { onClose, unmount } = await open();
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(mocks.notify).not.toHaveBeenCalled();
  unmount();
  expect(document.activeElement).toBe(trigger);
  trigger.remove();
});

it('sends only the log and request key, preserves the open dialog and reports each channel', async () => {
  const { onClose, onNotified } = await open();
  fireEvent.click(screen.getByRole('button', { name: 'Send notification' }));
  await screen.findByText('Owner notified · Awaiting correction');
  expect(mocks.notify).toHaveBeenCalledWith('log-1', { idempotencyKey: expect.any(String), message: recipient.content, channels: ['app', 'email'] });
  expect(Object.keys(mocks.notify.mock.calls[0][1])).toEqual(['idempotencyKey', 'message', 'channels']);
  expect(onNotified).toHaveBeenCalledWith(completed);
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Send notification' }).disabled).toBe(true);
  expect(screen.getAllByText('Sent')).toHaveLength(2);
  expect(screen.getByText('Not sent')).toBeTruthy();
});

it('blocks repeat clicks and Escape while a request is in flight', async () => {
  const request = deferred();
  mocks.notify.mockReturnValue(request.promise);
  const { onClose } = await open();
  const send = screen.getByRole('button', { name: 'Send notification' });
  fireEvent.click(send);
  fireEvent.click(send);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(mocks.notify).toHaveBeenCalledOnce();
  expect(onClose).not.toHaveBeenCalled();
  expect(screen.getByRole('button', { name: 'Cancel' }).disabled).toBe(true);
  await act(async () => request.resolve({ success: true, data: completed }));
});

it('keeps Cancel available and sending disabled when recipient loading fails', async () => {
  mocks.getRecipient.mockResolvedValue({ success: false, message: 'Vehicle has already left' });
  const onClose = vi.fn();
  render(<ViolationNotifyModal logId="log-1" onClose={onClose} />);
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Vehicle has already left');
  expect(screen.getByRole('button', { name: 'Send notification' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(mocks.notify).not.toHaveBeenCalled();
});

it('retries a failed channel using the same request key without closing the modal', async () => {
  const partial = structuredClone(completed);
  partial.channels.email = { status: 'failed', reason: 'Email provider unavailable' };
  mocks.notify.mockResolvedValueOnce({ success: true, data: partial }).mockResolvedValueOnce({ success: true, data: completed });
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Send notification' }));
  await screen.findByText('Email provider unavailable');
  expect(screen.getByRole('button', { name: 'Send notification' }).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Send notification' }));
  await waitFor(() => expect(mocks.notify).toHaveBeenCalledTimes(2));
  expect(mocks.notify.mock.calls[1][1].idempotencyKey).toBe(mocks.notify.mock.calls[0][1].idempotencyKey);
  await waitFor(() => expect(screen.getByRole('button', { name: 'Send notification' }).disabled).toBe(true));
});

it('preserves request key after an unknown network result so staff can safely check again', async () => {
  mocks.notify.mockRejectedValueOnce(new Error('Network unavailable')).mockResolvedValueOnce({ success: true, data: completed });
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Send notification' }));
  await screen.findByText('Network unavailable');
  fireEvent.click(screen.getByRole('button', { name: 'Send notification' }));
  await screen.findByText('Owner notified · Awaiting correction');
  expect(mocks.notify.mock.calls[1][1].idempotencyKey).toBe(mocks.notify.mock.calls[0][1].idempotencyKey);
});

it('does not call an uncertain result delivered and prevents automatic duplicate submission', async () => {
  const uncertain = structuredClone(completed);
  uncertain.channels.app = { status: 'uncertain' };
  uncertain.channels.email = { status: 'uncertain' };
  mocks.notify.mockResolvedValue({ success: true, data: uncertain });
  await open();
  fireEvent.click(screen.getByRole('button', { name: 'Send notification' }));
  await screen.findByText('Delivery results by channel');
  expect(screen.queryByText('Owner notified · Awaiting correction')).toBeNull();
  expect(screen.getAllByText('Unconfirmed')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Send notification' }).disabled).toBe(true);
});

it('keeps existing completed delivery read-only after reopening', async () => {
  mocks.getRecipient.mockResolvedValue({ success: true, data: { ...recipient, delivery: completed } });
  await open();
  expect(screen.getByRole('button', { name: 'Send notification' }).disabled).toBe(true);
  expect(mocks.notify).not.toHaveBeenCalled();
});

it('allows resuming an existing delivery with pending or interrupted processing channels', async () => {
  const interrupted = structuredClone(completed);
  interrupted.channels.app = { status: 'processing' };
  interrupted.channels.email = { status: 'pending' };
  mocks.getRecipient.mockResolvedValue({ success: true, data: { ...recipient, delivery: interrupted } });
  await open();
  expect(screen.getAllByText('Processing')).toHaveLength(2);
  expect(screen.getByRole('button', { name: 'Send notification' }).disabled).toBe(false);
  fireEvent.click(screen.getByRole('button', { name: 'Send notification' }));
  await screen.findByText('Owner notified · Awaiting correction');
  expect(mocks.notify).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: 'Send notification' }).disabled).toBe(true);
});

it('preserves successful channel results when history refresh fails after sending', async () => {
  const onNotified = vi.fn(() => { throw new Error('History refresh unavailable'); });
  await open({ onNotified });
  fireEvent.click(screen.getByRole('button', { name: 'Send notification' }));
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', 'Delivery results are available, but history could not refresh. Close this dialog and press Refresh.');
  expect(screen.getAllByText('Sent')).toHaveLength(2);
  expect(screen.getByText('Owner notified · Awaiting correction')).toBeTruthy();
  expect(screen.queryByText('History refresh unavailable')).toBeNull();
  expect(screen.getByRole('button', { name: 'Send notification' }).disabled).toBe(true);
  expect(mocks.notify).toHaveBeenCalledOnce();
});

it('lets staff edit the message and submits that text', async () => {
  await open();
  const editor = screen.getByRole('textbox', { name: 'MESSAGE PREVIEW' });
  fireEvent.change(editor, { target: { value: 'Please move vehicle 43B-204.08 back to A1.' } });
  fireEvent.click(screen.getByRole('button', { name: 'Send notification' }));
  await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith('log-1', {
    idempotencyKey: expect.any(String), message: 'Please move vehicle 43B-204.08 back to A1.', channels: ['app', 'email'],
  }));
  expect(editor.readOnly).toBe(true);
});

it('lets staff send only the selected channel and disables unavailable Telegram', async () => {
  await open();
  expect(screen.getByRole('checkbox', { name: 'Telegram' }).disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: 'In-app' }));
  fireEvent.click(screen.getByRole('button', { name: 'Send notification' }));
  await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith('log-1', {
    idempotencyKey: expect.any(String), message: recipient.content, channels: ['email'],
  }));
});

it('allows choosing all three available channels and blocks sending when none are selected', async () => {
  mocks.getRecipient.mockResolvedValue({ success: true, data: {
    ...structuredClone(recipient), channels: { app: { available: true }, email: { available: true }, telegram: { available: true } },
  } });
  await open();
  const all = screen.getByRole('checkbox', { name: 'Select all available channels' });
  expect(all.checked).toBe(true);
  fireEvent.click(all);
  expect(screen.getByRole('button', { name: 'Send notification' }).disabled).toBe(true);
  expect(screen.getByText('Select at least one channel to send.')).toBeTruthy();
  fireEvent.click(all);
  fireEvent.click(screen.getByRole('button', { name: 'Send notification' }));
  await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith('log-1', {
    idempotencyKey: expect.any(String), message: recipient.content, channels: ['app', 'email', 'telegram'],
  }));
});

it('does not send an empty or whitespace message', async () => {
  await open();
  fireEvent.change(screen.getByRole('textbox'), { target: { value: '   ' } });
  const send = screen.getByRole('button', { name: 'Send notification' });
  expect(send.disabled).toBe(true);
  fireEvent.click(send);
  expect(mocks.notify).not.toHaveBeenCalled();
});

it('traps Tab across the editor and actions and allows Escape before sending', async () => {
  const { onClose } = await open();
  const cancel = screen.getByRole('button', { name: 'Cancel' });
  const send = screen.getByRole('button', { name: 'Send notification' });
  expect(document.activeElement).toBe(cancel);
  const editor = screen.getByRole('textbox');
  editor.focus();
  fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
  expect(document.activeElement).toBe(send);
  fireEvent.keyDown(document, { key: 'Tab' });
  expect(document.activeElement).toBe(editor);
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(onClose).toHaveBeenCalledOnce();
});
