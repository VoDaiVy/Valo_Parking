import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { AppState } from 'react-native';
import { useAuth } from '@/hooks/useAuth';
import { useSocket } from '@/hooks/useSocket';
import { loyaltyService } from '@/services/api/loyalty';
import type { SpendingProgress, UserVoucher } from '@/types/loyalty.types';

type Snapshot = { vouchers: UserVoucher[]; progress: SpendingProgress };
type State = {
  owner: string; data: Snapshot | null; loading: boolean; refreshing: boolean;
  error: string; updatedAt: number | null;
};
const initial = (owner: string): State => ({ owner, data: null, loading: true, refreshing: false, error: '', updatedAt: null });

/** One request pair at a time, scoped to this focused screen and authenticated user. */
export function useRewards() {
  const { user } = useAuth();
  const owner = String(user?._id || user?.id || '');
  const { on, off } = useSocket();
  const [state, setState] = useState<State>(() => initial(owner));
  const refreshRef = useRef<() => void>(() => {});
  const refresh = useCallback(() => refreshRef.current(), []);

  useFocusEffect(useCallback(() => {
    if (!owner) return;
    let alive = true;
    let foreground = !AppState.currentState || AppState.currentState === 'active';
    let inFlight = false;
    let queued = false;
    let queuedManual = false;
    let debounce: ReturnType<typeof setTimeout> | undefined;
    let poll: ReturnType<typeof setInterval> | undefined;
    setState((current) => current.owner === owner ? current : initial(owner));

    const load = async (manual = false): Promise<void> => {
      if (!alive || !foreground) return;
      if (inFlight) { queued = true; queuedManual ||= manual; return; }
      inFlight = true;
      setState((current) => ({ ...current, loading: !current.data, refreshing: manual && Boolean(current.data) }));
      try {
        const [owned, spending] = await Promise.all([loyaltyService.getVouchers(), loyaltyService.getSpending()]);
        if (owned.success === false || spending.success === false || !Array.isArray(owned.data) || !spending.data) {
          throw new Error('Unable to load rewards.');
        }
        if (alive) setState({ owner, data: { vouchers: owned.data, progress: spending.data },
          loading: false, refreshing: false, error: '', updatedAt: Date.now() });
      } catch (error) {
        if (alive) setState((current) => ({ ...current, loading: false, refreshing: false,
          error: error instanceof Error ? error.message : 'Unable to load rewards.' }));
      } finally {
        inFlight = false;
        if (alive && queued) {
          const manualNext = queuedManual;
          queued = queuedManual = false;
          void load(manualNext);
        }
      }
    };
    const schedule = () => {
      if (!foreground || !alive) return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => { debounce = undefined; void load(); }, 300);
    };
    const changed = (payload: unknown) => {
      const target = payload && typeof payload === 'object' ? (payload as { userId?: unknown }).userId : undefined;
      if (target !== undefined && String(target) !== owner) return;
      schedule();
    };
    const voucherNotification = (payload: unknown) => {
      const metadata = payload && typeof payload === 'object' ? (payload as { metadata?: { voucherId?: unknown } }).metadata : undefined;
      if (metadata?.voucherId) schedule();
    };
    const startPolling = () => {
      if (poll) clearInterval(poll);
      poll = setInterval(() => { void load(); }, 15000);
    };
    const subscription = AppState.addEventListener('change', (next) => {
      const wasForeground = foreground;
      foreground = next === 'active';
      if (!foreground) {
        if (poll) clearInterval(poll);
        poll = undefined;
        if (debounce) clearTimeout(debounce);
        debounce = undefined;
      } else if (!wasForeground) { void load(); startPolling(); }
    });
    refreshRef.current = () => { void load(true); };
    on('rewards:updated', changed);
    on('notification:new', voucherNotification);
    on('connect', schedule);
    if (foreground) { void load(); startPolling(); }
    return () => {
      alive = false;
      refreshRef.current = () => {};
      if (poll) clearInterval(poll);
      if (debounce) clearTimeout(debounce);
      subscription.remove();
      off('rewards:updated', changed);
      off('notification:new', voucherNotification);
      off('connect', schedule);
    };
  }, [owner, on, off]));

  const current = state.owner === owner ? state : initial(owner);
  return { vouchers: current.data?.vouchers || [], progress: current.data?.progress || null,
    hasData: Boolean(current.data), loading: current.loading, refreshing: current.refreshing,
    error: current.error, updatedAt: current.updatedAt, refresh };
}
