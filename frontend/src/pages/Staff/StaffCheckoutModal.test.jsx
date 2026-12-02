import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import StaffCheckoutModal from './StaffCheckoutModal';

const state = vi.hoisted(() => ({ socket: null }));
vi.mock('../../hooks/useSocket', () => ({ useSocket: () => state.socket }));
const image = 'data:image/jpeg;base64,Y2FtZXJh';
const session = { _id: 'session-1', licensePlate: '29H76919', parkingSlot: 'C2' };
let handlers;
let getUserMedia;
const emit = (event, data) => act(() => { for (const handler of handlers.get(event) || []) handler(data); });
const open = (cameraSource = 'staff') => render(<StaffCheckoutModal isOpen session={session} cameraSource={cameraSource} onClose={vi.fn()} onSuccess={vi.fn()}/>);
const frame = (gate = 'EXIT_1', role = 'exit', frameBase64 = image) => emit('gate:live_frame', { gate, role, frameBase64 });
const loadImage = () => {
  const img = screen.getByRole('img');
  Object.defineProperty(img, 'naturalWidth', { configurable: true, value: 720 });
  fireEvent.load(img);
};

beforeEach(() => {
  vi.useFakeTimers();
  handlers = new Map();
  state.socket = { connected: true,
    on: vi.fn((event, fn) => { if (!handlers.has(event)) handlers.set(event, new Set()); handlers.get(event).add(fn); }),
    off: vi.fn((event, fn) => handlers.get(event)?.delete(fn)),
  };
  getUserMedia = vi.fn().mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] });
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  localStorage.setItem('accessToken', 'admin-test-token');
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({ success: true, data: { amountToPay: 0, checkoutToken: 'checkout-challenge' } }) }));
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); localStorage.clear(); });

it('admin waits for staff camera and never opens the admin webcam', () => {
  open();
  expect(screen.getByRole('button', { name: /Capture Photo/i }).disabled).toBe(true);
  expect(getUserMedia).not.toHaveBeenCalled();
  frame('ENTRY_1', 'entry');
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByRole('button', { name: /Capture Photo/i }).disabled).toBe(true);
});

it('accepts the existing kiosk frame payload with lane only and no role', () => {
  open();
  emit('gate:live_frame', { lane: 'exit', frameBase64: image });
  loadImage();
  expect(screen.getByRole('button', { name: /Capture Photo/i }).disabled).toBe(false);
});

it('captures the fresh exit frame and keeps its gate and session in scan and checkout requests', async () => {
  open();
  frame();
  loadImage();
  expect(screen.getByRole('button', { name: /Capture Photo/i }).disabled).toBe(false);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Capture Photo/i })); });
  const scanBody = JSON.parse(fetch.mock.calls[0][1].body);
  expect(scanBody).toMatchObject({ sessionId: session._id, licensePlate: session.licensePlate, gate: 'EXIT_1', exitImageBase64: image });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Confirm Payment & Checkout/i })); });
  expect(JSON.parse(fetch.mock.calls[1][1].body)).toMatchObject({ sessionId: session._id, exitGate: 'EXIT_1', checkoutToken: 'checkout-challenge', exitImageBase64: image });
});

it('blocks stale or disconnected images and requires a newly received frame after reconnect', () => {
  open(); frame(); loadImage();
  act(() => vi.advanceTimersByTime(3500));
  expect(screen.getByRole('button', { name: /Capture Photo/i }).disabled).toBe(true);
  expect(screen.queryByRole('img')).toBeNull();
  frame(); loadImage();
  state.socket.connected = false; emit('disconnect');
  expect(screen.getByRole('button', { name: /Capture Photo/i }).disabled).toBe(true);
  state.socket.connected = true; emit('connect');
  expect(screen.getByRole('button', { name: /Capture Photo/i }).disabled).toBe(true);
});

it('only uses EXIT_1 even when ENTRY_1 is operating as an exit, without a gate selector', () => {
  open();
  expect(screen.queryByRole('combobox')).toBeNull();
  frame('ENTRY_1', 'entry');
  expect(screen.queryByRole('img')).toBeNull();
  frame('ENTRY_1', 'exit');
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByRole('button', { name: /Capture Photo/i }).disabled).toBe(true);
  frame('EXIT_1', 'exit'); loadImage();
  expect(screen.getByRole('button', { name: /Capture Photo/i }).disabled).toBe(false);
});

it('invalidates a previously displayed exit when the lane switches to entry', () => {
  open(); frame(); loadImage();
  frame('EXIT_1', 'entry');
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByRole('button', { name: /Capture Photo/i }).disabled).toBe(true);
});

it('disables capture for an image that failed to decode and unsubscribes on close', () => {
  const view = open(); frame();
  fireEvent.error(screen.getByRole('img'));
  expect(screen.getByRole('button', { name: /Capture Photo/i }).disabled).toBe(true);
  view.unmount();
  expect(handlers.get('gate:live_frame').size).toBe(0);
});

it('preserves local camera mode for the other staff checkout screens', async () => {
  open('local');
  await act(async () => vi.advanceTimersByTimeAsync(1));
  expect(getUserMedia).toHaveBeenCalledOnce();
});
