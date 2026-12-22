import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSocket } from './useSocket';
import { parkingMonitorApi, type MonitorSnapshot } from '@/services/api/parkingMonitor';

export function useParkingMonitor() {
  const socket = useSocket();
  const [data, setData] = useState<MonitorSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [clockOffset, setClockOffset] = useState(0);
  const active = useRef(false),
    pending = useRef(false),
    queued = useRef(false),
    generation = useRef(0);
  const refresh = useCallback(async () => {
    if (!active.current || (AppState.currentState && AppState.currentState !== 'active')) return;
    if (pending.current) {
      queued.current = true;
      return;
    }
    pending.current = true;
    const current = generation.current;
    setLoading(true);
    try {
      const response = await parkingMonitorApi.snapshot();
      if (!response.success || !response.data || response.data.schemaVersion !== 1)
        throw new Error(response.message || 'Parking monitor is unavailable.');
      if (active.current && current === generation.current) {
        setData(response.data);
        const serverNow = Date.parse(response.data.serverTime);
        setClockOffset(Number.isFinite(serverNow) ? serverNow - Date.now() : 0);
        setError('');
      }
    } catch (cause) {
      if (active.current && current === generation.current)
        setError(cause instanceof Error ? cause.message : 'Parking monitor is unavailable.');
    } finally {
      pending.current = false;
      if (active.current && current === generation.current) setLoading(false);
      if (queued.current && active.current) {
        queued.current = false;
        void refresh();
      }
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      active.current = true;
      let debounce: ReturnType<typeof setTimeout> | undefined;
      const invalidate = () => {
        if (debounce) clearTimeout(debounce);
        debounce = setTimeout(() => void refresh(), 300);
      };
      const resume = AppState.addEventListener('change', (state) => {
        if (state === 'active') void refresh();
      });
      socket.on('parking-monitor:updated', invalidate);
      socket.on('parking:slots_updated', invalidate);
      socket.on('booking:hold_created', invalidate);
      socket.on('booking:hold_released', invalidate);
      socket.on('connect', invalidate);
      void refresh();
      const poll = setInterval(() => void refresh(), 15000);
      return () => {
        active.current = false;
        generation.current++;
        queued.current = false;
        if (debounce) clearTimeout(debounce);
        clearInterval(poll);
        resume.remove();
        socket.off('parking-monitor:updated', invalidate);
        socket.off('parking:slots_updated', invalidate);
        socket.off('booking:hold_created', invalidate);
        socket.off('booking:hold_released', invalidate);
        socket.off('connect', invalidate);
      };
    }, [refresh, socket]),
  );
  return { data, loading, error, refresh, connected: socket.isConnected, clockOffset };
}
