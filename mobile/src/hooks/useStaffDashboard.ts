import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { staffDashboardApi, type StaffDashboard } from '@/services/api/staffDashboard';
import { useSocket } from './useSocket';

export function useStaffDashboard() {
  const socket = useSocket();
  const [data, setData] = useState<StaffDashboard | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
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
    setError('');
    try {
      const response = await staffDashboardApi.get();
      if (!response.success || !response.data?.metrics)
        throw new Error(response.message || 'Unable to load the operations overview.');
      if (active.current && current === generation.current) setData(response.data);
    } catch (cause) {
      if (active.current && current === generation.current)
        setError(
          cause instanceof Error ? cause.message : 'Unable to load the operations overview.',
        );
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
      const update = () => {
        if (debounce) clearTimeout(debounce);
        debounce = setTimeout(() => void refresh(), 400);
      };
      const events = [
        'parking-monitor:updated',
        'parking:slots_updated',
        'booking:hold_created',
        'booking:hold_released',
        'connect',
      ];
      events.forEach((event) => socket.on(event, update));
      const resume = AppState.addEventListener('change', (state) => {
        if (state === 'active') void refresh();
      });
      void refresh();
      const poll = setInterval(() => void refresh(), 30000);
      return () => {
        active.current = false;
        generation.current++;
        queued.current = false;
        if (debounce) clearTimeout(debounce);
        clearInterval(poll);
        resume.remove();
        events.forEach((event) => socket.off(event, update));
      };
    }, [refresh, socket]),
  );
  return { data, loading, error, refresh };
}
