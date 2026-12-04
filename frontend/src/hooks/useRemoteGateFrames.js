import { useEffect, useRef, useState } from 'react';
import { useSocket } from './useSocket';

export const REMOTE_FRAME_MAX_AGE_MS = 3000;

export function useRemoteGateFrames(enabled) {
  const socket = useSocket();
  const framesRef = useRef({});
  const [frames, setFrames] = useState({});
  const [connected, setConnected] = useState(Boolean(socket?.connected));
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!enabled || !socket) return undefined;
    const reset = () => {
      framesRef.current = {};
      setFrames({});
      setConnected(Boolean(socket.connected));
    };
    const onFrame = data => {
      const gate = String(data?.gate || (data?.lane === 'entry' ? 'ENTRY_1' : data?.lane === 'exit' ? 'EXIT_1' : '')).toUpperCase();
      if (!['ENTRY_1', 'EXIT_1'].includes(gate)) return;
      const isExit = data.role ? data.role === 'exit' : gate === 'EXIT_1';
      if (!isExit) {
        const next = { ...framesRef.current };
        delete next[gate];
        framesRef.current = next;
        setFrames(next);
        return;
      }
      if (typeof data.frameBase64 !== 'string' || !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=\r\n]+$/.test(data.frameBase64)) return;
      const receivedAt = Date.now();
      const next = { ...framesRef.current, [gate]: { frameBase64: data.frameBase64, receivedAt } };
      framesRef.current = next;
      setFrames(next);
      setNow(receivedAt);
    };
    reset();
    socket.on('gate:live_frame', onFrame);
    socket.on('disconnect', reset);
    socket.on('connect', reset);
    socket.on('gate:lane_mode_changed', reset);
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => {
      clearInterval(timer);
      socket.off('gate:live_frame', onFrame);
      socket.off('disconnect', reset);
      socket.off('connect', reset);
      socket.off('gate:lane_mode_changed', reset);
      framesRef.current = {};
    };
  }, [enabled, socket]);

  return { frames, connected, now, getFreshFrame: gate => {
    const frame = framesRef.current[gate];
    return enabled && socket?.connected && frame && Date.now() - frame.receivedAt <= REMOTE_FRAME_MAX_AGE_MS ? frame : null;
  } };
}
